
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "./utils/cors.ts";
import { generateLearningPlan } from "./handlers/plan-generator.ts";
import { generateQuestions } from "./handlers/questions-generator.ts";
import { generateStepContent } from "./handlers/content-generator.ts";
import { cancelTutorialPlan } from "./handlers/cancel-plan.ts";
import { handleVisualExplainer } from "./handlers/visual-explainer.ts";

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Parse request body
    const { 
      stepId, 
      topic, 
      title, 
      stepNumber, 
      totalSteps, 
      generatePlan, 
      cancelPlan,
      generateQuestions: shouldGenerateQuestions, 
      content, 
      silent,
      userId,
      pathId,
      regenerate,
      stylePreferences,
      language,
      languageName,
      bookgraph_book_id,
      focus_entity_ids,
      chapter_ids,
      selected_chapter_ids,
      selected_chapter_titles,
      user_prompt,
      curriculum_track,
      outline_revision,
      visualExplainer,
      proposal,
      description,
    } = await req.json();

    const languageOpts = { language, languageName };
    const bookOpts = {
      bookgraph_book_id,
      focus_entity_ids: Array.isArray(focus_entity_ids) ? focus_entity_ids : [],
      chapter_ids: Array.isArray(chapter_ids)
        ? chapter_ids
        : Array.isArray(selected_chapter_ids)
        ? selected_chapter_ids
        : [],
      selected_chapter_titles: Array.isArray(selected_chapter_titles)
        ? selected_chapter_titles
        : [],
      user_prompt: typeof user_prompt === "string" ? user_prompt.trim() : "",
      curriculum_track:
        typeof curriculum_track === "string" ? curriculum_track.trim() : "",
      outline_revision:
        typeof outline_revision === "string" ? outline_revision.trim() : "",
    };

    if (cancelPlan) {
      return await cancelTutorialPlan(
        pathId,
        userId,
        corsHeaders,
        supabaseUrl,
        supabaseServiceKey,
      );
    }

    if (visualExplainer === "propose" || visualExplainer === "build") {
      return await handleVisualExplainer({
        mode: visualExplainer,
        topic: topic || title || "",
        title: title || topic || "",
        description: typeof description === "string" ? description : "",
        proposal,
        languageOpts,
      });
    }

    // If generateQuestions is true, generate related questions for the content
    if (shouldGenerateQuestions) {
      return await generateQuestions(content, topic, title, corsHeaders, languageOpts);
    }
    
    // If generatePlan is true, we'll generate a learning plan
    if (generatePlan) {
      return await generateLearningPlan(
        topic,
        corsHeaders,
        userId,
        pathId,
        supabaseUrl,
        supabaseServiceKey,
        languageOpts,
        bookOpts,
      );
    } else {
      // Detailed content generation (with optional regeneration and style preferences)
      return await generateStepContent(
        stepId, 
        topic, 
        title, 
        stepNumber, 
        totalSteps, 
        supabaseUrl, 
        supabaseServiceKey, 
        corsHeaders,
        userId,
        pathId,
        regenerate,
        stylePreferences,
        languageOpts,
        bookOpts,
      );
    }
  } catch (error) {
    console.error('Error in generate-learning-content function:', error);
    
    return new Response(
      JSON.stringify({ error: error.message || 'Internal server error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
