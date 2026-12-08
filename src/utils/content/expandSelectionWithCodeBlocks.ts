/** Build AI payload when a selection touches article code blocks — without mutating the live DOM selection. */

export const ARTICLE_CODE_BLOCK_ATTR = "data-article-code-block";
export const ARTICLE_CODE_LANG_ATTR = "data-code-lang";
export const ARTICLE_CODE_SOURCE_ATTR = "data-code-source";

function rangeIntersectsNode(range: Range, node: Node): boolean {
  try {
    const nodeRange = document.createRange();
    nodeRange.selectNode(node);
    return (
      range.compareBoundaryPoints(Range.END_TO_START, nodeRange) < 0 &&
      range.compareBoundaryPoints(Range.START_TO_END, nodeRange) > 0
    );
  } catch {
    return false;
  }
}

/**
 * Selected plain-text pieces outside hit code blocks.
 * Kept as separate segments so underline matching never joins across a fence
 * (which previously overshot into the following paragraph).
 */
function collectProseSegmentsFromOriginalRange(
  range: Range,
  skipRoots: Set<Element>,
): string[] {
  const parts: string[] = [];
  const root = range.commonAncestorContainer;
  const walkRoot =
    root.nodeType === Node.ELEMENT_NODE
      ? (root as Element)
      : root.parentElement;
  if (!walkRoot) return [];

  const walker = document.createTreeWalker(walkRoot, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      for (const skip of skipRoots) {
        if (skip.contains(node)) return NodeFilter.FILTER_REJECT;
      }
      if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  let n: Node | null;
  while ((n = walker.nextNode())) {
    const textNode = n as Text;
    const full = textNode.data || "";
    if (!full) continue;

    let start = 0;
    let end = full.length;
    if (range.startContainer === textNode) start = range.startOffset;
    if (range.endContainer === textNode) end = range.endOffset;
    if (end <= start) continue;
    const slice = full.slice(start, end).replace(/\s+/g, " ").trim();
    if (slice) parts.push(slice);
  }

  return parts;
}

function formatCodeBlock(el: Element): string {
  const lang = (el.getAttribute(ARTICLE_CODE_LANG_ATTR) || "").trim() || "text";
  const source =
    el.getAttribute(ARTICLE_CODE_SOURCE_ATTR) ||
    (el.textContent || "").replace(/\n$/, "");
  return `【代码块 · ${lang}】\n\`\`\`${lang}\n${source}\n\`\`\``;
}

/**
 * Strip embedded code-block payloads so underline matching stays on prose only.
 * Keeps newlines between surrounding prose so each side of a code box can be
 * marked independently (avoids one giant span that swallows the fence + below).
 */
export function proseOnlyFromSelectionPayload(selected: string): string {
  let s = String(selected || "");
  s = s.replace(/【代码块[^\n]*】\s*```[\s\S]*?```/g, "\n");
  s = s.replace(/```[\s\S]*?```/g, "\n");
  return s
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export type ExpandedArticleSelection = {
  /** Full text sent to AI (prose + marked full code boxes). */
  text: string;
  /** Prose only — safe for underline / markdown mark injection. */
  markText: string;
  hadCode: boolean;
  codeBlocks: Element[];
};

/**
 * If the current selection touches any [data-article-code-block], build a payload
 * with full box contents + selected outside prose. Does NOT change window.getSelection().
 */
export function expandSelectionWithCodeBlocks(
  container: HTMLElement,
): ExpandedArticleSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;

  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;

  const blocks = Array.from(
    container.querySelectorAll(`[${ARTICLE_CODE_BLOCK_ATTR}]`),
  );
  const hit = blocks.filter((el) => rangeIntersectsNode(range, el));

  const rawSelected = selection.toString().replace(/\s+/g, " ").trim();

  if (hit.length === 0) {
    if (!rawSelected) return null;
    return {
      text: rawSelected,
      markText: rawSelected,
      hadCode: false,
      codeBlocks: [],
    };
  }

  const proseSegments = collectProseSegmentsFromOriginalRange(
    range,
    new Set(hit),
  );
  const proseJoined = proseSegments.join(" ").trim();
  const codeParts = hit.map(formatCodeBlock);
  const chunks: string[] = [];
  if (proseJoined) chunks.push(proseJoined);
  chunks.push(...codeParts);
  const text = chunks.join("\n\n").trim();
  if (!text) return null;

  return {
    text,
    // Newline-separated so inject/apply mark each side of the code box alone
    markText: proseSegments.join("\n"),
    hadCode: true,
    codeBlocks: hit,
  };
}

/** Highlight code boxes referenced by stored selection payloads. */
export function syncCodeBlockSelectionMarks(
  container: HTMLElement | null,
  selectedTexts: string[],
) {
  if (!container) return;
  const blocks = Array.from(
    container.querySelectorAll(`[${ARTICLE_CODE_BLOCK_ATTR}]`),
  );
  for (const el of blocks) {
    el.classList.remove("article-code-block--selected");
    const source = (el.getAttribute(ARTICLE_CODE_SOURCE_ATTR) || "").trim();
    if (!source) continue;
    // Prefer exact source inclusion from our marked payload; avoid loose partial matches.
    const hit = selectedTexts.some((t) => {
      if (!t) return false;
      if (t.includes(source)) return true;
      if (t.includes("【代码块") && t.includes("```") && source.length > 40) {
        return t.includes(source.slice(0, Math.min(120, source.length)));
      }
      return false;
    });
    if (hit) el.classList.add("article-code-block--selected");
  }
}
