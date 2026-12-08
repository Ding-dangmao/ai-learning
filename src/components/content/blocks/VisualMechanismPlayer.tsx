import { useMemo, useState } from "react";
import { VisualWalkthroughPlayer } from "@/components/content/blocks/VisualWalkthroughPlayer";
import { VisualExplorerPanel } from "@/components/content/blocks/VisualExplorerPanel";
import type { VisualScript } from "@/utils/learning/visualScene";
import {
  hasUsableExplorer,
  sanitizeExplorer,
} from "@/utils/learning/visualExplorerModel";
import { hasSceneOps } from "@/utils/learning/visualScene";

type Props = {
  script: VisualScript;
  onRegenerate?: () => void;
};

/**
 * Shell: 分步讲解 | 试玩调参
 * Falls back to walkthrough-only when explorer is missing/thin.
 */
export function VisualMechanismPlayer({ script, onRegenerate }: Props) {
  const explorer = useMemo(
    () => sanitizeExplorer(script.explorer) || null,
    [script.explorer],
  );
  const canExplore = hasUsableExplorer(explorer);
  const canWalk =
    hasSceneOps(script) ||
    (Array.isArray(script.steps) && script.steps.some((s) => s?.caption));

  const [tab, setTab] = useState<"walk" | "play">(
    canWalk ? "walk" : "play",
  );

  if (!canWalk && !canExplore) {
    return (
      <div className="my-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-3 text-sm text-amber-900 space-y-2">
        <p>机制讲解脚本为空，请换一个方案重新生成。</p>
        {onRegenerate ? (
          <button
            type="button"
            className="text-xs text-violet-700 underline"
            onClick={onRegenerate}
          >
            重新选择方案
          </button>
        ) : null}
      </div>
    );
  }

  if (!canExplore) {
    return (
      <VisualWalkthroughPlayer script={script} onRegenerate={onRegenerate} />
    );
  }

  return (
    <div className="my-5 space-y-0">
      <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-200/60 w-fit mb-3">
        {canWalk ? (
          <button
            type="button"
            onClick={() => setTab("walk")}
            className={[
              "text-[13px] px-3 py-1.5 rounded-lg transition-colors",
              tab === "walk"
                ? "bg-white text-neutral-900 shadow-sm font-medium"
                : "text-neutral-500 hover:text-neutral-800",
            ].join(" ")}
          >
            分步讲解
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setTab("play")}
          className={[
            "text-[13px] px-3 py-1.5 rounded-lg transition-colors",
            tab === "play"
              ? "bg-white text-neutral-900 shadow-sm font-medium"
              : "text-neutral-500 hover:text-neutral-800",
          ].join(" ")}
        >
          试玩调参
        </button>
      </div>

      {tab === "walk" && canWalk ? (
        <VisualWalkthroughPlayer script={script} onRegenerate={onRegenerate} />
      ) : (
        <div className="rounded-2xl border border-neutral-200/90 bg-[#F7F7F7] overflow-hidden shadow-[0_8px_24px_-12px_rgba(0,0,0,0.12)]">
          <div className="px-5 pt-5 pb-2">
            <h3 className="text-[22px] font-semibold tracking-tight text-neutral-950 leading-snug">
              {script.title || explorer?.title || "机制试玩"}
            </h3>
            <p className="text-[13px] text-neutral-500 mt-1">
              拖动参数，关系图上的边标签、堆叠数量与指标会跟着变。
            </p>
          </div>
          <div className="px-4 pb-5">
            <VisualExplorerPanel explorer={explorer!} />
          </div>
          {onRegenerate ? (
            <div className="px-5 pb-4">
              <button
                type="button"
                className="text-[12px] text-neutral-500 hover:text-violet-700 hover:underline"
                onClick={onRegenerate}
              >
                换个讲法重新生成
              </button>
            </div>
          ) : null}
          {script.sources?.length ? (
            <div className="px-5 pb-5 text-[12px] text-neutral-500 border-t border-neutral-200/80 pt-3 mx-5">
              <span className="font-medium text-neutral-700">Sources </span>
              {script.sources.map((s, i) => (
                <span key={`${s.title}-${i}`}>
                  {i > 0 ? " · " : ""}
                  {s.url ? (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2 decoration-neutral-300 hover:text-neutral-800"
                    >
                      {s.title}
                    </a>
                  ) : (
                    s.title
                  )}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default VisualMechanismPlayer;
