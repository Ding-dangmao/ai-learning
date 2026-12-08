/**
 * Independent activity trajectory helpers.
 * Tutorial unique id in this product = learning_paths.id (pathId in /content/:pathId).
 */

export type EngagementLabel =
  | "active"
  | "reading"
  | "idle_staring"
  | "tab_hidden"
  | "bounce"
  | "afk"
  | "passive"
  | "unknown";

export type NavTrigger =
  | "user_click"
  | "browser_history"
  | "programmatic"
  | "initial_load"
  | "unknown";

export type InteractionCounts = {
  pointer: number;
  keydown: number;
  scroll: number;
  wheel: number;
  focus: number;
  visibility_hidden: number;
};

export type TrajectoryMeta = {
  stepId?: string | null;
  stepIndex?: number | null;
  pathId?: string | null;
  contentMode?: string | null;
};

export function detectDeviceType(): "mobile" | "desktop" | "tablet" {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android/i.test(ua)) return "mobile";
  return "desktop";
}

/** Normalize SPA path → coarse page key for trajectory analytics. */
export function resolvePageKey(pathname: string): string {
  const p = pathname || "/";
  if (p === "/" || p === "/home") return "home";
  if (p.startsWith("/content/")) return "tutorial";
  if (p.startsWith("/plan")) return "plan";
  if (p.startsWith("/projects")) return "projects";
  if (p.startsWith("/community")) return "community";
  if (p.startsWith("/book-learning")) return "book_learning";
  if (p.startsWith("/curriculum/")) return "curriculum_track";
  if (p.startsWith("/curriculum")) return "curriculum";
  if (p.startsWith("/profile")) return "profile";
  if (p.startsWith("/capability")) return "capability";
  if (p.startsWith("/settings")) return "settings";
  if (p.startsWith("/pricing")) return "pricing";
  if (p.startsWith("/sign-") || p.startsWith("/auth") || p.startsWith("/forgot")) return "auth";
  if (p.startsWith("/admin")) return "admin";
  return "other";
}

/** Extract tutorial path id from /content/:pathId[/step/:n] */
export function extractTutorialPathId(pathname: string): string | null {
  const m = pathname.match(/^\/content\/([^/]+)/);
  if (!m?.[1] || m[1] === "step") return null;
  // UUID-ish or opaque id — accept non-empty segment
  return decodeURIComponent(m[1]) || null;
}

export function extractStepIndex(pathname: string): number | null {
  const m = pathname.match(/\/content\/[^/]+\/step\/(\d+)/);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function emptyInteractionCounts(): InteractionCounts {
  return {
    pointer: 0,
    keydown: 0,
    scroll: 0,
    wheel: 0,
    focus: 0,
    visibility_hidden: 0,
  };
}

export function classifyEngagement(input: {
  durationSeconds: number;
  activeSeconds: number;
  idleSeconds: number;
  hiddenSeconds: number;
  interactions: InteractionCounts;
  pageKey: string;
}): { label: EngagementLabel; isEffective: boolean } {
  const {
    durationSeconds,
    activeSeconds,
    idleSeconds,
    hiddenSeconds,
    interactions,
    pageKey,
  } = input;

  const dur = Math.max(0, durationSeconds);
  const meaningful =
    interactions.pointer +
    interactions.keydown +
    interactions.scroll +
    interactions.wheel;
  const activeRatio = dur > 0 ? activeSeconds / dur : 0;
  const hiddenRatio = dur > 0 ? hiddenSeconds / dur : 0;
  const idleRatio = dur > 0 ? idleSeconds / dur : 0;

  // Opened and left almost immediately
  if (dur < 3 && meaningful < 2) {
    return { label: "bounce", isEffective: false };
  }

  // Mostly in background / other tab
  if (dur >= 5 && hiddenRatio >= 0.7) {
    return { label: "tab_hidden", isEffective: false };
  }

  // Clear active engagement
  if (activeRatio >= 0.35 || interactions.pointer + interactions.keydown >= 4) {
    return { label: "active", isEffective: true };
  }

  // Tutorial / long-form: scroll-heavy but still present → reading (valid)
  const scrollHeavy =
    interactions.scroll + interactions.wheel >= 3 ||
    (pageKey === "tutorial" && interactions.scroll + interactions.wheel >= 1 && dur >= 20);
  if (scrollHeavy && activeRatio >= 0.12 && idleRatio < 0.75) {
    return { label: "reading", isEffective: true };
  }

  // Visible but almost no input for a long stretch → 发呆
  if (dur >= 45 && idleRatio >= 0.7 && meaningful <= 1) {
    return { label: "idle_staring", isEffective: false };
  }

  // Long AFK with some early activity then silence
  if (dur >= 90 && activeRatio < 0.15) {
    return { label: "afk", isEffective: false };
  }

  // Tiny mouse / focus only
  if (meaningful === 0 && interactions.focus > 0) {
    return { label: "passive", isEffective: false };
  }

  if (activeRatio >= 0.2 || meaningful >= 2) {
    return { label: "active", isEffective: true };
  }

  if (dur >= 30 && idleRatio >= 0.55) {
    return { label: "idle_staring", isEffective: false };
  }

  return { label: "passive", isEffective: false };
}

/** Module-level enrichments from ContentPage (step uuid etc.). */
let liveMeta: TrajectoryMeta = {};

export function setActivityTrajectoryMeta(meta: TrajectoryMeta) {
  liveMeta = { ...liveMeta, ...meta };
}

export function getActivityTrajectoryMeta(): TrajectoryMeta {
  return { ...liveMeta };
}

export function clearActivityTrajectoryMeta() {
  liveMeta = {};
}
