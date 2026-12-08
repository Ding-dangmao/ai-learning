
import { supabase } from "@/integrations/supabase/client";
import { getCurrentUserId } from "@/integrations/topc-auth/currentUser";
import {
  contentStepHref,
  readTutorialReadingPosition,
} from "@/utils/learning/tutorialReadingPosition";

/**
 * Resolve the step index to resume for a learning path.
 * Preference: local reading position → last learning session step → first incomplete → 0.
 */
export const getResumeStepIndex = async (pathId: string): Promise<number> => {
  if (!pathId) return 0;

  const { data: steps, error } = await supabase
    .from("learning_steps")
    .select("id, order_index, completed")
    .eq("path_id", pathId)
    .order("order_index", { ascending: true });

  if (error || !steps?.length) return 0;
  const maxIdx = steps.length - 1;

  const local = readTutorialReadingPosition(pathId);
  if (local && local.stepIndex >= 0 && local.stepIndex <= maxIdx) {
    return local.stepIndex;
  }

  const userId = getCurrentUserId();
  if (userId) {
    const { data: lastSessions } = await supabase
      .from("learning_sessions")
      .select("step_id")
      .eq("user_id", userId)
      .eq("path_id", pathId)
      .not("step_id", "is", null)
      .order("started_at", { ascending: false })
      .limit(1);

    const lastStepId = lastSessions?.[0]?.step_id;
    if (lastStepId) {
      const lastIndex = steps.findIndex((s) => s.id === lastStepId);
      if (lastIndex >= 0) return lastIndex;
    }
  }

  const firstIncomplete = steps.findIndex((s) => !s.completed);
  return firstIncomplete >= 0 ? firstIncomplete : 0;
};

/** Href to continue a tutorial at the last reading step. */
export const getResumeContentHref = async (pathId: string): Promise<string> => {
  const stepIndex = await getResumeStepIndex(pathId);
  return contentStepHref(pathId, stepIndex);
};

/**
 * Deletes a learning path and all associated steps
 * @param pathId The ID of the learning path to delete
 * @returns A promise that resolves to true if deletion was successful, false otherwise
 */
export const deleteLearningPath = async (pathId: string): Promise<boolean> => {
  if (!pathId) {
    console.error("No project ID provided");
    return false;
  }

  try {
    const userId = getCurrentUserId();
    if (!userId) {
      console.error("You need to be logged in to delete projects");
      return false;
    }

    // Only the owner can delete; personal forks of a community path stay intact
    // because forked_from_id uses ON DELETE SET NULL.
    const { data: owned, error: ownedErr } = await supabase
      .from("learning_paths")
      .select("id")
      .eq("id", pathId)
      .eq("user_id", userId)
      .maybeSingle();

    if (ownedErr || !owned) {
      console.error("Not allowed to delete this project", ownedErr);
      return false;
    }

    // Belt-and-suspenders: detach personal copies before deleting a community source.
    const { error: detachErr } = await supabase
      .from("learning_paths")
      .update({ forked_from_id: null })
      .eq("forked_from_id", pathId);

    if (detachErr) {
      console.warn("Failed to detach forks before delete:", detachErr);
    }

    const { error: stepsError } = await supabase
      .from("learning_steps")
      .delete()
      .eq("path_id", pathId);

    if (stepsError) {
      console.error("Error deleting learning steps:", stepsError);
      return false;
    }

    const { error: pathError } = await supabase
      .from("learning_paths")
      .delete()
      .eq("id", pathId)
      .eq("user_id", userId);

    if (pathError) {
      console.error("Error deleting learning path:", pathError);
      return false;
    }

    return true;
  } catch (error) {
    console.error("Error in deleteLearningPath:", error);
    return false;
  }
};
