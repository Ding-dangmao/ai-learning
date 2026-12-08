/**
 * Human-facing title for learning paths.
 * Prefer ``title`` (user/community name) when present; otherwise shorten ``topic``.
 */
export function displayLearningTopic(topic?: string | null): string {
  const raw = String(topic || "").trim();
  if (!raw) return "";

  if (/^\[规划前置/.test(raw)) {
    const head = raw.split(/\s+[—–]\s+/)[0] || raw;
    return head.replace(/\s*·\s*教程\s*$/u, "").trim();
  }

  // Legacy book modules: "基于教材《X》· 模块 …（目录：…）：长提示"
  if (/^基于教材/.test(raw)) {
    let head = raw;
    if (raw.includes("：")) head = raw.slice(0, raw.indexOf("：")).trim();
    head = head.replace(/（目录：[^）]*）/g, "").trim();
    head = head.replace(/^基于教材/, "教材").trim();
    if (head.length >= 4) return clampTitle(head);
  }

  // Current short book topic: "教材《X》· 模块"
  if (/^教材《/.test(raw)) {
    return clampTitle(raw.replace(/（目录：[^）]*）/g, "").trim());
  }

  return clampTitle(raw);
}

/** Community / card title: custom title wins, else shortened topic. */
export function communityPathDisplayTitle(path: {
  title?: string | null;
  topic?: string | null;
}): string {
  const custom = String(path.title || "").trim();
  if (custom) return clampTitle(custom);
  return displayLearningTopic(path.topic);
}

function clampTitle(s: string, max = 40): string {
  const t = s.trim();
  if (t.length <= max) return t;
  const chunk = t.slice(0, max);
  for (const sep of ["·", "～", "—", "-", " "]) {
    const i = chunk.lastIndexOf(sep);
    if (i >= 10) return `${chunk.slice(0, i).trimEnd()}…`;
  }
  return `${chunk.slice(0, max - 1)}…`;
}
