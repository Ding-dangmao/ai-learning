import type { TocChapter } from "@/integrations/bookgraph/client";

export type BookModuleSpec = {
  title: string;
  chapter_ids: string[];
  chapter_titles: string[];
};

/** Bump when auto-split heuristics change (forces rebuild of empty auto modules). */
export const BOOK_SPLIT_VERSION = 6;

const MIN_MODULES = 3;
const MAX_MODULES = 6;
/** Ideal chapter-unit range for a 3–6 module split. */
const IDEAL_UNITS = 40;
/** Upper bound before falling back to a coarser level. */
const MAX_UNITS = 120;

/** Non-content nodes: front/back matter and pure containers. */
const JUNK_RE =
  /^(根目录|root|封面|封底|书名|版权|版权页|目录|目次|前言|序言|序|引言|绪论|摘要|内容简介|作者简介|出版说明|凡例|附录|参考文献|参考书目|词汇表|索引|译后记|后记|致谢|扉页|献词|习题|练习题|思考题|答案|彩插|插图)$/;

const CONTAINER_RE =
  /^(第[一二三四五六七八九十百零〇两\d]+\s*[部分篇章编]|part\s*[ivx\d]+|[上中下]篇)$/i;

function titleOf(node: TocChapter): string {
  return String(node.title || "").trim();
}

function isJunk(node: TocChapter): boolean {
  const t = titleOf(node);
  if (!t) return true;
  return JUNK_RE.test(t);
}

function isContainer(node: TocChapter): boolean {
  return CONTAINER_RE.test(titleOf(node)) && (node.children?.length ?? 0) > 0;
}

const CN_DIGIT: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

function cnNumeralToArabic(raw: string): string {
  if (/^\d+$/.test(raw)) return String(Number(raw));
  if (raw === "十") return "10";
  const m = raw.match(/^([一二三四五六七八九])?十([一二三四五六七八九])?$/);
  if (m) {
    const tens = m[1] ? CN_DIGIT[m[1]] : 1;
    const ones = m[2] ? CN_DIGIT[m[2]] : 0;
    return String(tens * 10 + ones);
  }
  if (raw.length === 1 && raw in CN_DIGIT) return String(CN_DIGIT[raw]);
  return raw;
}

/**
 * Chapter titles change shape between sources ("第7章 X" vs "第七章 X",
 * "1. 第7章 X"), so match on a normalized key instead of raw ids. Ids are
 * regenerated whenever BookGraph rebuilds a chapter tree, while titles survive.
 */
export function chapterMatchKey(title: string): string {
  let t = String(title || "").replace(/[\s\u3000]+/g, "");
  t = t.replace(/^\d{1,3}[.、]/, "");
  t = t.replace(
    /第([一二三四五六七八九十百零〇两\d]+)(章|节|篇|部分)/g,
    (_m, num: string, unit: string) => `第${cnNumeralToArabic(num)}${unit}`,
  );
  t = t.replace(/[：:，,。.、；;！!？?"“”'‘’·—\-…~]/g, "");
  return t.toLowerCase();
}

/**
 * Learning units = chapter-level nodes.
 *
 * Part/篇/编 wrappers are transparent (their chapters are promoted up), junk
 * nodes are dropped, and chapter nodes are never expanded into sections —
 * expanding only some branches (e.g. 01/02 have sections, 03–12 do not) is what
 * used to drop most of a book's chapters from the module list.
 */
function collectUnits(nodes: TocChapter[] | undefined, out: TocChapter[]): void {
  for (const n of nodes || []) {
    if (isJunk(n)) continue;
    if (isContainer(n)) {
      collectUnits(n.children, out);
      continue;
    }
    if (n.id && n.title) out.push(n);
  }
}

/**
 * Pick the study units used to build modules.
 *
 * Prefer chapter-level nodes; only fall back to deeper leaf nodes when the
 * top level yields too few units to build 3 modules. Front/back matter
 * (封面/目录/附录…) and 部分/篇 wrappers never become a module.
 */
export function pickTopChapters(toc: TocChapter[]): TocChapter[] {
  if (!toc?.length) return [];
  const units: TocChapter[] = [];
  collectUnits(toc, units);
  if (units.length >= MIN_MODULES) return units.slice(0, MAX_UNITS);

  // Container-only or single-root TOC: use the deepest leaf nodes instead.
  const leaves: TocChapter[] = [];
  const walkLeaves = (nodes: TocChapter[] | undefined) => {
    for (const n of nodes || []) {
      if (isJunk(n)) continue;
      if (n.children?.length) walkLeaves(n.children);
      else if (n.id && n.title) leaves.push(n);
    }
  };
  walkLeaves(toc);
  if (leaves.length > units.length) return leaves.slice(0, MAX_UNITS);
  if (units.length > 0) return units;

  const fallback = toc.filter((c) => !isJunk(c));
  return (fallback.length ? fallback : toc).slice(0, MAX_UNITS);
}

/**
 * Split top chapters into 3–6 adjacent modules.
 * Few chapters → one chapter per module (up to count).
 * Many chapters → evenly chunked adjacent groups.
 *
 * Redis pedagogy tracks (theory / pseudocode / practice) live under 学习规划,
 * not book-learning auto-split.
 */
export function splitBookIntoModules(
  chapters: TocChapter[],
  _opts?: { bookTitle?: string; fullToc?: TocChapter[] },
): BookModuleSpec[] {
  const list = chapters.filter((c) => c.id && c.title);
  if (list.length === 0) return [];

  const n = list.length;
  let moduleCount: number;
  if (n <= MIN_MODULES) {
    moduleCount = n;
  } else if (n <= MAX_MODULES) {
    moduleCount = n;
  } else {
    moduleCount = MAX_MODULES;
  }

  const specs: BookModuleSpec[] = [];
  const base = Math.floor(n / moduleCount);
  let remainder = n % moduleCount;
  let offset = 0;

  for (let i = 0; i < moduleCount; i++) {
    const size = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    const slice = list.slice(offset, offset + size);
    offset += size;
    if (slice.length === 0) continue;

    const titles = slice.map((c) => c.title);
    const ids = slice.map((c) => c.id);
    // The bridge prefixes display order ("12. 第7章 …"); drop it before re-numbering.
    const stripOrder = (s: string) => s.replace(/^\s*\d{1,3}\s*[.、]\s*/, "").trim();
    const short = (s: string) => (s.length > 18 ? `${s.slice(0, 17)}…` : s);
    const title =
      slice.length === 1
        ? `${i + 1}. ${short(stripOrder(titles[0]))}`
        : `${i + 1}. ${short(stripOrder(titles[0]))}～${short(stripOrder(titles[titles.length - 1]))}`;

    specs.push({
      title,
      chapter_ids: ids,
      chapter_titles: titles,
    });
  }

  return specs;
}
