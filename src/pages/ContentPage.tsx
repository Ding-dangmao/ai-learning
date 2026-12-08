
import { useEffect, useState, useRef, useCallback } from "react";
import { motion } from "framer-motion";
import { useParams } from "react-router-dom";
import { useContentMode } from "@/hooks/content";
import { useContentNavigation } from "@/hooks/navigation";
import { useContentScrollMemory } from "@/hooks/navigation/useContentScrollMemory";
import { useLearningSession } from "@/hooks/analytics/useLearningSession";
import { useBehaviorTracking, usePromptTracking } from "@/hooks/analytics";
import { useProgressTracking } from "@/hooks/capability";
import { useAuth } from "@/hooks/auth";
import { supabase } from "@/integrations/supabase/client";
import { EDGE_FUNCTIONS } from "@/integrations/supabase/functions";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";
import { useI18n, interpolate } from "@/i18n";
import ContentDisplay from "@/components/content/common/ContentDisplay";
import ContentHeader from "@/components/content/ContentHeader";
import ShareArticleButton from "@/components/content/ShareArticleButton";
import ContentNavigation from "@/components/content/navigation/ContentNavigation";
import KnowledgeNuggetLoading from "@/components/content/loading/KnowledgeNuggetLoading";
import ContentError from "@/components/content/ContentError";
import ContentPageLayout from "@/components/content/layout/ContentPageLayout";
import ContentMiniMap from "@/components/content/navigation/ContentMiniMap";
import { useProjectCompletion } from "@/components/content/ProjectCompletion";
import DeepDiveSection from "@/components/content/deep-dive/DeepDiveSection";
import AIContentModal from "@/components/content/modals/AIContentModal";
import {
  type AssessmentStageBlock,
} from "@/components/content/assessment/TutorialAssessmentPanel";
import TutorialAssessmentEntry from "@/components/content/assessment/TutorialAssessmentEntry";
import { emitLearningEvent, stableCompletionEventId } from "@/utils/learning/emitLearningEvent";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { usePathLearningAccess } from "@/hooks/content/usePathLearningAccess";
import { setActivityTrajectoryMeta } from "@/utils/analytics/activityTrajectory";
import { buildInsightContext } from "@/utils/learning/insightContext";
const ContentPage = () => {
  const {
    pathId,
    stepIndex
  } = useParams();
  const { t } = useI18n();
  const L = t.loadingUi;
  const { user } = useAuth();
  const { canUseAiExtras, isCommunityPreview, loading: accessLoading } =
    usePathLearningAccess(pathId);

  // Track behavior and progress
  const { trackContentView, trackContentComplete, trackTaskSuccess, trackHintRequest } = useBehaviorTracking();
  const { logPrompt } = usePromptTracking();
  const { logProgress, markComplete, markPathCompleted } = useProgressTracking();
  const contentViewStartTime = useRef<Date | null>(null);
  const stepHintsRef = useRef(0);
  const stepAttemptsRef = useRef(1);
  const stepExamplesRef = useRef(0);
  const stepFailuresRef = useRef(0);

  const {
    setMode
  } = useContentMode();
  const {
    topic,
    currentStep,
    steps,
    isLoading,
    handleMarkComplete,
    handleBack,
    goToProjects,
    isLastStep,
    currentStepData,
    topRef,
    generatingContent,
    generatedSteps,
    navigateToStep
  } = useContentNavigation();

  useContentScrollMemory({
    pathId,
    stepIndex: currentStep,
    ready: Boolean(pathId && currentStepData && !isLoading),
  });

  // Track learning session after step is known so resume can return to last position
  const learningSession = useLearningSession({
    pathId: pathId,
    stepId: currentStepData?.id,
    contentMode: 'learning',
    referrerSource: 'content_page',
  });

  // Enrich independent activity trajectory with tutorial id (= learning_paths.id) + step
  useEffect(() => {
    const idx =
      stepIndex != null && stepIndex !== ""
        ? Number(stepIndex)
        : currentStep != null
          ? currentStep
          : null;
    setActivityTrajectoryMeta({
      pathId: pathId || null,
      stepId: currentStepData?.id || null,
      stepIndex: Number.isFinite(idx as number) ? (idx as number) : null,
      contentMode: "learning",
    });
  }, [pathId, currentStepData?.id, stepIndex, currentStep]);

  // Reset per-step counters when step changes
  useEffect(() => {
    stepHintsRef.current = 0;
    stepAttemptsRef.current = 1;
    stepExamplesRef.current = 0;
    stepFailuresRef.current = 0;
  }, [currentStepData?.id]);

  // Centralized modal state for Explore Further
  const [exploreFurtherModal, setExploreFurtherModal] = useState({
    open: false,
    question: "",
    content: "",
    isLoading: false,
    error: null as string | null
  });

  // Tutorial assessment dock (early + late, collapsible at top)
  const [assessmentStages, setAssessmentStages] = useState<AssessmentStageBlock[]>([]);
  const [assessmentMeta, setAssessmentMeta] = useState<{ total?: number; target?: number }>({});
  const assessmentLoadedRef = useRef<string | null>(null);
  const readingTickRef = useRef<number>(0);
  const visitedStepsRef = useRef<Set<string>>(new Set());

  // Use the custom hook directly
  const {
    completePath,
    isSubmitting,
    projectCompleted
  } = useProjectCompletion(pathId, () => goToProjects());

  // Track content view when step loads
  useEffect(() => {
    if (currentStepData?.id && pathId) {
      contentViewStartTime.current = new Date();
      trackContentView(
        currentStepData.id,
        'step',
        pathId,
        currentStepData.id
      );
    }
  }, [currentStepData?.id, pathId, trackContentView]);

  // LI-D: periodic reading progress + revisit flag
  useEffect(() => {
    if (!currentStepData?.id || !pathId || !user?.id) return;
    const stepId = currentStepData.id;
    const revisit = visitedStepsRef.current.has(stepId);
    visitedStepsRef.current.add(stepId);
    readingTickRef.current = 0;

    const tick = window.setInterval(() => {
      readingTickRef.current += 30;
      const scrollPercent = Math.min(
        100,
        Math.round(
          ((window.scrollY + window.innerHeight) /
            Math.max(document.documentElement.scrollHeight, 1)) *
            100,
        ),
      );
      void emitLearningEvent({
        eventType: "content_reading_progress",
        context: { path_id: pathId, step_id: stepId },
        payload: {
          active_seconds: 30,
          scroll_percent: scrollPercent,
          revisit,
          tick_total: readingTickRef.current,
        },
        source: "ContentPage",
      });
    }, 30000);

    // code practice signal if page has code fences
    const hasCode =
      typeof currentStepData?.detailed_content === "string" &&
      /```|`[^`]+`/.test(currentStepData.detailed_content);
    if (hasCode) {
      void emitLearningEvent({
        eventType: "code_practice_activity",
        context: { path_id: pathId, step_id: stepId },
        payload: { run_count: 0, hint_count: 0, code_present: true },
        source: "ContentPage",
      });
    }

    return () => window.clearInterval(tick);
  }, [currentStepData?.id, currentStepData?.detailed_content, pathId, user?.id]);

  // LI-A: ensure early+late assessments (~15 Q) live in tutorial top dock
  // Community preview (not copied) must not generate questions.
  const loadTutorialAssessments = useCallback(async () => {
    if (!pathId || !user?.id) return;
    if (accessLoading) return;
    if (!canUseAiExtras) {
      setAssessmentStages([]);
      setAssessmentMeta({});
      return;
    }
    if (typeof currentStep !== "number" || currentStep < 0) return;
    const key = `${pathId}`;

    // Chapter unlock removed — keep stages as loaded (always available).
    if (assessmentLoadedRef.current === key) {
      return;
    }

    try {
      const { data, error } = await supabase.functions.invoke("trigger-tutorial-assessment", {
        headers: topcFunctionHeaders(),
        body: {
          path_id: pathId,
          current_step_index: currentStep,
          ensure_all: true,
        },
      });
      if (error) {
        console.warn("[assessment] trigger failed", error);
        return;
      }
      if (!data?.ok || !Array.isArray(data?.stages)) return;
      assessmentLoadedRef.current = key;
      setAssessmentStages(data.stages);
      setAssessmentMeta({
        total: data.total_questions,
        target: data.total_target || 15,
      });
      for (const st of data.stages) {
        if (st?.assessment?.id) {
          void emitLearningEvent({
            eventType: "assessment_started",
            context: { path_id: pathId, assessment_id: st.assessment.id },
            payload: { stage: st.stage, unlocked: st.unlocked },
            source: "ContentPage",
          });
        }
      }
    } catch (e) {
      console.warn("[assessment] trigger unexpected", e);
    }
  }, [pathId, user?.id, currentStep, canUseAiExtras, accessLoading]);

  useEffect(() => {
    void loadTutorialAssessments();
  }, [loadTutorialAssessments]);

  // Handle Explore Further question clicks
  const handleQuestionClick = async (question: string, content?: string) => {
    if (!canUseAiExtras) {
      return;
    }
    console.log("Question clicked:", question);

    // Track hint/question request for behavior analysis
    stepHintsRef.current += 1;
    stepAttemptsRef.current += 1;
    trackHintRequest(
      currentStepData?.id || '',
      pathId || undefined,
      currentStepData?.id
    );

    // Track the question as a prompt (intent signal)
    logPrompt({
      promptText: question,
      contextUsed: content || currentStepData?.detailed_content || currentStepData?.content || "",
      category: 'explanation',
      pathId: pathId || undefined,
      stepId: currentStepData?.id,
      metadata: {
        source: 'explore_further',
        topic: topic || ''
      }
    });

    // Open modal with loading state
    setExploreFurtherModal({
      open: true,
      question,
      content: "",
      isLoading: true,
      error: null
    });

    try {
      const stepBody =
        content ||
        currentStepData?.detailed_content ||
        currentStepData?.content ||
        "";
      const insightCtx = buildInsightContext({
        topic: topic || "",
        stepTitle: currentStepData?.title || "",
        stepContent: currentStepData?.detailed_content || currentStepData?.content || "",
      });
      const { data, error } = await supabase.functions.invoke(EDGE_FUNCTIONS.generateAIInsight, {
        body: {
          selectedText: stepBody,
          topic: topic || "",
          question: question,
          ...insightCtx,
          ...getAiLanguagePayload(),
        },
      });

      if (error) throw error;

      // Update prompt log with response length (already logged above)
      const responseLength = data.insight?.length || 0;
      // Note: Response length is already tracked in the initial logPrompt call above
      // We could enhance this to update the log, but for now single log is sufficient

      setExploreFurtherModal(prev => ({
        ...prev,
        content: data.insight || "Sorry, I couldn't generate an insight for this question.",
        isLoading: false
      }));
    } catch (err) {
      console.error("Error generating AI insight:", err);
      setExploreFurtherModal(prev => ({
        ...prev,
        error: "Failed to generate insight. Please try again.",
        isLoading: false
      }));
    }
  };

  const handleRetryInsight = () => {
    if (exploreFurtherModal.question) {
      handleQuestionClick(exploreFurtherModal.question, exploreFurtherModal.content);
    }
  };

  // Set "text" (Read) mode by default when component mounts
  useEffect(() => {
    setMode("text");
  }, [setMode]);

  // Note: Redirect logic is handled in useContentNavigation hook to avoid duplicate redirects

  // Block the reader until every step body is ready (including /step/N deep links).
  const bodiesIncomplete =
    steps.length > 0 && generatedSteps < steps.length;
  if (isLoading || generatingContent || bodiesIncomplete) {
    return (
      <KnowledgeNuggetLoading
        topic={topic}
        goToProjects={goToProjects}
        generatingContent={generatingContent || bodiesIncomplete}
        generatedSteps={generatedSteps}
        totalSteps={steps.length}
        pathId={pathId}
      />
    );
  }
  
  if (!topic || !pathId) {
    return <ContentError goToProjects={goToProjects} />;
  }

  // Step route before outline rows exist (or still loading) — avoid "Missing step id".
  if (stepIndex && !currentStepData) {
    return (
      <KnowledgeNuggetLoading
        topic={topic}
        goToProjects={goToProjects}
        generatingContent
        generatedSteps={generatedSteps}
        totalSteps={steps.length}
        pathId={pathId}
      />
    );
  }
  
  // Wrap completion handler to track progress
  const handleComplete = async () => {
    if (currentStepData?.id && pathId && contentViewStartTime.current && user?.id) {
      const completionTime = Math.floor(
        (new Date().getTime() - contentViewStartTime.current.getTime()) / 1000
      );
      const activeSeconds = learningSession.getActiveSeconds?.() ?? completionTime;
      const eventId = stableCompletionEventId(user.id, currentStepData.id, 'task_completed');
      const stepMeta = currentStepData as {
        difficulty_level?: number;
        cognitive_level?: string;
        assessment_type?: string;
      };
      const systemDifficulty = stepMeta.difficulty_level ?? 3;
      const successRate = stepFailuresRef.current > 0
        ? Math.max(40, 100 - stepFailuresRef.current * 15)
        : 100;
      const remediationNeeded = stepHintsRef.current >= 2 || stepFailuresRef.current >= 2;

      trackContentComplete(
        currentStepData.id,
        'step',
        completionTime,
        pathId,
        currentStepData.id,
        { activeTimeOnContent: activeSeconds, eventId }
      );

      trackTaskSuccess(
        currentStepData.id,
        stepAttemptsRef.current,
        pathId,
        currentStepData.id,
        eventId
      );

      await logProgress({
        moduleId: pathId,
        stepId: currentStepData.id,
        completionTime: activeSeconds || completionTime,
        difficultyRating: systemDifficulty,
        systemDifficultyRating: systemDifficulty,
        successRate,
        remediationNeeded,
        attemptsCount: stepAttemptsRef.current,
        hintsRequested: stepHintsRef.current,
        examplesViewed: stepExamplesRef.current,
        eventId,
        metadata: {
          cognitive_level: stepMeta.cognitive_level,
          assessment_type: stepMeta.assessment_type || 'content_complete',
          wall_clock_seconds: completionTime,
          active_seconds: activeSeconds,
        },
      });

      await markComplete(pathId, activeSeconds || completionTime, currentStepData.id);
    }

    if (isLastStep) {
      await completePath();
      await markPathCompleted();
    } else {
      await handleMarkComplete();
    }
  };

  // Ensure content is a string
  const safeContent = typeof currentStepData?.content === 'string' ? currentStepData.content : currentStepData?.content ? JSON.stringify(currentStepData.content) : "No content available";
  
  return (
    <ContentPageLayout
      onGoToProjects={goToProjects}
      topRef={topRef}
      topic={topic}
      miniMapSidebar={
        steps.length > 0 ? (
          <div className="space-y-6">
            {/* Mini Map Navigation — column itself is sticky in layout */}
            <ContentMiniMap
              steps={steps.map(step => ({
                id: step.id,
                title: step.title,
                order_index: step.order_index || 0
              }))}
              currentStepIndex={currentStep}
              onNavigateToStep={navigateToStep}
            />

            {canUseAiExtras && pathId && (
              <TutorialAssessmentEntry
                pathId={pathId}
                currentStepIndex={currentStep}
                totalQuestions={
                  assessmentMeta.total ??
                  (assessmentStages.reduce((n, s) => n + (s.questions?.length || 0), 0) ||
                    undefined)
                }
                totalTarget={assessmentMeta.target || 15}
                doneStages={
                  assessmentStages.length
                    ? assessmentStages.filter((s) =>
                        ["evaluated", "skipped"].includes(s.status),
                      ).length
                    : undefined
                }
                totalStages={
                  assessmentStages.length ? assessmentStages.length : undefined
                }
              />
            )}

            {/* Deep Dive Related Topics — only on owned / forked personal paths */}
            <DeepDiveSection
              topic={topic}
              content={currentStepData?.detailed_content || safeContent}
              title={currentStepData?.title}
              enabled={canUseAiExtras}
            />
          </div>
        ) : undefined
      }
    >
      <ContentHeader
        onHome={goToProjects}
        generatingContent={generatingContent}
        generatedSteps={generatedSteps}
        totalSteps={steps.length}
        projectTitle={topic}
      />

      <div className="relative w-full my-0 py-[24px] sm:py-[32px] px-2 lg:px-6">
        {/* Background decorations */}
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute top-0 left-0 w-64 h-64 bg-gradient-to-br from-[#1E4B8C]/5 to-[#4FA3D9]/5 rounded-full blur-3xl" />
          <div className="absolute bottom-0 right-0 w-96 h-96 bg-gradient-to-br from-[#F26A1B]/5 to-[#1E4B8C]/5 rounded-full blur-3xl" />
        </div>

        {/* Content Generation Banner - Show when generating */}
        {generatingContent && generatedSteps < steps.length && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="relative mb-6 mx-auto max-w-[1400px]"
          >
            <div className="bg-gradient-to-r from-brand-purple/10 via-brand-pink/10 to-brand-gold/10 border-2 border-brand-purple/30 rounded-xl p-4 shadow-lg">
              <div className="flex items-center gap-3">
                <div className="w-5 h-5 rounded-full border-2 border-brand-pink border-t-transparent animate-spin flex-shrink-0" />
                <div className="flex-1">
                  <p className="text-sm sm:text-base font-medium text-gray-900">
                    {L.generatingPathContent}
                  </p>
                  <p className="text-xs sm:text-sm font-light text-gray-600 mt-1">
                    {interpolate(L.progressOfSteps, { done: generatedSteps, total: steps.length })}
                  </p>
                </div>
                <div className="flex-shrink-0">
                  <div className="w-24 sm:w-32 h-2 bg-gray-200 rounded-full overflow-hidden">
                    <motion.div
                      initial={{ width: "0%" }}
                      animate={{ width: `${(generatedSteps / steps.length) * 100}%` }}
                      transition={{ duration: 0.5 }}
                      className="h-full bg-gradient-to-r from-brand-purple via-brand-pink to-brand-gold rounded-full"
                    />
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        <motion.div
          initial={{opacity: 0, y: 20}}
          animate={{opacity: 1, y: 0}}
          transition={{duration: 0.5, ease: "easeOut"}}
          className="relative w-full"
        >
          {/* Main content — no extra white shell; article paper owns the surface */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.3, duration: 0.5 }}
            className="mb-6 sm:mb-8 max-w-[1400px] mx-auto"
          >
            {isCommunityPreview && (
              <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                社区预览：仅可浏览已有内容。复制到项目后才会生成测评题目、探索问题与 AI 推荐。
              </div>
            )}

            <div className="mb-4 sm:mb-6 flex flex-wrap items-start justify-between gap-3 px-1">
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-gradient">
                {currentStepData?.title || "Loading..."}
              </h1>
              {canUseAiExtras && pathId && currentStepData?.detailed_content && (
                <ShareArticleButton pathId={pathId} />
              )}
            </div>

            <ContentDisplay
              content={safeContent}
              index={currentStep}
              detailedContent={currentStepData?.detailed_content}
              pathId={pathId}
              topic={topic}
              title={currentStepData?.title || ""}
              stepId={currentStepData?.id}
              onQuestionClick={handleQuestionClick}
              enableAiExtras={canUseAiExtras}
            />
          </motion.div>

          {/* Navigation */}
          <div className="max-w-[1400px] mx-auto">
            <ContentNavigation currentStep={currentStep} totalSteps={steps.length} onPrevious={handleBack} onComplete={handleComplete} isLastStep={isLastStep} isSubmitting={isSubmitting} projectCompleted={projectCompleted} />
          </div>
        </motion.div>
      </div>

      {/* Explore Further Modal */}
      <AIContentModal
        open={exploreFurtherModal.open}
        onOpenChange={(open) => setExploreFurtherModal(prev => ({ ...prev, open }))}
        title="Explore Further"
        subtitle={exploreFurtherModal.question}
        content={exploreFurtherModal.content}
        isLoading={exploreFurtherModal.isLoading}
        error={exploreFurtherModal.error}
        onRetry={handleRetryInsight}
        topic={topic || ""}
        widthVariant="halfRight"
        contentType="explore-further"
      />
    </ContentPageLayout>
  );
};

export default ContentPage;
