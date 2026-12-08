import { useState, useEffect, useRef, useCallback } from "react";
import { type LearningStepData } from "./types";
import { useFetchLearningSteps } from "./useFetchLearningSteps";
import { useStepCompletion } from "./useStepCompletion";
import { useRealtimeUpdates } from "./useRealtimeUpdates";
import {
  isBackgroundContentGenerationActive,
  startBackgroundContentGeneration,
} from "@/utils/learning/backgroundContentGeneration";

export type { LearningStepData } from "./types";

export const useLearningSteps = (pathId: string | null, topic: string | null) => {
  const [steps, setSteps] = useState<LearningStepData[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [generatingContent, setGeneratingContent] = useState<boolean>(false);
  const [generatedSteps, setGeneratedSteps] = useState<number>(0);
  
  // Track if we've already fetched steps
  const initialFetchComplete = useRef<boolean>(false);
  const generatedStepsRef = useRef<number>(0);
  const fanOutStartedRef = useRef<string | null>(null);

  // Function to count how many steps have detailed content - memoize as it's called frequently
  const countGeneratedSteps = useCallback((stepsArray: LearningStepData[]) => {
    return stepsArray.filter(step => !!step.detailed_content).length;
  }, []);

  // Import our extracted hooks
  const { fetchLearningSteps } = useFetchLearningSteps();
  const { markStepAsComplete } = useStepCompletion(setSteps);

  // Reset state when path changes to avoid carrying over previous progress
  useEffect(() => {
    setSteps([]);
    setGeneratedSteps(0);
    generatedStepsRef.current = 0;
    setGeneratingContent(false);
    setIsLoading(true);
    initialFetchComplete.current = false;
    fanOutStartedRef.current = null;
  }, [pathId]);

  // Resume parallel body generation if this path still has empty steps.
  // Retry after a finished fan-out that left gaps (timeouts / 499s).
  useEffect(() => {
    if (!pathId || !topic || steps.length === 0) return;
    const missing = steps.filter((s) => !s.detailed_content);
    if (missing.length === 0) {
      fanOutStartedRef.current = null;
      return;
    }
    if (isBackgroundContentGenerationActive(pathId)) {
      setGeneratingContent(true);
      return;
    }
    // Avoid tight retry loops: at most one restart every 20s per path.
    const now = Date.now();
    const last = fanOutStartedRef.current;
    if (last && last.startsWith(pathId + ":")) {
      const ts = Number(last.slice(pathId.length + 1));
      if (Number.isFinite(ts) && now - ts < 20000) return;
    }
    fanOutStartedRef.current = `${pathId}:${now}`;
    setGeneratingContent(true);
    startBackgroundContentGeneration(
      missing.map((s) => ({
        id: s.id,
        title: s.title,
        description:
          typeof s.content === "string"
            ? s.content
            : s.content
              ? JSON.stringify(s.content)
              : "",
      })),
      topic,
      pathId,
    ).catch((err) => {
      console.error("Resume background content generation failed:", err);
      fanOutStartedRef.current = null;
    });
  }, [pathId, topic, steps]);

  // Create a stable fetchSteps function - removed generatedSteps from dependencies
  const fetchSteps = useCallback(() => {
    return fetchLearningSteps(
      pathId,
      countGeneratedSteps,
      setSteps,
      setGeneratedSteps,
      setGeneratingContent,
      generatedStepsRef.current
    );
  }, [pathId, countGeneratedSteps, fetchLearningSteps]);

  // Keep the ref in sync with state to avoid dependency issues
  useEffect(() => {
    generatedStepsRef.current = generatedSteps;
  }, [generatedSteps]);

  // Initial fetch
  useEffect(() => {
    if (!pathId) return;
    
    const loadSteps = async () => {
      await fetchSteps();
      if (!initialFetchComplete.current) {
        setIsLoading(false);
        initialFetchComplete.current = true;
      }
    };
    
    loadSteps();
  }, [pathId, fetchSteps]);

  // Set up realtime updates
  useRealtimeUpdates(
    pathId,
    countGeneratedSteps,
    setSteps,
    setGeneratedSteps,
    setGeneratingContent,
    generatedSteps,
    fetchSteps,
    steps.length
  );

  return {
    steps,
    isLoading,
    generatingContent,
    generatedSteps,
    markStepAsComplete,
    setSteps
  };
};
