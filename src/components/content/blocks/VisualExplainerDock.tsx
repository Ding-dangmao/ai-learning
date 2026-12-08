import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isVisualExplainerEnabled } from "@/utils/features/borrowFlags";
import {
  assessVisualExplainerEligibility,
} from "@/utils/learning/visualExplainerGate";
import {
  VisualExplainerCard,
  type VisualExplainerPayload,
  type VisualProposal,
} from "@/components/content/blocks/VisualExplainerCard";
import { supabase } from "@/integrations/supabase/client";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";

type Props = {
  topic?: string | null;
  stepTitle?: string | null;
  stepDescription?: string | null;
  stepId?: string | null;
  pathId?: string | null;
  learningApproach?: string | null;
  /** How many visual blocks already exist on this path. */
  pathVisualCount?: number;
  /** True if step markdown already embeds a visual block. */
  alreadyEmbedded?: boolean;
  baseContent?: string;
  onContentUpdated?: (newContent: string) => void;
};

/**
 * Optional entry for mechanism steps: propose → user picks → build.
 * Hidden unless flag ON and eligibility gate passes.
 */
export function VisualExplainerDock({
  topic,
  stepTitle,
  stepDescription,
  stepId,
  pathId,
  learningApproach,
  pathVisualCount = 0,
  alreadyEmbedded = false,
  baseContent,
  onContentUpdated,
}: Props) {
  const [payload, setPayload] = useState<VisualExplainerPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const gate = assessVisualExplainerEligibility({
    title: stepTitle,
    description: stepDescription,
    learningApproach,
    pathVisualCount,
  });

  useEffect(() => {
    setPayload(null);
    setError(null);
  }, [stepId]);

  if (!isVisualExplainerEnabled() || alreadyEmbedded || !gate.eligible) {
    return null;
  }

  const propose = async () => {
    if (!stepId || !topic) return;
    setLoading(true);
    setError(null);
    try {
      const { data: res, error: fnErr } = await supabase.functions.invoke(
        "generate-learning-content",
        {
          headers: topcFunctionHeaders(),
          body: {
            visualExplainer: "propose",
            pathId,
            stepId,
            topic,
            title: stepTitle || topic,
            description: stepDescription || "",
            ...getAiLanguagePayload(),
          },
        },
      );
      if (fnErr) throw fnErr;
      if (res?.error) throw new Error(String(res.error));
      const proposals = (res?.proposals || []) as VisualProposal[];
      if (!Array.isArray(proposals) || proposals.length < 2) {
        throw new Error("未得到足够方案（需要 2～3 个）");
      }
      setPayload({ status: "proposals", proposals });
    } catch (e) {
      setError(e instanceof Error ? e.message : "提案失败");
    } finally {
      setLoading(false);
    }
  };

  if (payload) {
    return (
      <VisualExplainerCard
        raw={JSON.stringify(payload)}
        topic={topic || undefined}
        stepTitle={stepTitle || undefined}
        stepId={stepId || undefined}
        pathId={pathId || undefined}
        baseContent={baseContent}
        onContentUpdated={onContentUpdated}
      />
    );
  }

  return (
    <div className="my-6 rounded-xl border border-dashed border-violet-300 bg-violet-50/40 px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5 text-sm font-semibold text-violet-950">
          <Sparkles className="w-4 h-4" />
          可选：机制讲解（分步演示）
        </div>
        <p className="text-xs text-violet-800/80 mt-0.5">
          {gate.reason}。先选讲法方案，再生成 SVG 场景分步动画（零件出现、令牌飞过、可 scrub）。
        </p>
        {error ? <p className="text-xs text-rose-600 mt-1">{error}</p> : null}
      </div>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={loading || !stepId}
        onClick={() => void propose()}
        className="shrink-0"
      >
        {loading ? (
          <>
            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
            提案中…
          </>
        ) : (
          "查看讲法方案"
        )}
      </Button>
    </div>
  );
}

export default VisualExplainerDock;
