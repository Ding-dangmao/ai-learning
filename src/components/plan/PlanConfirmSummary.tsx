import { useMemo, useState } from "react";
import { Clock3, Layers3, Sparkles, Wallet } from "lucide-react";
import {
  OUTLINE_DEPTH_PRESETS,
  estimateOutlineConfirm,
  formatEstimateMinutes,
  type OutlineDepthPresetId,
} from "@/utils/learning/outlineConfirmEstimate";

interface PlanConfirmSummaryProps {
  stepCount: number;
  busy?: boolean;
  onApplyPreset: (revisionPrompt: string) => void | Promise<void>;
}

/**
 * Shown above approve actions: depth方案 + wait/study/quota estimate
 * before step bodies are generated (confirm-outline pattern).
 */
const PlanConfirmSummary = ({
  stepCount,
  busy = false,
  onApplyPreset,
}: PlanConfirmSummaryProps) => {
  const [preset, setPreset] = useState<OutlineDepthPresetId>("standard");
  const estimate = useMemo(() => estimateOutlineConfirm(stepCount), [stepCount]);

  const selectPreset = async (id: OutlineDepthPresetId) => {
    if (busy) return;
    setPreset(id);
    const found = OUTLINE_DEPTH_PRESETS.find((p) => p.id === id);
    if (found?.revisionPrompt) {
      await onApplyPreset(found.revisionPrompt);
    }
  };

  return (
    <div className="max-w-5xl mx-auto w-full px-3 sm:px-4 md:px-6 pb-2">
      <div className="rounded-xl border border-slate-200/90 bg-slate-50/90 px-3 py-2.5 sm:px-4 sm:py-3">
        <div className="flex items-center gap-2 mb-2">
          <Sparkles className="w-3.5 h-3.5 text-[#1E4B8C]" />
          <p className="text-xs sm:text-sm font-semibold text-[#0b0c18]">
            确认前预估 · 正文尚未生成
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-2.5">
          <div className="flex items-start gap-2 rounded-lg bg-white/80 border border-slate-100 px-2.5 py-2">
            <Layers3 className="w-3.5 h-3.5 mt-0.5 text-slate-500 shrink-0" />
            <div>
              <p className="text-[11px] text-slate-500">将并行生成</p>
              <p className="text-sm font-medium text-[#0b0c18]">
                {estimate.bodyJobs} 篇步骤正文
                <span className="text-[11px] font-normal text-slate-500 ml-1">
                  （并发 {estimate.concurrency}）
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2 rounded-lg bg-white/80 border border-slate-100 px-2.5 py-2">
            <Clock3 className="w-3.5 h-3.5 mt-0.5 text-slate-500 shrink-0" />
            <div>
              <p className="text-[11px] text-slate-500">预计等待 / 学完</p>
              <p className="text-sm font-medium text-[#0b0c18]">
                {formatEstimateMinutes(estimate.waitMinutes)}
                <span className="text-slate-400 mx-1">·</span>
                {formatEstimateMinutes(estimate.studyMinutes)}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-2 rounded-lg bg-white/80 border border-slate-100 px-2.5 py-2">
            <Wallet className="w-3.5 h-3.5 mt-0.5 text-slate-500 shrink-0" />
            <div>
              <p className="text-[11px] text-slate-500">今日教程额度</p>
              <p className="text-sm font-medium text-[#0b0c18]">
                确认不再扣次
                <span className="block text-[11px] font-normal text-slate-500 leading-snug">
                  大纲创建时已占 1 次；取消可退回
                </span>
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500 mr-1">方案</span>
          {OUTLINE_DEPTH_PRESETS.map((p) => {
            const active = preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                title={p.hint}
                onClick={() => void selectPreset(p.id)}
                className={[
                  "rounded-full px-2.5 py-1 text-[11px] sm:text-xs border transition-colors",
                  active
                    ? "bg-[#1E4B8C] text-white border-[#1E4B8C]"
                    : "bg-white text-slate-700 border-slate-200 hover:border-[#1E4B8C]/40",
                  busy ? "opacity-60 cursor-not-allowed" : "",
                ].join(" ")}
              >
                {p.label}
              </button>
            );
          })}
          <span className="text-[11px] text-slate-400 ml-1 hidden sm:inline">
            {OUTLINE_DEPTH_PRESETS.find((p) => p.id === preset)?.hint}
          </span>
        </div>
      </div>
    </div>
  );
};

export default PlanConfirmSummary;
