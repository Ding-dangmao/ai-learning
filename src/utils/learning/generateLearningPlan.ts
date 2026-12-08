
import { supabase } from "@/integrations/supabase/client";
import { Step } from "@/components/learning/LearningStep";
import { startBackgroundContentGeneration } from "./backgroundContentGeneration";
import { triggerMentalModelGeneration } from "@/utils/triggerMentalModelGeneration";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";
import {
  clearBookLearningSession,
  loadBookLearningSession,
} from "@/integrations/bookgraph/client";
import { requireCurrentUserId } from "@/integrations/topc-auth/currentUser";
import { resolveContentPreferences } from "@/utils/content/resolveContentPreferences";
import {
  preferencesInvokeFields,
  syncPathContentPreferences,
  writeSessionContentPreferences,
} from "@/utils/content/syncPathContentPreferences";
import {
  assertDailyTutorialQuotaAvailable,
  notifyArticleQuotaChanged,
  parseDailyArticleLimitPayload,
  topcFunctionHeaders,
} from "@/utils/learning/dailyArticleQuota";
import {
  practiceTopicFromSkill,
  topicFingerprint,
  unwrapPracticeTopic,
} from "@/utils/learning/topicFingerprint";

async function findExistingPathForTopic(
  userId: string,
  topic: string,
): Promise<{ id: string; topic: string; is_approved: boolean | null } | null> {
  const want = topicFingerprint(topic);
  if (!want) return null;

  // Exact match first (fast path)
  const { data: exact, error: exactErr } = await supabase
    .from("learning_paths")
    .select("id, topic, is_approved")
    .eq("topic", topic)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (exactErr) throw new Error("Failed to check existing learning paths");
  if (exact?.[0]) return exact[0];

  // Fingerprint match: unwrap / case / spacing variants of the same skill
  const { data: recent, error: listErr } = await supabase
    .from("learning_paths")
    .select("id, topic, is_approved")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(80);
  if (listErr) throw new Error("Failed to check existing learning paths");
  return (
    (recent || []).find((row) => topicFingerprint(row.topic) === want) || null
  );
}

