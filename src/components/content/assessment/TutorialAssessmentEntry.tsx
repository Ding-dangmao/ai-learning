import { Link } from "react-router-dom";
import { ChevronRight, ClipboardList } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  pathId: string;
  currentStepIndex?: number;
  totalQuestions?: number;
  totalTarget?: number;
  doneStages?: number;
  totalStages?: number;
  className?: string;
};

/** Compact sidebar card → dedicated assessment page. */
export function TutorialAssessmentEntry({
  pathId,
  currentStepIndex = 0,
  totalQuestions,
  totalTarget = 15,
  doneStages,
  totalStages,
  className,
}: Props) {
  const href = `/content/${pathId}/assessment?step=${Math.max(0, currentStepIndex)}`;
  const qLabel =
    totalQuestions != null
      ? `${totalQuestions}/${totalTarget} 题`
      : `${totalTarget} 题`;
  const stageLabel =
    doneStages != null && totalStages != null
      ? `完成 ${doneStages}/${totalStages} 段`
      : "前 5 章 + 后 5 章";

  return (
    <Link
      to={href}
      className={cn(
        "block rounded-xl border border-sky-200 bg-sky-50/95 p-3 shadow-sm transition-colors hover:bg-sky-100/80",
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <ClipboardList className="h-4 w-4 text-sky-700 shrink-0" />
            <span className="text-sm font-semibold text-sky-950">教程理解测评</span>
            <span className="text-[11px] px-1.5 py-0.5 rounded bg-sky-200/70 text-sky-900">
              {qLabel}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-sky-700">{stageLabel}</p>
          <p className="mt-0.5 text-xs text-sky-800 leading-snug">
            单独页面作答；跳过不抬高掌握度。
          </p>
        </div>
        <span className="shrink-0 flex items-center gap-0.5 text-xs text-sky-800 pt-0.5">
          进入
          <ChevronRight className="h-4 w-4" />
        </span>
      </div>
    </Link>
  );
}

export default TutorialAssessmentEntry;
