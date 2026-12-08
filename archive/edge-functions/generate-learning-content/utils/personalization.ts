// Personalization utilities for content generation
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export interface UserProfileData {
  role?: string | null;
  industry?: string | null;
  function?: string | null;
  experience_level?: string | null;
  goals_short_term?: string | null;
  goals_long_term?: string | null;
  immediate_challenge?: string | null;
  business_context?: string | null;
  learning_style?: string | null;
  preferred_pace?: string | null;
  content_complexity?: string | null;
  preferred_formats?: any;
  skill_data?: number | null;
  skill_apps?: number | null;
  skill_automation?: number | null;
  skill_ai_reasoning?: number | null;
  current_tools?: string[] | null;
  default_content_style?: string | null;
  default_content_length?: string | null;
  default_content_complexity?: string | null;
  default_preferred_examples?: string | null;
  default_learning_approach?: string | null;
  default_code_language?: string | null;
}

export interface ContentPreferences {
  content_style?: 'conversational' | 'formal' | 'technical' | 'storytelling' | 'practical' | null;
  content_length?: 'brief' | 'standard' | 'detailed' | 'comprehensive' | null;
  content_complexity?: 'simplified' | 'balanced' | 'advanced' | 'expert' | null;
  preferred_examples?: 'real-world' | 'theoretical' | 'code-focused' | 'business-focused' | 'mixed' | null;
  learning_approach?: 'hands-on' | 'conceptual' | 'visual' | 'analytical' | 'balanced' | null;
  code_language?: string | null;
}

// Fetch user profile data
export async function getUserProfile(
  userId: string,
  supabaseUrl: string,
  supabaseServiceKey: string
): Promise<UserProfileData | null> {
  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  
  const { data, error } = await supabase
    .from('user_profiles')
    .select('*')
    .eq('user_id', userId)
    .single();

  if (error || !data) {
    console.log('No user profile found or error:', error?.message);
    return null;
  }

  return data as UserProfileData;
}

