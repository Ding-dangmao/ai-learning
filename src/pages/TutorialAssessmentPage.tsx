import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, ClipboardList } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/auth";
import { usePathLearningAccess } from "@/hooks/content/usePathLearningAccess";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { emitLearningEvent } from "@/utils/learning/emitLearningEvent";
import TutorialAssessmentPanel, {
  type AssessmentStageBlock,
} from "@/components/content/assessment/TutorialAssessmentPanel";
import ContentHeader from "@/components/content/ContentHeader";
import { Button } from "@/components/ui/button";

export default function TutorialAssessmentPage() {
  const { pathId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const topRef = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const { canUseAiExtras, isCommunityPreview, loading: accessLoading } =
    usePathLearningAccess(pathId);

  const stepFromQuery = Number(searchParams.get("step"));
  const currentStepIndex =
    Number.isFinite(stepFromQuery) && stepFromQuery >= 0 ? stepFromQuery : 0;

  const [topic, setTopic] = useState<string | null>(null);
  const [stages, setStages] = useState<AssessmentStageBlock[]>([]);
  const [meta, setMeta] = useState<{ total?: number; target?: number }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!pathId) return;
      const { data } = await supabase
        .from("learning_paths")
        .select("topic, title")
        .eq("id", pathId)
        .maybeSingle();
      if (cancelled) return;
      setTopic((data as any)?.topic || (data as any)?.title || null);
    })();
    return () => {
      cancelled = true;
    };
  }, [pathId]);

  const load = useCallback(async () => {
    if (!pathId || !user?.id) return;
    if (accessLoading) return;
    if (!canUseAiExtras) {
      setStages([]);
      setMeta({});
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(
        "trigger-tutorial-assessment",
        {
          headers: topcFunctionHeaders(),
          body: {
            path_id: pathId,
            current_step_index: currentStepIndex,
            ensure_all: true,
          },
        },
      );
      if (invokeError) {
        setError(invokeError.message || "加载测评失败");
        return;
      }
      if (!data?.ok || !Array.isArray(data?.stages)) {
        setError(data?.error || "暂无测评数据");
        return;
      }
      setStages(data.stages);
      setMeta({
        total: data.total_questions,
        target: data.total_target || 15,
      });
      for (const st of data.stages) {
        if (st?.assessment?.id) {
          void emitLearningEvent({
            eventType: "assessment_started",
            context: { path_id: pathId, assessment_id: st.assessment.id },
            payload: { stage: st.stage, unlocked: st.unlocked },
            source: "TutorialAssessmentPage",
          });
        }
      }
    } catch (e: any) {
      setError(e?.message || "加载测评失败");
    } finally {
      setLoading(false);
    }
  }, [pathId, user?.id, accessLoading, canUseAiExtras, currentStepIndex]);

  useEffect(() => {
    void load();
  }, [load]);

  const backToContent = `/content/${pathId}${
    currentStepIndex > 0 ? `/step/${currentStepIndex}` : ""
  }`;

  return (
    <div className="article-reading-page w-full relative min-h-screen">
      <div ref={topRef} />

      <div className="pointer-events-none fixed inset-0 -z-0 overflow-hidden">
        <div className="absolute top-1/4 left-0 w-96 h-96 bg-gradient-to-br from-brand-primary/3 to-brand-accent/3 rounded-full blur-3xl" />
        <div className="absolute top-1/2 right-0 w-96 h-96 bg-gradient-to-br from-brand-highlight/3 to-brand-primary/3 rounded-full blur-3xl" />
        <div className="absolute bottom-1/4 left-1/3 w-96 h-96 bg-gradient-to-br from-brand-accent/3 to-brand-highlight/3 rounded-full blur-3xl" />
      </div>

      <div className="relative z-20">
        <ContentHeader
          onHome={() => navigate("/projects")}
          generatingContent={false}
          generatedSteps={0}
          totalSteps={0}
          projectTitle={topic}
        />
      </div>

      <div className="relative z-10 bg-transparent text-foreground">
        <div className="mx-auto max-w-[1400px] px-3 sm:px-4 lg:px-6 py-6 sm:py-8">
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5 rounded-full"
              onClick={() => navigate(backToContent)}
            >
              <ArrowLeft className="h-4 w-4" />
              返回教程
            </Button>
            <div className="min-w-0 flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-brand-primary shrink-0" />
              <h1 className="truncate text-xl sm:text-2xl font-bold text-slate-950">
                教程理解测评
              </h1>
            </div>
          </div>

          {isCommunityPreview && (
            <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              社区预览无法作答测评。请先复制到个人项目。
            </div>
          )}

          {!accessLoading && !canUseAiExtras && !isCommunityPreview && (
            <div className="rounded-xl border border-slate-200 bg-white/80 px-4 py-6 text-sm text-slate-600 shadow-sm">
              仅路径所有者可进行理解测评。
              <div className="mt-3">
                <Link to={backToContent} className="text-brand-primary hover:underline">
                  返回教程
                </Link>
              </div>
            </div>
          )}

          {loading && (
            <div className="rounded-xl border border-gray-100 bg-white/80 px-4 py-10 text-center text-sm text-slate-500 shadow-sm">
              正在加载测评题目…
            </div>
          )}

          {!loading && error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-4 text-sm text-rose-800">
              {error}
              <div className="mt-3">
                <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
                  重试
                </Button>
              </div>
            </div>
          )}

          {!loading && !error && canUseAiExtras && stages.length > 0 && (
            <TutorialAssessmentPanel
              pathId={pathId!}
              stages={stages}
              totalQuestions={meta.total}
              totalTarget={meta.target || 15}
              defaultExpanded={true}
              variant="page"
              onStagesChange={setStages}
            />
          )}

          {!loading && !error && canUseAiExtras && stages.length === 0 && (
            <div className="rounded-xl border border-gray-100 bg-white/80 px-4 py-8 text-center text-sm text-slate-600 shadow-sm">
              暂无测评。请先学习若干章节后再来。
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
