import { Step } from "@/components/learning/LearningStep";
import { generateStepContentWithRetry } from "./generateStepContentWithRetry";
import { supabase } from "@/integrations/supabase/client";

interface GenerationResult {
  stepId: string;
  success: boolean;
  error?: string;
}

/** Concurrent step-body generations per path (LLM + book pack). */
const CONTENT_GEN_CONCURRENCY = 5;

const abortByPath = new Map<string, AbortController>();

/** Cancel in-flight parallel body generation for a path (e.g. user abandoned). */
export function abortBackgroundContentGeneration(pathId: string) {
  const ctrl = abortByPath.get(pathId);
  if (ctrl) {
    ctrl.abort();
    abortByPath.delete(pathId);
  }
}

/** True when a parallel fan-out is already running for this path. */
export function isBackgroundContentGenerationActive(pathId: string): boolean {
  return abortByPath.has(pathId);
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  const runOne = async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const i = next++;
      if (i >= items.length) return;
      results[i] = await worker(items[i], i);
    }
  };

  const runners = Array.from(
    { length: Math.min(concurrency, Math.max(items.length, 1)) },
    () => runOne(),
  );
  await Promise.all(runners);
  return results;
}

/**
 * Pre-generate detailed_content for steps that lack it — in parallel.
 * Tutorial quota is path-level (one path ≈ 10 steps); step bodies do not consume slots.
 */
export const startBackgroundContentGeneration = async (
  steps: Step[],
  topic: string,
  pathId: string,
): Promise<GenerationResult[]> => {
  if (!topic || !pathId || !steps || steps.length === 0) {
    console.error("Missing required parameters for content generation");
    return [];
  }

  // Do not kill an in-flight fan-out (plan confirm + content-page resume race).
  if (abortByPath.has(pathId)) {
    console.log(
      `Background content generation already active for path ${pathId}; skip restart`,
    );
    return [];
  }

  const ctrl = new AbortController();
  abortByPath.set(pathId, ctrl);

  console.log(
    `Starting parallel content generation for ${steps.length} steps (concurrency=${CONTENT_GEN_CONCURRENCY})`,
  );

  try {
    const results = await mapPool(
      steps,
      CONTENT_GEN_CONCURRENCY,
      async (step, i) => {
        if (ctrl.signal.aborted) {
          return {
            stepId: step.id,
            success: false,
            error: "cancelled",
          } satisfies GenerationResult;
        }

        try {
          const { data, error } = await supabase
            .from("learning_steps")
            .select("detailed_content")
            .eq("id", step.id)
            .single();

          if (error) {
            console.error(`Error checking detailed content for step ${step.id}:`, error);
            return {
              stepId: step.id,
              success: false,
              error: `Database error: ${error.message}`,
            } satisfies GenerationResult;
          }

          if (data.detailed_content) {
            return { stepId: step.id, success: true } satisfies GenerationResult;
          }

          console.log(
            `Generating content for step ${i + 1}/${steps.length}: ${step.title}`,
          );
          await generateStepContentWithRetry(step, topic, true);
          console.log(
            `✓ Successfully generated content for step ${step.id} (${step.title})`,
          );
          return { stepId: step.id, success: true } satisfies GenerationResult;
        } catch (err) {
          const errorMessage =
            err instanceof Error ? err.message : "Unknown error occurred";
          console.error(
            `✗ Failed to generate content for step ${step.id} (${step.title}):`,
            errorMessage,
          );
          return {
            stepId: step.id,
            success: false,
            error: errorMessage,
          } satisfies GenerationResult;
        }
      },
      ctrl.signal,
    );

    const successful = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;
    console.log(
      `Content generation complete: ${successful} succeeded, ${failed} failed out of ${steps.length} steps`,
    );
    return results;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      console.log(`Content generation aborted for path ${pathId}`);
      return steps.map((s) => ({
        stepId: s.id,
        success: false,
        error: "cancelled",
      }));
    }
    throw e;
  } finally {
    if (abortByPath.get(pathId) === ctrl) {
      abortByPath.delete(pathId);
    }
  }
};