/** Read Learner DNA snapshot (six dimensions). */
export async function getLearnerSnapshot(
  userId: string,
  supabaseUrl: string,
  supabaseServiceKey: string,
): Promise<any | null> {
  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  const { data, error } = await supabase
    .from("user_learning_profiles")
    .select(
      "foundation, behavior, capability, preference, goals, mastery_summary, learning_dna, confidence, last_aggregated_at",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

/** Low-mastery / high-forgetting keys for adaptive practice hints. */
export async function getMasteryHotspots(
  userId: string,
  supabaseUrl: string,
  supabaseServiceKey: string,
  limit = 5,
): Promise<Array<{ knowledge_key: string; mastery_score: number; forgetting_risk: number }>> {
  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  const { data } = await supabase
    .from("user_knowledge_mastery")
    .select("knowledge_key, mastery_score, forgetting_risk")
    .eq("user_id", userId)
    .order("forgetting_risk", { ascending: false })
    .limit(limit);
  return (data || []) as any[];
}

function profileDefaultsToPreferences(
  profile: UserProfileData | null,
): ContentPreferences {
  if (!profile) return {};
  const prefs: ContentPreferences = {};
  if (profile.default_content_style) prefs.content_style = profile.default_content_style as ContentPreferences["content_style"];
  if (profile.default_content_length) prefs.content_length = profile.default_content_length as ContentPreferences["content_length"];
  if (profile.default_content_complexity) {
    prefs.content_complexity = profile.default_content_complexity as ContentPreferences["content_complexity"];
  }
  if (profile.default_preferred_examples) {
    prefs.preferred_examples = profile.default_preferred_examples as ContentPreferences["preferred_examples"];
  }
  if (profile.default_learning_approach) {
    prefs.learning_approach = profile.default_learning_approach as ContentPreferences["learning_approach"];
  }
  if (profile.default_code_language) {
    prefs.code_language = profile.default_code_language;
  }
  return prefs;
}

function mergePreferences(
  base: ContentPreferences | null,
  fallback: ContentPreferences,
): ContentPreferences | null {
  const merged: ContentPreferences = { ...fallback };
  if (base) {
    for (const [key, value] of Object.entries(base) as Array<[keyof ContentPreferences, string | null | undefined]>) {
      if (value !== undefined && value !== null && value !== "") {
        (merged as Record<string, string>)[key] = value;
      }
    }
  }
  const hasAny = Object.values(merged).some((v) => v !== undefined && v !== null && v !== "");
  return hasAny ? merged : null;
}

/**
 * Resolve prefs: profile defaults < user selection < path/tutorial prefs.
 */
export async function getContentPreferences(
  pathId: string,
  supabaseUrl: string,
  supabaseServiceKey: string,
  userProfile?: UserProfileData | null,
  userSelection?: ContentPreferences | null,
): Promise<ContentPreferences | null> {
  const supabase = createClient(supabaseUrl, supabaseServiceKey);
  
  const { data, error } = await supabase
    .from('learning_paths')
    .select('content_style, content_length, content_complexity, preferred_examples, learning_approach, code_language')
    .eq('id', pathId)
    .single();

  const pathPrefs = (!error && data) ? (data as ContentPreferences) : null;
  if (error) {
    console.log('No content preferences found or error:', error?.message);
  }

  const profile = profileDefaultsToPreferences(userProfile || null);
  // profile < user selection < tutorial/path
  const withUser = mergePreferences(userSelection || null, profile);
  return mergePreferences(pathPrefs, withUser || profile);
}

// Build personalized context string for prompts
export function buildPersonalizationContext(
  userProfile: UserProfileData | null,
  preferences: ContentPreferences | null,
  learnerSnapshot?: any | null,
  masteryHotspots?: Array<{ knowledge_key: string; mastery_score: number; forgetting_risk: number }> | null,
): string {
  const contextParts: string[] = [];

  if (userProfile) {
    // Role and context
    if (userProfile.role) {
      contextParts.push(`Role: ${userProfile.role}`);
    }
    if (userProfile.industry) {
      contextParts.push(`Industry: ${userProfile.industry}`);
    }
    if (userProfile.function) {
      contextParts.push(`Function: ${userProfile.function}`);
    }

    // Experience level
    if (userProfile.experience_level) {
      const levelMap: { [key: string]: string } = {
        'beginner': 'Beginner - new to this domain',
        'competent': 'Competent - has foundational knowledge',
        'builder': 'Builder - experienced practitioner'
      };
      contextParts.push(`Experience Level: ${levelMap[userProfile.experience_level] || userProfile.experience_level}`);
    }

    // Goals and challenges
    if (userProfile.goals_short_term) {
      contextParts.push(`Short-term Goal: ${userProfile.goals_short_term}`);
    }
    if (userProfile.immediate_challenge) {
      contextParts.push(`Current Challenge: ${userProfile.immediate_challenge}`);
    }
    if (userProfile.business_context) {
      contextParts.push(`Business Context: ${userProfile.business_context}`);
    }

    // Learning preferences
    if (userProfile.learning_style) {
      contextParts.push(`Learning Style: ${userProfile.learning_style}`);
    }
    if (userProfile.preferred_pace) {
      contextParts.push(`Preferred Pace: ${userProfile.preferred_pace}`);
    }

    // Skills
    const skills: string[] = [];
    if (userProfile.skill_data) skills.push(`Data Skills: ${userProfile.skill_data}/5`);
    if (userProfile.skill_apps) skills.push(`Apps Skills: ${userProfile.skill_apps}/5`);
    if (userProfile.skill_automation) skills.push(`Automation Skills: ${userProfile.skill_automation}/5`);
    if (userProfile.skill_ai_reasoning) skills.push(`AI Reasoning Skills: ${userProfile.skill_ai_reasoning}/5`);
    if (skills.length > 0) {
      contextParts.push(`Skill Levels: ${skills.join(', ')}`);
    }

    // Tools
    if (userProfile.current_tools && userProfile.current_tools.length > 0) {
      contextParts.push(`Familiar Tools: ${userProfile.current_tools.join(', ')}`);
    }
  }

  if (preferences) {
    // Content style
    if (preferences.content_style) {
      const styleMap: { [key: string]: string } = {
        'conversational': 'Write in a friendly, conversational tone as if talking directly to the learner',
        'formal': 'Use a formal, academic writing style',
        'technical': 'Focus on technical precision and terminology',
        'storytelling': 'Use storytelling and narrative techniques to explain concepts',
        'practical': 'Emphasize practical, actionable advice and real-world application'
      };
      contextParts.push(`Writing Style: ${styleMap[preferences.content_style] || preferences.content_style}`);
    }

    // Content length
    if (preferences.content_length) {
      const lengthMap: { [key: string]: string } = {
        'brief': 'Keep content concise (300-400 words)',
        'standard': 'Use standard length (600-700 words)',
        'detailed': 'Provide detailed explanations (800-1000 words)',
        'comprehensive': 'Create comprehensive coverage (1000-1500 字); do not stop at a short summary'
      };
      contextParts.push(`Content Length: ${lengthMap[preferences.content_length] || preferences.content_length}`);
    }

    // Complexity
    if (preferences.content_complexity) {
      const complexityMap: { [key: string]: string } = {
        'simplified': 'Simplify concepts, avoid jargon, use analogies',
        'balanced': 'Balance simplicity with depth, explain technical terms',
        'advanced': 'Assume prior knowledge, use technical terminology',
        'expert': 'Write for experts, dive deep into nuances'
      };
      contextParts.push(`Complexity Level: ${complexityMap[preferences.content_complexity] || preferences.content_complexity}`);
    }

    // Example preferences — must actually change whether code appears
    if (preferences.preferred_examples) {
      const exampleMap: { [key: string]: string } = {
        'real-world':
          'Use real-world scenarios and practical examples. Do NOT include fenced source-code blocks.',
        'theoretical':
          'Focus on theoretical concepts and principles. Do NOT include fenced source-code blocks.',
        'code-focused':
          'Include code examples and technical implementations in fenced Markdown code blocks.',
        'business-focused':
          'Use business cases and professional scenarios. Do NOT include fenced source-code blocks.',
        'mixed':
          'Mix scenarios and concepts; code is optional and should stay short if used at all.',
      };
      contextParts.push(`Example Style: ${exampleMap[preferences.preferred_examples] || preferences.preferred_examples}`);
    }

    // Code language only when the learner actually wants code examples
    if (
      preferences.code_language &&
      (preferences.preferred_examples === 'code-focused' ||
        preferences.preferred_examples === 'mixed')
    ) {
      const langMap: { [key: string]: string } = {
        auto: 'Match the textbook/topic language automatically',
        c: 'C',
        cpp: 'C++',
        python: 'Python',
        java: 'Java',
        javascript: 'JavaScript',
        typescript: 'TypeScript',
        go: 'Go',
        rust: 'Rust',
        csharp: 'C#',
        shell: 'Shell/Bash',
        sql: 'SQL',
      };
      const langLabel = langMap[preferences.code_language] || preferences.code_language;
      contextParts.push(
        `Code Language: Prefer ${langLabel} for any code snippets you do include. Do not switch languages unless the topic requires it.`,
      );
    }

    // Learning approach
    if (preferences.learning_approach) {
      const approachMap: { [key: string]: string } = {
        'hands-on': 'Emphasize hands-on practice and exercises',
        'conceptual': 'Focus on understanding concepts and principles',
        'visual': 'Use visual descriptions and analogies',
        'analytical': 'Break down concepts analytically',
        'balanced': 'Balance different learning approaches'
      };
      contextParts.push(`Learning Approach: ${approachMap[preferences.learning_approach] || preferences.learning_approach}`);
    }
  }

  // Dynamic Learner DNA (observed) — do not treat declared preference as proven effectiveness
  if (learnerSnapshot) {
    const dna = learnerSnapshot.learning_dna || {};
    const capability = learnerSnapshot.capability || {};
    const pref = learnerSnapshot.preference || {};
    if (dna.learning_velocity) {
      contextParts.push(`Observed learning velocity: ${dna.learning_velocity}`);
    }
    if (dna.independence != null) {
      contextParts.push(
        `Independence score (0-1): ${dna.independence}. If low, include more scaffolding then fade hints.`,
      );
    }
    if (capability.hint_dependency != null && capability.hint_dependency > 0.35) {
      contextParts.push(
        `Learner often requests hints — keep first explanation clear, then add an independent check question.`,
      );
    }
    if (pref.format_effectiveness && Object.keys(pref.format_effectiveness).length) {
      contextParts.push(
        `Format effectiveness (observed outcomes, not mere usage): ${JSON.stringify(pref.format_effectiveness)}`,
      );
    } else if (pref.prefers_visual || pref.prefers_text || pref.prefers_audio) {
      contextParts.push(
        `Observed format usage signal (not proven best): visual=${!!pref.prefers_visual}, text=${!!pref.prefers_text}, audio=${!!pref.prefers_audio}`,
      );
    }
    const forgetting = learnerSnapshot.mastery_summary?.high_forgetting_risk || [];
    if (Array.isArray(forgetting) && forgetting.length) {
      contextParts.push(
        `Spaced review candidates: ${forgetting
          .slice(0, 3)
          .map((x: any) => x.knowledge_key || x)
          .join(", ")}`,
      );
    }
  }

  if (masteryHotspots && masteryHotspots.length) {
    contextParts.push(
      `Knowledge hotspots (low mastery / high forgetting risk): ${masteryHotspots
        .map((m) => `${m.knowledge_key}(M=${m.mastery_score},R=${m.forgetting_risk})`)
        .join("; ")}. Prefer short recall prompts for these when relevant.`,
    );
  }

  if (contextParts.length === 0) {
    return '';
  }

  return `\n\n**Personalization Context:**\n${contextParts.join('\n')}\n`;
}

// Get word count target based on preferences
export function getWordCountTarget(preferences: ContentPreferences | null): { min: number; max: number } {
  if (!preferences || !preferences.content_length) {
    return { min: 600, max: 700 }; // Default
  }

  const targets: { [key: string]: { min: number; max: number } } = {
    'brief': { min: 300, max: 400 },
    'standard': { min: 600, max: 700 },
    'detailed': { min: 800, max: 1000 },
    'comprehensive': { min: 1000, max: 1500 }
  };

  return targets[preferences.content_length] || { min: 600, max: 700 };
}

