// @ts-nocheck
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createAIClient } from '../_shared/ai-provider/index.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface RequestBody {
  action: 'generate-topics' | 'generate-skills' | 'generate-plan';
  language?: 'zh' | 'en';
  languageName?: string;
  interest?: {
    category: string;
    title?: string;
    description?: string;
    examples?: string[];
    freeText?: string;
  };
  topic?: {
    id: string;
    title: string;
    description: string;
  };
  skills?: Array<{
    id: string;
    name: string;
    level: string;
  }>;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const { action, interest, topic, skills, language, languageName } = await req.json() as RequestBody;
    // Default to Chinese unless explicitly English
    const outputLanguage = languageName || (language === 'en' ? 'English' : 'Chinese');
    const languageRule = `IMPORTANT: Write ALL human-readable text in ${outputLanguage}. Keep JSON keys in English.`;

    const aiClient = createAIClient();

    let prompt = '';
    let systemPrompt = `You are an expert learning advisor who creates personalized learning journeys. Respond with valid JSON only. ${languageRule}`;

    switch (action) {
      case 'generate-topics': {
        const categoryLabel = interest?.title || interest?.freeText || interest?.category || 'general learning';
        const categoryDesc = interest?.description || '';
        const examples = Array.isArray(interest?.examples) ? interest!.examples!.filter(Boolean) : [];
        const exampleHint = examples.length
          ? `Seed examples in this category: ${examples.join(', ')}.`
          : '';
        const freeTextHint = interest?.freeText
          ? `User free-text request: "${interest.freeText}".`
          : '';

        systemPrompt +=
          ' Generate 24-36 diverse, specific learning topics STRICTLY inside the given category. Reject off-topic ideas. Just topic names. Respond with valid JSON.';
        prompt = `The learner selected this interest category:
- id: ${interest?.category || 'custom'}
- title: ${categoryLabel}
- description: ${categoryDesc || '(none)'}
${exampleHint}
${freeTextHint}

Generate 24-36 concrete learning topic names that CLEARLY belong to "${categoryLabel}".
Hard constraints:
1) Every topic must be about this category only.
2) Do NOT invent topics from unrelated domains (e.g. if category is application integration, do not return marketing/HR/finance topics).
3) Prefer practical skills, tools, patterns, and project-shaped topics.
4) Mix broader foundations and narrower specializations.
5) No descriptions — names only.
${languageRule}

Return ONLY this JSON structure:
{
  "topics": ["Topic name 1", "Topic name 2", "Topic name 3"]
}`;
        break;
      }

      case 'generate-skills':
        systemPrompt += ' Generate 30-40 subtopics based on the parent topic. Just names. Respond with valid JSON.';
        prompt = `For the topic "${topic?.title}", generate 30-40 related subtopics someone could dive deeper into.

Make them specific and diverse. Mix different angles, applications, and specializations.
${languageRule}

Return ONLY this JSON structure:
{
  "skills": ["Subtopic 1", "Subtopic 2", "Subtopic 3", ... 30-40 total]
}`;
        break;

      case 'generate-plan':
        systemPrompt += ' Create a detailed, actionable learning plan.';
        const skillsList = skills?.map(s => `${s.name} (${s.level})`).join(', ');
        prompt = `Create a personalized learning plan for someone learning "${topic?.title}" with these selected skills: ${skillsList}

${languageRule}

Return a JSON object with this structure:
{
  "title": "Personalized plan title",
  "description": "Overview of what they'll achieve",
  "totalDuration": "e.g., 12 weeks",
  "weeklyCommitment": "e.g., 10-15 hours",
  "milestones": [
    {
      "week": 1,
      "title": "Milestone title",
      "description": "What they'll accomplish",
      "tasks": ["Task 1", "Task 2", "Task 3"]
    }
  ],
  "firstProject": {
    "title": "Project name",
    "description": "What they'll build",
    "skills": ["Skill 1", "Skill 2"],
    "estimatedTime": "e.g., 8 hours"
  },
  "resources": [
    {
      "type": "video|article|course|documentation",
      "title": "Resource title",
      "duration": "e.g., 2 hours",
      "free": true/false
    }
  ],
  "nextSteps": ["Step 1", "Step 2", "Step 3"]
}`;
        break;

      default:
        throw new Error('Invalid action');
    }

    const response = await aiClient.chat({
      functionType: 'content-generation',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt }
      ],
      maxTokens: 2000,
      temperature: 0.7,
      responseFormat: 'json_object',
      language: language === 'en' ? 'en' : 'zh',
      languageName: outputLanguage,
    });

    let result;
    try {
      // Parse the JSON response
      if (!response.content) {
        throw new Error('Empty response from AI');
      }
      result = JSON.parse(response.content);
    } catch (parseError) {
      console.error('Failed to parse AI response:', response.content);
      throw new Error('Invalid response format from AI');
    }

    // Normalize result shape for each action to ensure consistent responses
    try {
      let normalized: any;
      if (action === 'generate-topics') {
        const topics: any = (result && Array.isArray(result.topics)) ? result.topics : Array.isArray(result) ? result : [];

        if (!Array.isArray(topics) || topics.some((t: any) => typeof t !== 'string')) {
          throw new Error('Invalid topics format');
        }

        normalized = { topics };
      } else if (action === 'generate-skills') {
        const skillsArr: any = (result && Array.isArray(result.skills)) ? result.skills : Array.isArray(result) ? result : [];
        if (!Array.isArray(skillsArr) || skillsArr.some((s: any) => typeof s !== 'string')) {
          throw new Error('Invalid skills format');
        }
        normalized = { skills: skillsArr };
      } else if (action === 'generate-plan') {
        // Accept a very small plan and forward as-is
        const plan = (result && result.plan) ? result.plan : result;
        if (!plan || typeof plan !== 'object') {
          throw new Error('Invalid plan format');
        }
        normalized = { plan };
      }

      return new Response(
        JSON.stringify(normalized),
        {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          status: 200,
        }
      );
    } catch (normalizationError) {
      console.error('Normalization error:', normalizationError);
      return new Response(
        JSON.stringify({ error: normalizationError.message || 'Response normalization failed' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

  } catch (error) {
    console.error('Error in generate-learning-journey:', error);
    return new Response(
      JSON.stringify({
        error: error.message || 'An error occurred',
        success: false
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 500,
      }
    );
  }
});