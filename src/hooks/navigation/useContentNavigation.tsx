
import { useState, useEffect, useRef, useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuth } from "@/hooks/auth";
import { useLearningSteps } from "@/hooks/learning-steps";
import { useTopicManagement } from "@/hooks/navigation/useTopicManagement";
import { useStepNavigation } from "@/hooks/navigation/useStepNavigation";
import { useContentGeneration } from "@/hooks/navigation/useContentGeneration";

export const useContentNavigation = () => {
  const { pathId, stepIndex } = useParams();
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const [hasRedirected, setHasRedirected] = useState(false);

  // Get topic from session storage or database
  const { topic, isLoading: topicLoading } = useTopicManagement(
    pathId || null,
    user,
    authLoading,
  );

  // Get learning steps data
  const {
    steps,
    isLoading: stepsLoading,
    markStepAsComplete,
    generatingContent: bgGenerating,
    generatedSteps: bgGenerated,
  } = useLearningSteps(pathId || null, topic);

  // Step navigation
  const {
    currentStep,
    topRef,
    handleMarkComplete,
    handleBack,
    goToProjects,
    navigateToStep,
    initializeStep,
    isLastStep
  } = useStepNavigation(pathId || null, steps);

  // Content generation status
  const {
    generatingContent,
    generatedSteps,
    initialLoading,
    updateGenerationStatus
  } = useContentGeneration(steps, pathId || null, topic, stepIndex || null);

  // Set step from URL parameter if available
  useEffect(() => {
    initializeStep(stepIndex || null);
  }, [stepIndex, initializeStep]);

  // Update generation status from useLearningSteps
  useEffect(() => {
    if (steps.length > 0) {
      updateGenerationStatus(bgGenerating, bgGenerated, steps.length, !!stepIndex);
    }
  }, [bgGenerating, bgGenerated, steps.length, stepIndex, updateGenerationStatus]);

  // When generation completes on path-level URL, jump to last reading position
  useEffect(() => {
    const allReady =
      steps.length > 0 && generatedSteps >= steps.length && !generatingContent;
    if (
      !hasRedirected &&
      !initialLoading &&
      allReady &&
      pathId &&
      !stepIndex
    ) {
      setHasRedirected(true);
      void (async () => {
        const { getResumeStepIndex } = await import("@/utils/projectUtils");
        const idx = await getResumeStepIndex(pathId);
        // Preserve scroll — useContentScrollMemory restores saved Y.
        navigateToStep(Math.min(idx, steps.length - 1), { resetScroll: false });
      })();
    }
  }, [
    generatingContent,
    generatedSteps,
    steps.length,
    pathId,
    hasRedirected,
    stepIndex,
    initialLoading,
    navigateToStep,
  ]);

  // Bad / early deep-link: drop to path-level loader until outline+bodies exist.
  useEffect(() => {
    if (!pathId || !stepIndex || stepsLoading || topicLoading) return;
    if (steps.length === 0 || generatedSteps < steps.length) {
      navigate(`/content/${pathId}`, { replace: true });
    }
  }, [
    pathId,
    stepIndex,
    stepsLoading,
    topicLoading,
    steps.length,
    generatedSteps,
    navigate,
  ]);

  // Wrap markStepAsComplete to pass it to the step navigation hook
  const handleMarkCompleteWithStep = async () => {
    await handleMarkComplete(markStepAsComplete);
  };

  // Memoize current step data to prevent re-renders
  const currentStepData = useMemo(() => steps[currentStep], [steps, currentStep]);

  return {
    topic,
    currentStep,
    pathId: pathId || null,
    steps,
    isLoading: stepsLoading || initialLoading || topicLoading,
    generatingContent,
    generatedSteps,
    handleMarkComplete: handleMarkCompleteWithStep,
    handleBack,
    goToProjects,
    isLastStep,
    currentStepData,
    topRef,
    navigateToStep
  };
};
