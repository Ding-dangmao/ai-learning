/**
 * Pre-confirm estimates for the outline page (OpenMAIC / DeepTutor style:
 * show cost & wait before generating step bodies).
 *
 * Tutorial quota is consumed when the outline (path) is created — confirming
 * does not take another slot; cancelling an unapproved plan refunds it.
 */

/** Matches backgroundContentGeneration concurrency. */
export const OUTLINE_BODY_GEN_CONCURRENCY = 5;

/** Rough wall-clock seconds per step body under parallel generation. */
const SEC_PER_STEP_BODY = 55;

/** Rough learner reading minutes per outline step after bodies exist. */
const READ_MIN_PER_STEP = 8;

export type OutlineConfirmEstimate = {
  stepCount: number;
  /** Parallel body jobs after confirm. */
  bodyJobs: number;
  /** Estimated wait for bodies (minutes, ceil). */
  waitMinutes: number;
  /** Estimated study time once bodies are ready (minutes). */
  studyMinutes: number;
  concurrency: number;
};

export type OutlineDepthPresetId = "compact" | "standard" | "deep";

export type OutlineDepthPreset = {
  id: OutlineDepthPresetId;
  label: string;
  hint: string;
  /** null = keep current outline (no revise). */
  revisionPrompt: string | null;
};

export const OUTLINE_DEPTH_PRESETS: OutlineDepthPreset[] = [
  {
    id: "compact",
    label: "精简",
    hint: "合并相近步骤，约 6 步内，少代码",
    revisionPrompt:
      "把大纲压到更精简：合并相近步骤，控制在 6 步左右，少写代码、多讲关键概念与检查点。",
  },
  {
    id: "standard",
    label: "标准",
    hint: "保持当前大纲结构",
    revisionPrompt: null,
  },
  {
    id: "deep",
    label: "加深",
    hint: "拆细实践与挑战，可适当加步",
    revisionPrompt:
      "加深实践：拆细动手步骤，每步带练习与检查点，可适当增加步骤，偏项目落地。",
  },
];

export function estimateOutlineConfirm(stepCount: number): OutlineConfirmEstimate {
  const n = Math.max(0, Math.floor(stepCount));
  const concurrency = OUTLINE_BODY_GEN_CONCURRENCY;
  const waves = n === 0 ? 0 : Math.ceil(n / concurrency);
  const waitSeconds = waves * SEC_PER_STEP_BODY;
  return {
    stepCount: n,
    bodyJobs: n,
    waitMinutes: Math.max(n === 0 ? 0 : 1, Math.ceil(waitSeconds / 60)),
    studyMinutes: Math.max(n === 0 ? 0 : READ_MIN_PER_STEP, n * READ_MIN_PER_STEP),
    concurrency,
  };
}

export function formatEstimateMinutes(n: number): string {
  if (n <= 0) return "不足 1 分钟";
  if (n < 60) return `约 ${n} 分钟`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m > 0 ? `约 ${h} 小时 ${m} 分钟` : `约 ${h} 小时`;
}
