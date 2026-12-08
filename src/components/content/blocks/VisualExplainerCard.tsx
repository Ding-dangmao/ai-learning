import { useMemo, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isVisualExplainerEnabled } from "@/utils/features/borrowFlags";
import { supabase } from "@/integrations/supabase/client";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { getAiLanguagePayload } from "@/i18n/aiLanguage";
import { VisualMechanismPlayer } from "@/components/content/blocks/VisualMechanismPlayer";
import type { VisualScript } from "@/utils/learning/visualScene";
import { upsertVisualExplainerBlock } from "@/utils/learning/visualExplainerPersist";

export type VisualProposal = {
  id: string;
  title: string;
  format: "walkthrough" | "explorer";
  summary: string;
  sources: { title: string; url?: string }[];
};

export type VisualExplainerPayload = {
  format?: "walkthrough" | "explorer";
  proposal_id?: string;
  title?: string;
  sources?: { title: string; url?: string }[];
  /** Legacy free-form HTML (unreliable) */
  html?: string;
  /** Preferred structured script */
  script?: VisualScript;
  proposals?: VisualProposal[];
  status?: "proposals" | "ready";
};

function parsePayload(raw: string): VisualExplainerPayload | null {
  try {
    return JSON.parse(raw) as VisualExplainerPayload;
  } catch {
    return null;
  }
}

type Props = {
  raw: string;
  topic?: string;
  stepTitle?: string;
  stepId?: string;
  pathId?: string;
  /** Current step markdown — used to persist the script block */
  baseContent?: string;
  onContentUpdated?: (newContent: string) => void;
};

export function VisualExplainerCard({
  raw,
  topic,
  stepTitle,
  stepId,
  pathId,
  baseContent,
  onContentUpdated,
}: Props) {
  const data = useMemo(() => parsePayload(raw), [raw]);
  const [buildingId, setBuildingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [localScript, setLocalScript] = useState<VisualScript | null>(null);
  const [forceProposals, setForceProposals] = useState(false);
  const [proposals, setProposals] = useState<VisualProposal[] | null>(null);
  const [proposing, setProposing] = useState(false);

  if (!isVisualExplainerEnabled()) {
    return null;
  }

  if (!data && !forceProposals) {
    return (
      <div className="my-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
        交互讲解数据无效，已跳过。
      </div>
    );
  }

  const script = localScript || data?.script || null;
  const shownProposals = proposals || data?.proposals || [];

  const persistScript = async (next: VisualScript) => {
    if (!stepId || !onContentUpdated) {
      setLocalScript(next);
      return;
    }
    const nextContent = upsertVisualExplainerBlock(baseContent || "", next);
    const { error: upErr } = await supabase
      .from("learning_steps")
      .update({ detailed_content: nextContent })
      .eq("id", stepId);
    if (upErr) throw upErr;
    setLocalScript(next);
    onContentUpdated(nextContent);
  };

  const build = async (proposal: VisualProposal) => {
    if (!stepId || !topic) {
      setError("缺少步骤上下文，无法生成");
      return;
    }
    setBuildingId(proposal.id);
    setError(null);
    try {
      const { data: res, error: fnErr } = await supabase.functions.invoke(
        "generate-learning-content",
        {
          headers: topcFunctionHeaders(),
          body: {
            visualExplainer: "build",
            pathId,
            stepId,
            topic,
            title: stepTitle || topic,
            proposal,
            ...getAiLanguagePayload(),
          },
        },
      );
      if (fnErr) throw fnErr;
      if (res?.error) throw new Error(String(res.error));
      const next = res?.script as VisualScript | undefined;
      if (!next?.steps?.length && !next?.explorer) {
        throw new Error("未返回可用的讲解/试玩脚本，请换方案重试");
      }
      await persistScript(next);
      setForceProposals(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "生成失败");
    } finally {
      setBuildingId(null);
    }
  };

  const proposeAgain = async () => {
    if (!stepId || !topic) {
      setError("缺少步骤上下文");
      return;
    }
    setProposing(true);
    setError(null);
    setForceProposals(true);
    setLocalScript(null);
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
            ...getAiLanguagePayload(),
          },
        },
      );
      if (fnErr) throw fnErr;
      if (res?.error) throw new Error(String(res.error));
      const list = (res?.proposals || []) as VisualProposal[];
      if (!Array.isArray(list) || list.length < 2) {
        throw new Error("未得到足够方案（需要 2～3 个）");
      }
      setProposals(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "提案失败");
    } finally {
      setProposing(false);
    }
  };

  if ((script?.steps?.length || script?.explorer) && !forceProposals) {
    return (
      <VisualMechanismPlayer
        script={script!}
        onRegenerate={() => void proposeAgain()}
      />
    );
  }

  // Legacy broken HTML shells — do not iframe empty animations
  if (data?.html && !forceProposals) {
    return (
      <div className="my-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-950 space-y-2">
        <p className="font-medium">旧版 HTML 讲解已停用（动画经常空白、无法播放）</p>
        <p className="text-xs text-amber-800">
          请重新生成：分步讲解动画 + 可调参试玩（边/堆叠/指标随滑条变化）。
        </p>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={proposing}
          onClick={() => void proposeAgain()}
        >
          {proposing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
              提案中…
            </>
          ) : (
            "重新生成分步演示"
          )}
        </Button>
        {error ? <p className="text-xs text-rose-600">{error}</p> : null}
      </div>
    );
  }

  if (shownProposals.length === 0) {
    return null;
  }

  return (
    <div className="my-6 rounded-xl border border-violet-200 bg-violet-50/50 p-4">
      <div className="flex items-center gap-2 mb-1">
        <Sparkles className="w-4 h-4 text-violet-700" />
        <h4 className="text-sm font-semibold text-violet-950">
          机制讲解方案（确认后生成可播放分步演示）
        </h4>
      </div>
      <p className="text-xs text-violet-800/80 mb-3">
        选用后生成「分步讲解 + 试玩调参」：讲解可连播，试玩可拧参数看关系图变化。
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {shownProposals.map((p) => (
          <div
            key={p.id}
            className="rounded-lg border border-violet-100 bg-white p-3 flex flex-col"
          >
            <div className="text-sm font-medium text-slate-900 mb-1">{p.title}</div>
            <div className="text-[11px] text-violet-600 mb-1">分步演示</div>
            <p className="text-xs text-slate-600 flex-1 leading-relaxed mb-2">
              {p.summary}
            </p>
            {p.sources?.length ? (
              <p className="text-[10px] text-slate-500 mb-2 line-clamp-2">
                来源：{p.sources.map((s) => s.title).join("；")}
              </p>
            ) : (
              <p className="text-[10px] text-amber-700 mb-2">未列出可核对来源</p>
            )}
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={Boolean(buildingId)}
              onClick={() => void build(p)}
            >
              {buildingId === p.id ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                  生成中…
                </>
              ) : (
                "选用并生成"
              )}
            </Button>
          </div>
        ))}
      </div>
      {error ? <p className="mt-2 text-xs text-rose-600">{error}</p> : null}
    </div>
  );
}

export default VisualExplainerCard;
