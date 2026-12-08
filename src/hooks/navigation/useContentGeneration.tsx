import { useState, useRef, useCallback, useEffect } from "react";

/**
 * Mirrors useLearningSteps generation progress.
 * Keep the full-page loader until all step bodies exist — do not drop into a
 * step route early just because the URL already has /step/N.
 */
export function useContentGeneration(
  steps: any[],
  _pathId: string | null,
  _topic: string | null,
  _stepId: string | null,
) {
  const [generatingContent, setGeneratingContent] = useState<boolean>(false);
  const [generatedSteps, setGeneratedSteps] = useState<number>(0);
  const [initialLoading, setInitialLoading] = useState<boolean>(true);

  const lastUpdateTime = useRef<number>(Date.now());
  const UPDATE_THRESHOLD_MS = 2000;

  // Reset when the step list disappears (path switch).
  useEffect(() => {
    if (steps.length === 0) {
      setInitialLoading(true);
    }
  }, [steps.length]);

  const updateGenerationStatus = useCallback(
    (
      bgGenerating: boolean,
      bgGenerated: number,
      stepsLength: number,
      _hasStepId: boolean,
    ) => {
      const now = Date.now();
      const isGenerationComplete =
        !bgGenerating && stepsLength > 0 && bgGenerated >= stepsLength;

      const shouldUpdate =
        isGenerationComplete ||
        now - lastUpdateTime.current > UPDATE_THRESHOLD_MS;

      if (!shouldUpdate) return;

      lastUpdateTime.current = now;
      setGeneratingContent((prev) =>
        bgGenerating !== prev ? bgGenerating : prev,
      );
      setGeneratedSteps((prev) =>
        bgGenerated !== prev ? bgGenerated : prev,
      );

      // Only leave the blocking loader when every step body is ready.
      if (isGenerationComplete) {
        setInitialLoading(false);
      } else if (stepsLength > 0 && bgGenerating) {
        // Still generating — keep blocking loader.
        setInitialLoading(true);
      }
    },
    [],
  );

  return {
    generatingContent,
    generatedSteps,
    initialLoading,
    updateGenerationStatus,
  };
}
