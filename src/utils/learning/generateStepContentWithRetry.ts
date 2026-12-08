import { Step } from "@/components/learning/LearningStep";
import { generateStepContent } from "./generateStepContent";
import { withTimeout, withRetry, isRetryableError } from "@/utils/timeout";

// Multi-turn book-grounded gen (plan → write → refine) + nginx 320s.
const EDGE_FUNCTION_TIMEOUT_MS = 300000;
const MAX_RETRIES = 2;
const INITIAL_RETRY_DELAY_MS = 2000;

/**
 * Generate step content with timeout and retry logic.
 * Worst case ≈ 300s × 3 attempts + backoff ≈ 15 minutes per step.
 */
export const generateStepContentWithRetry = async (
  step: Step,
  topic: string,
  silent = false
): Promise<string> => {
  return withRetry(
    () => withTimeout(
      generateStepContent(step, topic, silent),
      EDGE_FUNCTION_TIMEOUT_MS,
      `Content generation for step "${step.title}" timed out after ${EDGE_FUNCTION_TIMEOUT_MS}ms`
    ),
    {
      maxRetries: MAX_RETRIES,
      initialDelayMs: INITIAL_RETRY_DELAY_MS,
      maxDelayMs: 5000, // Reduced from 10000 to speed up retries
      backoffMultiplier: 2,
      retryableErrors: (error) => {
        // Retry on timeouts and network errors
        if (isRetryableError(error)) {
          console.log(`Retrying step ${step.id} due to retryable error: ${error.message}`);
          return true;
        }
        // Don't retry on validation errors or missing parameters
        return false;
      },
    }
  );
};

