/**
 * Normalize learning-path topics so "做一个「X」项目" / "Build a X project"
 * variants collide with the underlying skill and don't keep nesting.
 */

export function unwrapPracticeTopic(topic: string): string {
  let t = String(topic || "").trim();
  for (let i = 0; i < 6; i++) {
    let next = t;
    const zhBracket = next.match(/^做一个\s*[「『"]\s*(.+?)\s*[」』"]\s*项目$/u);
    if (zhBracket) {
      next = zhBracket[1].trim();
    } else {
      const zhLoose = next.match(/^做一个\s+(.+?)\s+项目$/u);
      if (zhLoose) next = zhLoose[1].trim();
    }
    const en = next.match(/^Build\s+a\s+(.+?)\s+project$/i);
    if (en) next = en[1].trim();
    const deepenZh = next.match(/^深化\s*[「『"]\s*(.+?)\s*[」』"]\s*掌握度$/u);
    if (deepenZh) next = deepenZh[1].trim();
    if (next === t) break;
    t = next;
  }
  return t.trim();
}

/** Stable key for duplicate detection (case/spacing/wrapper insensitive). */
export function topicFingerprint(topic: string): string {
  return unwrapPracticeTopic(topic)
    .toLowerCase()
    .replace(/[\s_\-·•、，,。.：:]+/g, "")
    .replace(/[^\w\u4e00-\u9fff]/gu, "");
}

/** Prefer a short practice label without nested wrappers. */
export function practiceTopicFromSkill(skill: string, zh = true): string {
  const core = unwrapPracticeTopic(skill);
  if (!core) return zh ? "做一个实践项目" : "Build a practice project";
  return zh ? `做一个「${core}」项目` : `Build a ${core} project`;
}

export function topicsMatch(a: string, b: string): boolean {
  const fa = topicFingerprint(a);
  const fb = topicFingerprint(b);
  return !!fa && fa === fb;
}
