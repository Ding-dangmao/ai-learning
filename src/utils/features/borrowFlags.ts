/**
 * Feature flags for high-priority borrow items (see docs/BORROW_HIGH_PRIORITY_V1.md).
 * Default ON for quiz/tutor chips; Visual explainer OFF until gated flow is proven.
 */

function envFlag(name: string, defaultValue: boolean): boolean {
  const raw = import.meta.env[name];
  if (raw === undefined || raw === null || raw === "") return defaultValue;
  const s = String(raw).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return defaultValue;
}

/** DeepTutor-style quick chips on SelectionAsk panel. */
export function isLittleTutorChipsEnabled(): boolean {
  return envFlag("VITE_LITTLE_TUTOR_CHIPS", true);
}

/** Render + generate :::inline-quiz blocks. */
export function isInlineQuizEnabled(): boolean {
  return envFlag("VITE_ENABLE_INLINE_QUIZ", true);
}

/**
 * VisualLearning walkthrough/explorer.
 * Default OFF — quality not ready for learners; set VITE_ENABLE_VISUAL_EXPLAINER=true to try.
 */
export function isVisualExplainerEnabled(): boolean {
  return envFlag("VITE_ENABLE_VISUAL_EXPLAINER", false);
}

/**
 * In-article runnable code fences (python / js / basic cpp / sql) via local sandbox.
 * Default ON when sandbox sidecar is expected; set VITE_ENABLE_CODE_SANDBOX=false to hide Run.
 */
export function isCodeSandboxEnabled(): boolean {
  return envFlag("VITE_ENABLE_CODE_SANDBOX", true);
}