// Generate a learning plan for a given topic
export const generateLearningPlan = async (topic: string): Promise<Step[]> => {
  const userId = requireCurrentUserId();

  const bookSession = loadBookLearningSession();

  const existingPath = await findExistingPathForTopic(userId, topic);

  let pathId: string;

  // If a path already exists, use it, otherwise create a new one
  // Resolve once and keep session + path aligned before any LLM call.
  let stylePreferences = await resolveContentPreferences(userId, null, topic);
  writeSessionContentPreferences(stylePreferences);

  if (existingPath) {
    pathId = existingPath.id;
    console.log("Found existing learning path:", pathId);
    stylePreferences = await syncPathContentPreferences(pathId, stylePreferences);

    // Check if the path already has steps
    const { data: existingSteps, error: stepsError } = await supabase
      .from('learning_steps')
      .select('id, title, content, order_index')
      .eq('path_id', pathId)
      .order('order_index');
      
    if (stepsError) {
      console.error("Error checking existing steps:", stepsError);
      throw new Error("Failed to check existing learning steps");
    }
    
    // If steps exist, return them
    if (existingSteps && existingSteps.length > 0) {
      console.log(`Found ${existingSteps.length} existing steps for path ${pathId}`);

      // Only generate step bodies after outline approval (confirm-outline gate).
      if (existingPath.is_approved) {
        startBackgroundContentGeneration(
          existingSteps.map((step) => ({
            id: step.id,
            title: step.title,
            description: step.content || "",
          })),
          topic,
          pathId,
        );
      }

      return existingSteps.map((step) => ({
        id: step.id,
        title: step.title,
        description: step.content || "",
      }));
    }
  } else {
    // New tutorial path consumes one daily slot (≈10 outline steps).
    await assertDailyTutorialQuotaAvailable();

    // Canonicalize nested "做一个「做一个 X 项目」项目" wrappers before insert.
    const core = unwrapPracticeTopic(topic);
    const hasZh = /[\u4e00-\u9fff]/.test(topic);
    const looksPractice =
      /^做一个/.test(topic.trim()) || /^Build\s+a\s+/i.test(topic.trim());
    const canonicalTopic = looksPractice
      ? practiceTopicFromSkill(core, hasZh)
      : topic.trim();

    // Create a new learning path with preferences
    console.log("Creating new learning path for topic:", canonicalTopic);
    
    // Try to insert with preferences first, fallback to basic insert if columns don't exist
    let newPath;
    let createError;
    
    const insertData: Record<string, any> = {
      topic: canonicalTopic,
      user_id: userId,
      is_approved: false,
      ...stylePreferences
    };
    
    const { data, error } = await supabase
      .from('learning_paths')
      .insert(insertData)
      .select();
    
    createError = error;
    newPath = data;
    
    // If error is about missing columns, try without preferences
    if (createError && createError.message?.includes('column') && createError.message?.includes('schema cache')) {
      console.warn("Content preference columns not found, creating path without preferences:", createError.message);
      const { data: basicData, error: basicError } = await supabase
        .from('learning_paths')
        .insert({
          topic,
          user_id: userId,
          is_approved: false
        })
        .select();
      
      createError = basicError;
      newPath = basicData;
    }
      
    if (createError || !newPath || newPath.length === 0) {
      console.error("Error creating new learning path:", createError);
      throw new Error(`Failed to create learning path: ${createError?.message || 'Unknown error'}`);
    }
    
    pathId = newPath[0].id;
    console.log("New learning path created:", pathId);
    stylePreferences = await syncPathContentPreferences(pathId, stylePreferences);

    if (bookSession?.bookgraph_book_id) {
      const { error: bookCtxError } = await supabase
        .from("learning_path_book_context")
        .upsert(
          {
            path_id: pathId,
            bookgraph_book_id: bookSession.bookgraph_book_id,
            selected_entity_ids: bookSession.selected_entity_ids || [],
            pack_snapshot_meta: {
              title: bookSession.title,
              selected_entity_names: bookSession.selected_entity_names || [],
              selected_chapter_ids: bookSession.selected_chapter_ids || [],
              selected_chapter_titles: bookSession.selected_chapter_titles || [],
              user_prompt: bookSession.user_prompt || null,
              curriculum_track: bookSession.curriculum_track || null,
            },
            updated_at: new Date().toISOString(),
          },
          { onConflict: "path_id" },
        );
      if (bookCtxError) {
        console.warn("Failed to save learning_path_book_context:", bookCtxError.message);
      }
    }
  }
  
  // Now generate the learning plan steps using AI
  try {
    console.log("Calling edge function to generate learning plan");
    
    // Call the edge function to generate a learning plan with user context
    // Bounded wait: nginx allows 600s, so time out at 540s instead of spinning forever.
    const invokePromise = supabase.functions.invoke('generate-learning-content', {
      headers: topcFunctionHeaders(),
      body: {
        topic,
        generatePlan: true,
        userId: userId,
        pathId: pathId,
        ...preferencesInvokeFields(stylePreferences),
        ...(bookSession?.bookgraph_book_id
          ? {
              bookgraph_book_id: bookSession.bookgraph_book_id,
              focus_entity_ids: bookSession.selected_entity_ids || [],
              chapter_ids: bookSession.selected_chapter_ids || [],
              selected_chapter_titles: bookSession.selected_chapter_titles || [],
              user_prompt: bookSession.user_prompt || undefined,
              curriculum_track: bookSession.curriculum_track || undefined,
            }
          : {}),
        ...getAiLanguagePayload(),
      }
    });

    const response = await Promise.race([
      invokePromise,
      new Promise<never>((_, reject) =>
        setTimeout(
          () =>
            reject(
              new Error(
                "Outline generation timed out after 540s (server still running); please retry",
              ),
            ),
          540_000,
        ),
      ),
    ]);

    const data = response.data;
    const quotaErr = parseDailyArticleLimitPayload(data);
    if (quotaErr) throw quotaErr;
    
    if (response.error) {
      console.error("Edge function error:", response.error);
      throw new Error("Failed to generate learning plan using AI");
    }

    if (data?.code === "BOOKGRAPH_BRIDGE_UNAVAILABLE" || data?.error?.includes?.("BookGraph bridge")) {
      throw new Error(data.error || "BookGraph bridge unavailable");
    }

    if (data?.error) {
      throw new Error(String(data.error));
    }
    
    if (!data || !data.steps || !Array.isArray(data.steps)) {
      console.error("Invalid response format:", data);
      throw new Error("Invalid learning plan generated");
    }

    // Persist cross-step teaching contracts (draft→integrate + figure allocation).
    const orchestration = data.teaching_orchestration;
    if (
      pathId &&
      orchestration &&
      typeof orchestration === "object" &&
      Array.isArray((orchestration as { steps?: unknown }).steps)
    ) {
      try {
        const { data: ctxRow } = await supabase
          .from("learning_path_book_context")
          .select("pack_snapshot_meta, bookgraph_book_id")
          .eq("path_id", pathId)
          .maybeSingle();
        const prevMeta =
          ctxRow?.pack_snapshot_meta &&
          typeof ctxRow.pack_snapshot_meta === "object"
            ? (ctxRow.pack_snapshot_meta as Record<string, unknown>)
            : {};
        const nextMeta = {
          ...prevMeta,
          teaching_orchestration: orchestration,
          teaching_orchestration_at: new Date().toISOString(),
        };
        if (ctxRow) {
          const { error: orchErr } = await supabase
            .from("learning_path_book_context")
            .update({
              pack_snapshot_meta: nextMeta,
              updated_at: new Date().toISOString(),
            })
            .eq("path_id", pathId);
          if (orchErr) {
            console.warn("Failed to update teaching_orchestration:", orchErr.message);
          }
        } else if (bookSession?.bookgraph_book_id) {
          // Context row missing — still persist orchestration with book ids.
          const { error: orchErr } = await supabase
            .from("learning_path_book_context")
            .upsert(
              {
                path_id: pathId,
                bookgraph_book_id: bookSession.bookgraph_book_id,
                selected_entity_ids: bookSession.selected_entity_ids || [],
                pack_snapshot_meta: {
                  title: bookSession.title,
                  selected_entity_names: bookSession.selected_entity_names || [],
                  selected_chapter_ids: bookSession.selected_chapter_ids || [],
                  selected_chapter_titles: bookSession.selected_chapter_titles || [],
                  user_prompt: bookSession.user_prompt || null,
                  curriculum_track: bookSession.curriculum_track || null,
                  ...nextMeta,
                },
                updated_at: new Date().toISOString(),
              },
              { onConflict: "path_id" },
            );
          if (orchErr) {
            console.warn("Failed to upsert teaching_orchestration:", orchErr.message);
          }
        } else {
          console.warn("teaching_orchestration not persisted: no book_context row");
        }
      } catch (e) {
        console.warn("Failed to persist teaching_orchestration:", e);
      }
    } else if (orchestration && (orchestration as { error?: string }).error) {
      console.warn(
        "teaching_orchestration error from API:",
        (orchestration as { error?: string }).error,
      );
    }

    if (bookSession) {
      clearBookLearningSession();
    }

    // Refresh badge after plan generation (path-level consume is idempotent).
    notifyArticleQuotaChanged();
    
    console.log(`Generated ${data.steps.length} steps for learning plan`);
    
    const steps: Step[] = [];
    
    // Insert the AI-generated steps into the database
    // Fix: Ensure we're using the user's auth token, not the anonymous token
    for (let i = 0; i < data.steps.length; i++) {
      const step = data.steps[i];
      
      if (!step.title || !step.description) {
        console.warn(`Step ${i} is missing title or description, skipping`);
        continue;
      }
      
      const { data: stepData, error: stepError } = await supabase
        .from('learning_steps')
        .insert({
          title: step.title,
          content: step.description,
          path_id: pathId,
          order_index: i,
          completed: false
        })
        .select();
        
      if (stepError || !stepData || stepData.length === 0) {
        console.error(`Error creating step ${i}:`, stepError);
        // Continue with other steps even if one fails
        continue;
      }
      
      steps.push({
        id: stepData[0].id,
        title: stepData[0].title,
        description: stepData[0].content || ""
      });
    }
    
    if (steps.length === 0) {
      throw new Error("No learning steps were created");
    }
    
    console.log(`Successfully created ${steps.length} learning steps`);

    // LI-A: mid-tutorial assessment blueprint (non-blocking)
    supabase.functions
      .invoke("generate-tutorial-assessment", {
        headers: topcFunctionHeaders(),
        body: { path_id: pathId },
      })
      .then(({ error }) => {
        if (error) console.warn("Failed to create assessment blueprint:", error.message || error);
      })
      .catch((err) => console.warn("Assessment blueprint invoke failed:", err));

    // Trigger mental model image generation in background
    triggerMentalModelGeneration(pathId, topic).catch(error => {
      console.error('Failed to trigger mental model generation:', error);
      // Don't throw - this shouldn't block the learning plan creation
    });

    // No need to start background generation here - it will start after plan approval

    return steps;
  } catch (error) {
    console.error("Error generating learning plan:", error);
    throw new Error("Failed to generate learning plan");
  }
};
