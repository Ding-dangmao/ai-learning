/** Shared context payload for Little Tutor / Explore Further AI calls. */

export type InsightArticleContext = {
  /** Whole tutorial / path goal (usually topic title). */
  articleGoal?: string | null;
  /** Current chapter/step title. */
  stepTitle?: string | null;
  /** Explicit step objective if any; falls back to step title. */
  stepGoal?: string | null;
  /** Compact summary of what this chapter teaches (from body text). */
  stepSummary?: string | null;
};

/** Flatten markdown-ish body into a short teaching summary for prompts. */
export function summarizeStepContent(
  markdown: string | null | undefined,
  maxChars = 1600,
): string {
  if (!markdown) return "";
  let s = String(markdown);
  // Drop fenced code (keep a short placeholder so structure remains)
  s = s.replace(/```[\s\S]*?```/g, "\n[代码示例]\n");
  // Drop quiz / visual fences
  s = s.replace(/:::[\s\S]*?:::/g, "\n");
  s = s.replace(/```topc_[\s\S]*?```/g, "\n");
  // Headings → bullets
  s = s.replace(/^#{1,6}\s+/gm, "· ");
  // Strip leftover markdown noise
  s = s
    .replace(/!\[[^\]]*]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (s.length <= maxChars) return s;
  return `${s.slice(0, maxChars).trim()}…`;
}

export function buildInsightContext(input: {
  topic?: string | null;
  stepTitle?: string | null;
  stepGoal?: string | null;
  stepContent?: string | null;
}): InsightArticleContext {
  const stepTitle = (input.stepTitle || "").trim() || null;
  const articleGoal = (input.topic || "").trim() || null;
  const stepGoal =
    (input.stepGoal || "").trim() ||
    (stepTitle ? `完成本章「${stepTitle}」的学习目标` : null);
  const stepSummary = summarizeStepContent(input.stepContent) || null;
  return { articleGoal, stepTitle, stepGoal, stepSummary };
}
