/**
 * Persist tutorial reading position so leaving and re-entering jumps back.
 * localStorage survives tab close; sessionStorage keeps per-step fine scroll.
 */

export type TutorialReadingPosition = {
  stepIndex: number;
  scrollY: number;
  updatedAt: number;
};

const PATH_KEY = (pathId: string) => `topc.tutorial-reading:${pathId}`;
const STEP_SCROLL_KEY = (pathId: string, stepIndex: number | string) =>
  `topc.content-scroll:${pathId}:${stepIndex}`;

function safeParse(raw: string | null): TutorialReadingPosition | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as TutorialReadingPosition;
    if (
      !o ||
      typeof o.stepIndex !== "number" ||
      !Number.isFinite(o.stepIndex) ||
      o.stepIndex < 0
    ) {
      return null;
    }
    return {
      stepIndex: Math.floor(o.stepIndex),
      scrollY: Math.max(0, Math.round(Number(o.scrollY) || 0)),
      updatedAt: Number(o.updatedAt) || Date.now(),
    };
  } catch {
    return null;
  }
}

/** Last known step + scroll for a tutorial path. */
export function readTutorialReadingPosition(
  pathId: string,
): TutorialReadingPosition | null {
  if (!pathId) return null;
  try {
    return safeParse(localStorage.getItem(PATH_KEY(pathId)));
  } catch {
    return null;
  }
}

/** Save path-level resume point (step + scroll). */
export function writeTutorialReadingPosition(
  pathId: string,
  stepIndex: number,
  scrollY: number,
) {
  if (!pathId || !Number.isFinite(stepIndex) || stepIndex < 0) return;
  const payload: TutorialReadingPosition = {
    stepIndex: Math.floor(stepIndex),
    scrollY: Math.max(0, Math.round(scrollY || 0)),
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(PATH_KEY(pathId), JSON.stringify(payload));
  } catch {
    /* ignore quota */
  }
  // Keep step scroll mirror for useContentScrollMemory restore.
  try {
    sessionStorage.setItem(
      STEP_SCROLL_KEY(pathId, payload.stepIndex),
      String(payload.scrollY),
    );
  } catch {
    /* ignore */
  }
  try {
    localStorage.setItem(
      STEP_SCROLL_KEY(pathId, payload.stepIndex),
      String(payload.scrollY),
    );
  } catch {
    /* ignore */
  }
}

export function readStepScrollY(
  pathId: string,
  stepIndex: number | string,
): number {
  if (!pathId) return 0;
  const keys = [STEP_SCROLL_KEY(pathId, stepIndex)];
  for (const store of [sessionStorage, localStorage]) {
    try {
      const raw = store.getItem(keys[0]);
      if (raw == null) continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n > 0) return n;
    } catch {
      /* ignore */
    }
  }
  const pos = readTutorialReadingPosition(pathId);
  if (pos && String(pos.stepIndex) === String(stepIndex) && pos.scrollY > 0) {
    return pos.scrollY;
  }
  return 0;
}

export function writeStepScrollY(
  pathId: string,
  stepIndex: number | string,
  y: number,
) {
  if (!pathId) return;
  const v = String(Math.max(0, Math.round(y)));
  try {
    sessionStorage.setItem(STEP_SCROLL_KEY(pathId, stepIndex), v);
  } catch {
    /* ignore */
  }
  try {
    localStorage.setItem(STEP_SCROLL_KEY(pathId, stepIndex), v);
  } catch {
    /* ignore */
  }
  const idx = typeof stepIndex === "number" ? stepIndex : Number(stepIndex);
  if (Number.isFinite(idx) && idx >= 0) {
    writeTutorialReadingPosition(pathId, idx, Math.max(0, Math.round(y)));
  }
}

export function clearStepScrollY(pathId: string, stepIndex: number | string) {
  try {
    sessionStorage.removeItem(STEP_SCROLL_KEY(pathId, stepIndex));
  } catch {
    /* ignore */
  }
  try {
    localStorage.removeItem(STEP_SCROLL_KEY(pathId, stepIndex));
  } catch {
    /* ignore */
  }
}

/** Build /content/:pathId/step/:i for later click-back. */
export function contentStepHref(pathId: string, stepIndex: number): string {
  return `/content/${pathId}/step/${Math.max(0, Math.floor(stepIndex))}`;
}
