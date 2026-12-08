import { useEffect, useRef } from "react";
import { LearningStepData } from "./types";

/**
 * Step generation progress — polling only (no Supabase Realtime).
 */
export const useRealtimeUpdates = (
  pathId: string | null,
  _countGeneratedSteps: (stepsArray: LearningStepData[]) => number,
  _setSteps: React.Dispatch<React.SetStateAction<LearningStepData[]>>,
  _setGeneratedSteps: React.Dispatch<React.SetStateAction<number>>,
  _setGeneratingContent: React.Dispatch<React.SetStateAction<boolean>>,
  generatedSteps: number,
  fetchLearningSteps: () => void | Promise<void>,
  totalSteps?: number,
) => {
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const generationCompleteRef = useRef<boolean>(false);
  const fetchRef = useRef(fetchLearningSteps);
  fetchRef.current = fetchLearningSteps;
  const generatedStepsRef = useRef(generatedSteps);
  generatedStepsRef.current = generatedSteps;
  const generationStartTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (!pathId || !totalSteps) return;
    if (generatedSteps >= totalSteps) {
      generationCompleteRef.current = true;
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    } else {
      generationCompleteRef.current = false;
    }
  }, [generatedSteps, pathId, totalSteps]);

  useEffect(() => {
    generationCompleteRef.current = false;
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  }, [pathId]);

  useEffect(() => {
    if (!pathId) return;

    pollIntervalRef.current = setInterval(() => {
      if (!generationCompleteRef.current) {
        fetchRef.current();
      } else if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    }, 3000);

    return () => {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [pathId]);

  useEffect(() => {
    if (generatedSteps === 0 && totalSteps && totalSteps > 0) {
      if (!generationStartTimeRef.current) {
        generationStartTimeRef.current = Date.now();
      }
    }
    if (totalSteps && generatedSteps >= totalSteps) {
      generationStartTimeRef.current = null;
    }
  }, [generatedSteps, totalSteps]);

  useEffect(() => {
    if (!pathId || !totalSteps) return;

    const healthCheckInterval = setInterval(() => {
      if (generationCompleteRef.current) return;
      if (generatedStepsRef.current < totalSteps) {
        fetchRef.current();
      }
      if (
        generationStartTimeRef.current &&
        Date.now() - generationStartTimeRef.current > 10 * 60 * 1000
      ) {
        fetchRef.current();
      }
    }, 5000);

    return () => clearInterval(healthCheckInterval);
  }, [pathId, totalSteps]);
};
