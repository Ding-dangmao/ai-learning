
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { generateLearningPlan } from "@/utils/learning";
import {
  cancelTutorialPlan,
  reviseLearningPlanOutline,
} from "@/utils/learning/reviseLearningPlan";
import { deleteLearningPath } from "@/utils/projectUtils";
import { supabase } from "@/integrations/supabase/client";
import { Step } from "@/components/learning/LearningStep";
import { startBackgroundContentGeneration } from "@/utils/learning/backgroundContentGeneration";
import { useAuth } from "@/hooks/auth";
import { useToast } from "@/hooks/ui";
import { useI18n, interpolate } from "@/i18n";
import {
  DAILY_ARTICLE_LIMIT,
  DailyArticleLimitError,
  isDailyArticleLimitError,
} from "@/utils/learning/dailyArticleQuota";

export const usePlanPage = () => {
  const navigate = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { toast } = useToast();
  const { t } = useI18n();
  const [topic, setTopic] = useState<string>("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<boolean>(false);
  const [activeStep, setActiveStep] = useState<number | null>(null);
  const [pathId, setPathId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [isRevising, setIsRevising] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [revisionPrompt, setRevisionPrompt] = useState("");
  const [generateError, setGenerateError] = useState<string | null>(null);

  useEffect(() => {
    const storedTopic = sessionStorage.getItem("learn-topic");

    if (!storedTopic) {
      navigate("/");
      return;
    }

    setTopic(storedTopic);

    // Wait for TOPC session bootstrap before deciding auth / fetching plan.
    if (authLoading) return;

    const fetchPlan = async () => {
      try {
        if (!user) {
          setAuthError(true);
          setLoading(false);
          return;
        }

        setLoading(true);
        setAuthError(false);

        const plan = await generateLearningPlan(storedTopic);
        setSteps(plan);

        if (plan.length > 0) {
          const { data, error } = await supabase
            .from("learning_steps")
            .select("path_id")
            .eq("id", plan[0].id)
            .single();

          if (!error && data) {
            setPathId(data.path_id);
            sessionStorage.setItem("learning-path-id", data.path_id);
          }
        }
      } catch (error) {
        if (error instanceof Error && error.message === "User is not authenticated") {
          setAuthError(true);
        } else if (isDailyArticleLimitError(error)) {
          const limit =
            error instanceof DailyArticleLimitError
              ? error.limit
              : DAILY_ARTICLE_LIMIT;
          toast({
            title: interpolate(t.contentUi.dailyArticleLimit, {
              limit: String(limit),
            }),
            variant: "destructive",
          });
        } else {
          console.error("Error generating plan:", error);
          // Never leave the user on a silent blank/spinner: surface what happened
          // and tell them the tutorial slot was not consumed twice.
          const detail =
            error instanceof Error && error.message
              ? error.message
              : String(error ?? "");
          toast({
            title: t.contentUi.outlineFailedTitle,
            description: t.contentUi.outlineFailedDesc,
            variant: "destructive",
          });
          setGenerateError(detail);
        }
      } finally {
        setLoading(false);
      }
    };

    if (user) {
      void fetchPlan();
    } else {
      setAuthError(true);
      setLoading(false);
    }
  }, [navigate, user, authLoading]);

  const handleApprove = async () => {
    if (!pathId || !topic) {
      console.error("No learning path found. Please try again.");
      return;
    }

    if (steps.length === 0) {
      console.error("No steps found in the plan. Please try again.");
      return;
    }

    try {
      const { error } = await supabase
        .from("learning_paths")
        .update({ is_approved: true })
        .eq("id", pathId);

      if (error) {
        console.error("Error approving plan:", error);
        return;
      }

      sessionStorage.setItem("learning-path-id", pathId);

      console.log(`Starting parallel content generation for ${steps.length} steps`);

      startBackgroundContentGeneration(steps, topic, pathId).catch((err) => {
        console.error("Background generation error:", err);
      });

      navigate(`/content/${pathId}`);
    } catch (error) {
      console.error("Error in handleApprove:", error);
    }
  };

  const handleReset = () => {
    // Leaving outline without approve should refund like cancel.
    if (pathId && !isCancelling) {
      void handleCancelGeneration();
      return;
    }
    navigate("/");
    sessionStorage.removeItem("learn-topic");
    sessionStorage.removeItem("learning-path-id");
  };

  const handleLogin = () => {
    navigate("/sign-in");
  };

  const handleDeletePlan = async () => {
    if (!pathId) {
      console.error("No project ID found");
      return;
    }

    setIsDeleting(true);
    try {
      const success = await deleteLearningPath(pathId);
      if (success) {
        navigate("/projects");
      }
    } catch (error) {
      console.error("Error deleting plan:", error);
    } finally {
      setIsDeleting(false);
    }
  };

  /** Cancel outline before approve — refunds today's tutorial slot. */
  const handleCancelGeneration = async () => {
    if (!pathId) {
      handleReset();
      return;
    }
    setIsCancelling(true);
    try {
      const result = await cancelTutorialPlan(pathId);
      toast({
        title: result.refunded ? "已取消并退回额度" : "已取消大纲",
        description: result.refunded
          ? "本次大纲未计入今日教程次数。"
          : "项目已删除。",
      });
      sessionStorage.removeItem("learn-topic");
      sessionStorage.removeItem("learning-path-id");
      navigate("/");
    } catch (error) {
      console.error("Cancel plan failed:", error);
      toast({
        title: "取消失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      });
    } finally {
      setIsCancelling(false);
    }
  };

  /** Rewrite outline from free-form Chinese/English request — same path, no extra quota. */
  const handleReviseOutline = async (promptOverride?: string) => {
    if (!pathId || !topic) return;
    const prompt = (promptOverride ?? revisionPrompt).trim();
    if (prompt.length < 4) {
      toast({
        title: "请描述你想怎么改大纲",
        description: "例如：偏实践、合并前三步、更偏理论少写代码…",
        variant: "destructive",
      });
      return;
    }

    setIsRevising(true);
    try {
      const next = await reviseLearningPlanOutline({
        pathId,
        topic,
        revisionPrompt: prompt,
      });
      setSteps(next);
      setActiveStep(null);
      setRevisionPrompt("");
      toast({
        title: "大纲已按你的描述重构",
        description: "不额外占用今日教程次数。确认后即可开始学习。",
      });
    } catch (error) {
      console.error("Revise outline failed:", error);
      toast({
        title: "重构失败",
        description: error instanceof Error ? error.message : "请稍后重试",
        variant: "destructive",
      });
    } finally {
      setIsRevising(false);
    }
  };

  return {
    topic,
    steps,
    loading: loading || authLoading,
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
  };
};
