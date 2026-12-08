import PlanHeader from "@/components/plan/PlanHeader";
import PlanLoading from "@/components/plan/PlanLoading";
import PlanAuthError from "@/components/plan/PlanAuthError";
import PlanStepsList from "@/components/plan/PlanStepsList";
import PlanActionButtons from "@/components/plan/PlanActionButtons";
import PlanConfirmSummary from "@/components/plan/PlanConfirmSummary";
import StepDetailModal from "@/components/plan/StepDetailModal";
import { usePlanPage } from "@/hooks/projects";
import { useEffect, useRef, useState } from "react";
import PlanImmersiveLayout from "@/components/plan/layout/PlanImmersiveLayout";
import { Step } from "@/components/learning/LearningStep";

const PlanPage = () => {
  const {
    topic,
    steps,
    loading,
    authError,
    activeStep,
    pathId,
    isDeleting,
    isRevising,
    isCancelling,
    revisionPrompt,
    generateError,
    setRevisionPrompt,
    setActiveStep,
    handleApprove,
    handleReset,
    handleLogin,
    handleDeletePlan,
    handleCancelGeneration,
    handleReviseOutline,
  } = usePlanPage();

  const [selectedStepDetail, setSelectedStepDetail] = useState<{ step: Step; index: number } | null>(null);

  // Debug logging to help trace pathId issues
  useEffect(() => {
    if (pathId) {
      console.log("Plan page has pathId:", pathId);
      // Store pathId in session storage to ensure it's available
      sessionStorage.setItem("learning-path-id", pathId);
    } else {
      console.log("Plan page does not have pathId yet");
    }
  }, [pathId]);

  // Ensure pathId persists on page reloads or navigation
  useEffect(() => {
    const storedPathId = sessionStorage.getItem("learning-path-id");
    if (storedPathId && !pathId) {
      console.log("Restoring pathId from session storage:", storedPathId);
    }
  }, [pathId]);

  const topRef = useRef<HTMLDivElement | null>(null);

  return (
    <PlanImmersiveLayout topRef={topRef}>
      <div className="relative w-full h-screen flex flex-col overflow-hidden">
        {/* Header - Compact */}
        <PlanHeader
          topic={topic}
          pathId={pathId}
          loading={loading}
          authError={authError}
          isDeleting={isDeleting}
          handleReset={handleReset}
          handleDeletePlan={handleDeletePlan}
        />

        {/* Main content area - Flexible, fills space */}
        <div className="flex-1 flex items-center justify-center overflow-hidden min-h-0">
          {loading ? (
            <PlanLoading />
          ) : authError ? (
            <PlanAuthError handleLogin={handleLogin} />
          ) : (
            <div className="w-full h-full flex flex-col min-h-0 md:px-2 lg:px-4 xl:px-6">
              {/* Steps only — scroll inside this pane so footer never covers titles */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-2">
                {steps.length === 0 ? (
                  <div className="text-center px-6 py-10 max-w-md mx-auto">
                    <p className="text-lg font-medium text-[#0b0c18] mb-2">
                      {generateError ? "大纲生成失败" : "学习计划尚未生成"}
                    </p>
                    <p className="text-sm text-[#0b0c18]/60 mb-4 break-words">
                      {generateError
                        ? `原因：${generateError.slice(0, 160)}。教程额度按路径只扣一次，直接返回重试即可。`
                        : "未拿到步骤内容。请稍后重试，或换一个主题重新创建。"}
                    </p>
                    <button
                      type="button"
                      onClick={handleReset}
                      className="text-sm font-medium text-[#1E4B8C] underline underline-offset-2"
                    >
                      返回重试
                    </button>
                  </div>
                ) : (
                  <PlanStepsList
                    steps={steps}
                    activeStep={activeStep}
                    setActiveStep={(index) => {
                      setActiveStep(index);
                      if (steps[index]) {
                        setSelectedStepDetail({ step: steps[index], index });
                      }
                    }}
                  />
                )}
              </div>

              <div className="flex-shrink-0 border-t border-slate-200/80 bg-white/95 backdrop-blur-sm z-10">
                {steps.length > 0 && pathId ? (
                  <div className="pt-2.5">
                    <PlanConfirmSummary
                      stepCount={steps.length}
                      busy={loading || isRevising || isCancelling}
                      onApplyPreset={(prompt) => handleReviseOutline(prompt)}
                    />
                  </div>
                ) : null}
                <PlanActionButtons
                  handleReset={handleReset}
                  handleApprove={handleApprove}
                  revisionPrompt={revisionPrompt}
                  setRevisionPrompt={setRevisionPrompt}
                  handleReviseOutline={handleReviseOutline}
                  handleCancelGeneration={handleCancelGeneration}
                  isRevising={isRevising}
                  isCancelling={isCancelling}
                  disabled={loading || !pathId || steps.length === 0}
                />
              </div>
            </div>
          )}
        </div>

        {/* Step Detail Modal */}
        <StepDetailModal
          step={selectedStepDetail?.step || null}
          index={selectedStepDetail?.index ?? null}
          isOpen={selectedStepDetail !== null}
          onClose={() => setSelectedStepDetail(null)}
        />
      </div>
    </PlanImmersiveLayout>
  );
};

export default PlanPage;
