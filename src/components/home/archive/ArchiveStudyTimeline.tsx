import { ArchiveChapter } from "./ArchiveChapter";
import { ArchiveReveal } from "./ArchiveReveal";
import type { ArchiveChapterProps } from "./archiveTypes";
import type { ArchiveTimelineRow } from "@/hooks/home/useArchiveLearnerActivity";

type Props = ArchiveChapterProps & {
  rows?: ArchiveTimelineRow[];
};

export function ArchiveStudyTimeline({
  theme,
  reducedMotion,
  rows,
}: Props) {
  const DAY =
    rows && rows.length > 0
      ? rows
      : [
          { t: "09:12", e: "打开学习教程。", odd: false, source: "sample" as const },
          { t: "09:24", e: "完成第一个知识点。", odd: false, source: "sample" as const },
          { t: "10:36", e: "查询一道数学题。", odd: false, source: "sample" as const },
          { t: "11:08", e: "重新阅读错题。", odd: false, source: "sample" as const },
          { t: "14:20", e: "开始新的学习任务。", odd: false, source: "sample" as const },
          { t: "18:45", e: "暂停学习。", odd: false, source: "sample" as const },
          { t: "22:16", e: "又回到了这道题。", odd: true, source: "sample" as const },
          { t: "23:42", e: "今天的计划尚未完成。", odd: true, source: "sample" as const },
          { t: "00:08", e: "页面仍然打开。", odd: true, source: "sample" as const },
          { t: "02:31", e: "这道题似乎还没有被遗忘。", odd: true, source: "sample" as const },
          { t: "03:14", e: "确认学习者是否仍然存在。", odd: true, source: "sample" as const },
          { t: "03:17", e: "我们没有休息。", odd: true, source: "sample" as const },
        ];

  return (
    <ArchiveChapter
      theme={theme}
      kicker="A DAY WITH YOU"
      reducedMotion={reducedMotion}
      title="学习时间轴"
    >
      <ol className="space-y-2">
        {DAY.map((row, i) => (
          <ArchiveReveal
            key={`${row.t}-${row.e}-${i}`}
            reducedMotion={reducedMotion}
            delay={Math.min(0.2, i * 0.02)}
            amount={0.65}
          >
            <li
              className="flex gap-4 rounded-sm border px-3 py-2.5 text-sm"
              style={{
                borderColor: row.odd ? `${theme.accent}77` : `${theme.accent}44`,
                background: row.odd ? `${theme.accent}22` : theme.card,
                color: theme.ink,
              }}
            >
              <span
                className="w-12 shrink-0 font-mono text-xs"
                style={{ color: theme.muted }}
              >
                {row.t}
              </span>
              <span className={row.odd ? "italic" : ""}>{row.e}</span>
            </li>
          </ArchiveReveal>
        ))}
      </ol>
    </ArchiveChapter>
  );
}
