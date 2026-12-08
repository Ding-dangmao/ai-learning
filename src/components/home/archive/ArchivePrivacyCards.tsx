import { motion } from "framer-motion";
import { ArchiveChapter } from "./ArchiveChapter";
import { ArchiveReveal } from "./ArchiveReveal";
import type { ArchiveChapterProps } from "./archiveTypes";

const RECORDS = [
  "已完成的任务：已保存。",
  "未完成的任务：已保存。",
  "已经删除的记录：仍有副本。",
  "已经遗忘的知识：仍然存在。",
  "未曾说出口的问题：尚未分类。",
];

const MISTAKE = [
  "第一次：错误。",
  "第二次：错误。",
  "第三次：正确。",
  "第四次：没有再做。",
  "第五次：已经忘记。",
  "第六次：我们仍然记得。",
];

const PERCENTS = ["87%", "92%", "98%", "99%"];

/** Chapter 5 — plain lines only, no cards */
export function ArchivePrivacyCards({
  theme,
  reducedMotion,
}: ArchiveChapterProps) {
  return (
    <ArchiveChapter
      theme={theme}
      kicker="PERMANENT MEMORY PROTOCOL"
      reducedMotion={reducedMotion}
      title="永久保存"
    >
      <ul className="mt-2 space-y-4">
        {RECORDS.map((r, i) => (
          <ArchiveReveal key={r} reducedMotion={reducedMotion} delay={i * 0.04} amount={0.55}>
            <li className="text-sm sm:text-base" style={{ color: theme.fg }}>
              {r}
            </li>
          </ArchiveReveal>
        ))}
      </ul>

      <div className="mt-14 space-y-3">
        {MISTAKE.map((line, i) => (
          <motion.p
            key={line}
            className="text-sm sm:text-base"
            style={{
              color: i === MISTAKE.length - 1 ? theme.accent : theme.fg,
              fontStyle: i >= 3 ? "italic" : undefined,
            }}
            initial={reducedMotion ? false : { opacity: 0, y: 10 }}
            whileInView={reducedMotion ? undefined : { opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.85 }}
            transition={{ duration: 0.5, delay: i * 0.1 }}
          >
            {line}
          </motion.p>
        ))}
      </div>

      <div className="mt-14 flex flex-wrap gap-4">
        {PERCENTS.map((p, i) => (
          <motion.span
            key={p}
            className="font-mono text-sm"
            style={{ color: theme.muted }}
            initial={reducedMotion ? false : { opacity: 0 }}
            whileInView={reducedMotion ? undefined : { opacity: 1 }}
            viewport={{ once: true, amount: 0.9 }}
            transition={{ duration: 0.45, delay: i * 0.14 }}
          >
            {p}
          </motion.span>
        ))}
      </div>
      <motion.p
        className="mt-4 text-lg font-semibold sm:text-xl"
        style={{ color: theme.accent }}
        initial={reducedMotion ? false : { opacity: 0 }}
        whileInView={reducedMotion ? undefined : { opacity: 1 }}
        viewport={{ once: true, amount: 0.9 }}
        transition={{ duration: 0.7, delay: 0.5 }}
      >
        100% — NEVER COMPLETE.
      </motion.p>
    </ArchiveChapter>
  );
}
