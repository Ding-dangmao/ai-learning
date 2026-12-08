
import { callOpenAI } from "../utils/openai/index.ts";
import {
  getUserProfile,
  getContentPreferences,
  buildPersonalizationContext,
  getLearnerSnapshot,
  getMasteryHotspots,
} from "../utils/personalization.ts";
import {
  bookReservePromptBlock,
  getPlanKnowledgeReserve,
  saveBookContextMeta,
} from "../utils/book-reserve.ts";
import {
  consumeDailyTutorialSlot,
  refundDailyTutorialSlot,
  resolveDailyTutorialLimit,
} from "../../_shared/daily-article-quota.ts";

export async function generateLearningPlan(
  topic: string, 
  corsHeaders: Record<string, string>,
  userId?: string,
  pathId?: string,
  supabaseUrl?: string,
  supabaseServiceKey?: string,
  languageOpts?: { language?: 'zh' | 'en'; languageName?: string },
  bookOpts?: {
    bookgraph_book_id?: string;
    focus_entity_ids?: string[];
    chapter_ids?: string[];
    selected_chapter_titles?: string[];
    user_prompt?: string;
    curriculum_track?: string;
    /** Free-form outline rewrite instruction from the learner (same path = no extra quota). */
    outline_revision?: string;
  },
) {
  if (!topic) {
    return new Response(
      JSON.stringify({ error: 'Missing required topic parameter' }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  // One full tutorial (learning path ≈ 10 outline steps) = 1 daily slot.
  // Step detailed_content / questions do not consume quota.
  let quotaConsumed = false;
  if (userId && pathId && supabaseUrl && supabaseServiceKey) {
    try {
      const planLimit = await resolveDailyTutorialLimit(
        userId,
        supabaseUrl,
        supabaseServiceKey,
      );
      const quota = await consumeDailyTutorialSlot(
        userId,
        pathId,
        supabaseUrl,
        supabaseServiceKey,
        planLimit,
      );
      if (!quota.allowed) {
        console.log(
          `[quota] blocked tutorial user=${userId} path=${pathId} used=${quota.used}/${quota.limit} day=${quota.day}`,
        );
        return new Response(
          JSON.stringify({
            error: `Daily tutorial limit reached (${quota.limit}/day). Try again after reset.`,
            code: "DAILY_ARTICLE_LIMIT",
            limit: quota.limit,
            used: quota.used,
            day: quota.day,
            reset_at: quota.resetAt,
          }),
          { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      quotaConsumed = quota.consumed;
      if (quota.consumed) {
        console.log(
          `[quota] consumed tutorial user=${userId} path=${pathId} used=${quota.used}/${quota.limit} day=${quota.day}`,
        );
      }
    } catch (quotaErr) {
      console.error("[quota] tutorial check failed:", quotaErr);
      return new Response(
        JSON.stringify({ error: "Tutorial quota check failed" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
  }

  // Fetch user profile and preferences if available
  let userProfile = null;
  let preferences = null;
  let personalizationContext = '';

  if (userId && pathId && supabaseUrl && supabaseServiceKey) {
    try {
      userProfile = await getUserProfile(userId, supabaseUrl, supabaseServiceKey);
      preferences = await getContentPreferences(pathId, supabaseUrl, supabaseServiceKey, userProfile);
      const snapshot = await getLearnerSnapshot(userId, supabaseUrl, supabaseServiceKey);
      const hotspots = await getMasteryHotspots(userId, supabaseUrl, supabaseServiceKey, 5);
      personalizationContext = buildPersonalizationContext(
        userProfile,
        preferences,
        snapshot,
        hotspots,
      );
    } catch (error) {
      console.log('Error fetching personalization data, using defaults:', error);
    }
  }

  // Optional BookGraph knowledge reserve
  let bookReserveBlock = '';
  if (bookOpts?.bookgraph_book_id) {
    const packed = await getPlanKnowledgeReserve({
      bookgraph_book_id: bookOpts.bookgraph_book_id,
      focus_entity_ids: bookOpts.focus_entity_ids || [],
      chapter_ids: bookOpts.chapter_ids || [],
      selected_chapter_titles: bookOpts.selected_chapter_titles || [],
      maxChars: 10000,
    });
    if (packed.error) {
      if (quotaConsumed && userId && pathId && supabaseUrl && supabaseServiceKey) {
        await refundDailyTutorialSlot(userId, pathId, supabaseUrl, supabaseServiceKey);
        quotaConsumed = false;
      }
      return new Response(
        JSON.stringify({
          error: packed.error,
          code: 'BOOKGRAPH_BRIDGE_UNAVAILABLE',
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
      );
    }
    bookReserveBlock = bookReservePromptBlock(packed.reserve);
    if (pathId && supabaseUrl && supabaseServiceKey) {
      try {
        await saveBookContextMeta(
          pathId,
          bookOpts.bookgraph_book_id,
          bookOpts.focus_entity_ids || [],
          {
            pack_version: packed.pack_version,
            stats: packed.stats,
            selected_chapter_ids: bookOpts.chapter_ids || [],
            selected_chapter_titles: bookOpts.selected_chapter_titles || [],
            curriculum_track: bookOpts.curriculum_track || null,
            generated_at: new Date().toISOString(),
          },
          supabaseUrl,
          supabaseServiceKey,
        );
      } catch (e) {
        console.log('Failed to persist book context meta:', e);
      }
    }
  }

  // Build personalized prompt
  const personalizationNote = personalizationContext 
    ? `\n\n**IMPORTANT - Personalization:**\nThis learning plan is being created for a specific learner. Use the personalization context below to tailor the plan to their needs, goals, and learning style. Make the content feel like it's written specifically for them.\n${personalizationContext}`
    : '';

  const track = (bookOpts?.curriculum_track || "").toLowerCase();
  const trackNote =
    track === "theory"
      ? `\n\n**CURRICULUM TRACK = theory（偏理论）**\nFollow the learner prompt's 10-step spine. Emphasize concepts, mechanisms, and tradeoffs. Step descriptions should NOT promise large runnable C/C++ listings.`
      : track === "pseudocode"
        ? `\n\n**CURRICULUM TRACK = pseudocode（伪代码）**\nFollow the learner prompt's 10-step spine. Each step should be teachable via structured pseudocode / algorithms (language-agnostic).`
        : track === "practice"
          ? `\n\n**CURRICULUM TRACK = practice（偏实践）**\nFollow the learner prompt's 10-step spine. Each step should be implementable with C/C++ practice grounded in textbook listings.`
          : "";

  const userPromptNote = bookOpts?.user_prompt
    ? `\n\n**LEARNER PROMPT (highest priority for scope & emphasis):**\n"""${bookOpts.user_prompt}"""\nDesign the 10 steps to satisfy this prompt. If the prompt includes a fixed step spine / chapter mapping, follow that order. Textbook bias and chapter/section summaries are supporting grounding only. Personalization preferences refine tone/depth but must not break the track pedagogy or spine.`
    : '';

  const revision = (bookOpts?.outline_revision || "").trim();
  const outlineRevisionNote = revision
    ? `\n\n**OUTLINE REVISION REQUEST (must follow; rewrite the whole 10-step spine accordingly):**\n"""${revision}"""\nKeep the topic "${topic}" but restructure titles/descriptions to match this request. Do not ignore it.`
    : '';

  // Generate a learning plan using OpenAI with a focused prompt
  const prompt = `
  You are an expert curriculum designer creating a highly focused and specialized learning plan for the topic: "${topic}".

  Create a comprehensive 10-step learning plan that guides someone from beginner to advanced level SPECIFICALLY on "${topic}".
  The plan should be laser-focused on ${topic} without including tangential or loosely related topics.
  When textbook knowledge reserve is provided: keep the learning-plan direction primary; use book bias (content scope/goals) for orientation; use chapter/section summaries to ground each step in selected textbook paragraphs. Do not merely copy the book TOC order.
${personalizationNote}
${trackNote}
${userPromptNote}
${outlineRevisionNote}
${bookReserveBlock}

  CRITICAL REQUIREMENTS:

  **Step Differentiation:**
  Each step must be DISTINCTLY DIFFERENT from all other steps. No two steps should cover similar ground or overlapping content.
  Think carefully about the full learning journey and ensure each step has a unique, well-defined scope.

  **For each step, provide:**
  1. **Title** (5-7 words max): A clear, specific title that captures THIS step's unique focus within ${topic}
  2. **Description** (2-3 detailed sentences, 40-60 words): A comprehensive description that:
     - Clearly defines the SPECIFIC aspect of ${topic} this step covers
     - Explains what makes this step DIFFERENT from the others
     - Describes the concrete knowledge or skills the learner will gain
     - Uses precise language to avoid ambiguity or overlap with other steps
     ${userProfile ? `- Consider the learner's background: ${userProfile.role || 'general learner'}, ${userProfile.experience_level || 'beginner'} level` : ''}
     ${userProfile?.goals_short_term ? `- Align with their goal: "${userProfile.goals_short_term}"` : ''}
     ${bookReserveBlock ? '- Prefer terminology and concepts that appear in the textbook knowledge reserve above' : ''}

  **Logical Progression:**
  Steps should build from fundamentals to advanced concepts, but each must maintain its distinct identity.
  Avoid generic descriptions - be specific about what makes each step unique.

  **Example of GOOD differentiation:**
  Step 1: "Understanding Core Concepts" - "Learn the fundamental definitions, terminology, and basic principles that form the foundation of ${topic}. This step establishes the vocabulary and conceptual framework needed for all subsequent learning."
  Step 2: "Practical Application Basics" - "Apply the core concepts through simple, hands-on exercises. This step focuses on translating theoretical knowledge into practical skills through guided practice and real-world examples."

  **Example of BAD differentiation (too similar):**
  Step 1: "Introduction to ${topic}" - "Learn about ${topic}."
  Step 2: "Understanding ${topic}" - "Understand the basics of ${topic}."

  YOUR RESPONSE MUST BE VALID JSON with this exact structure:
  {
    "steps": [
      {
        "title": "Foundations and Core Concepts",
        "description": "Master the fundamental definitions, terminology, and basic principles that form the foundation of ${topic}. This step establishes the essential vocabulary and conceptual framework needed for all subsequent learning, ensuring you have a solid base to build upon."
      },
      {
        "title": "Practical Application Methods",
        "description": "Learn how to apply core concepts through hands-on practice and real-world scenarios. This step focuses on translating theoretical knowledge into practical skills, helping you understand when and how to use different techniques in actual situations."
      }
      // ... and so on, exactly 10 steps total, each DISTINCTLY DIFFERENT
    ]
  }

  Ensure you format this as valid JSON with no trailing commas. Include exactly 10 steps with rich, detailed, differentiated descriptions.
  The response must be parseable by JSON.parse().
  `;

  console.log("Generating focused learning plan for topic:", topic, bookOpts?.bookgraph_book_id ? `(book ${bookOpts.bookgraph_book_id})` : "");

  try {
    const systemMessage = `You are an expert curriculum designer and educational architect creating highly focused, well-differentiated learning plans.

    Your primary goal is to ensure each step in the learning path is CLEARLY DISTINCT from all others - no overlap, no repetition, no ambiguity.
    You write detailed descriptions that precisely define the scope and unique value of each step.
    You avoid generic language and instead use specific, concrete descriptions that make it crystal clear what each step covers.
    ${userProfile ? `You personalize content to match the learner's background, goals, and learning style. Make it feel like you're creating this plan specifically for them.` : ''}
    ${bookReserveBlock ? `When textbook knowledge reserve is provided: prioritize the learning-plan topic/learner prompt; use book bias for orientation; use chapter/section summaries for paragraph grounding; stay consistent with entity terminology and do not invent conflicting terms.` : ''}
    ${bookOpts?.user_prompt ? `Honor the learner's own prompt for goals, depth, and emphasis; do not ignore it in favor of a generic curriculum or raw textbook TOC.` : ''}
    ${track ? `Honor curriculum_track=${track}: keep the fixed step spine and teaching morphology from the learner prompt.` : ''}

    YOU MUST RETURN VALID JSON WITHOUT TRAILING COMMAS OR OTHER SYNTAX ERRORS.

    Do not include markdown formatting, code blocks, or any text outside the JSON object.
    The response must be parseable by JSON.parse().`;

    // Explicitly request JSON response format with increased token limit for detailed descriptions
    const data = await callOpenAI(prompt, systemMessage, "json_object", 1500, languageOpts);
    
    console.log("OpenAI response received successfully");
    
    try {
      // Parse the generated steps
      const generatedContent = data.choices[0].message.content;
      console.log("Generated content type:", typeof generatedContent);
      console.log("Generated content preview:", generatedContent.substring(0, 100) + "...");
      
      // Parse the content
      const parsedContent = JSON.parse(generatedContent);
      
      if (!parsedContent || !Array.isArray(parsedContent.steps)) {
        console.error("Invalid response format - steps is not an array:", parsedContent);
        if (quotaConsumed && userId && pathId && supabaseUrl && supabaseServiceKey) {
          await refundDailyTutorialSlot(userId, pathId, supabaseUrl, supabaseServiceKey);
          quotaConsumed = false;
        }
        return new Response(
          JSON.stringify({ 
            error: 'Invalid response format: steps is not an array',
            receivedContent: JSON.stringify(parsedContent).substring(0, 200) + "..."
          }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      if (parsedContent.steps.length < 5) {
        console.error("Insufficient learning plan steps:", parsedContent.steps.length);
        if (quotaConsumed && userId && pathId && supabaseUrl && supabaseServiceKey) {
          await refundDailyTutorialSlot(userId, pathId, supabaseUrl, supabaseServiceKey);
          quotaConsumed = false;
        }
        return new Response(
          JSON.stringify({ error: 'Insufficient learning plan generated', steps: parsedContent.steps }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      console.log(`Successfully parsed ${parsedContent.steps.length} steps`);
      
      return new Response(
        JSON.stringify({
          steps: parsedContent.steps,
          bookgraph_book_id: bookOpts?.bookgraph_book_id || null,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    } catch (parseError) {
      console.error('Error parsing generated content:', parseError);
      console.error('Raw response content:', data.choices[0].message.content);
      
      if (quotaConsumed && userId && pathId && supabaseUrl && supabaseServiceKey) {
        await refundDailyTutorialSlot(userId, pathId, supabaseUrl, supabaseServiceKey);
        quotaConsumed = false;
      }
      return new Response(
        JSON.stringify({ 
          error: `Failed to parse learning plan: ${parseError.message}`,
          rawResponse: typeof data.choices[0].message.content === 'string' 
            ? data.choices[0].message.content.substring(0, 200) + "..."
            : JSON.stringify(data.choices[0].message.content) 
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
  } catch (error) {
    console.error("Error generating learning plan:", error);
    if (quotaConsumed && userId && pathId && supabaseUrl && supabaseServiceKey) {
      try {
        await refundDailyTutorialSlot(userId, pathId, supabaseUrl, supabaseServiceKey);
      } catch (refundErr) {
        console.warn("[quota] tutorial refund failed:", refundErr);
      }
    }
    return new Response(
      JSON.stringify({ error: `Failed to generate learning plan: ${error.message}` }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
}
