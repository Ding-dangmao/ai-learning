/** Wrap matching text nodes in <mark data-selection-id> for Ask-AI underlines. */

import { normalizeWs, splitMarkSegments } from "./selectionMarkMatch";
import { proseOnlyFromSelectionPayload } from "./expandSelectionWithCodeBlocks";

export type SelectionMark = {
  id: string;
  selected_text: string;
  mark_text?: string | null;
};

function unwrapExistingMarks(root: HTMLElement) {
  root.querySelectorAll("mark[data-selection-id]").forEach((mark) => {
    const parent = mark.parentNode;
    if (!parent) return;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    parent.removeChild(mark);
  });
  root.normalize();
}

function collectTextNodes(root: HTMLElement): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walker.nextNode())) {
    if (n.nodeValue && n.nodeValue.length) out.push(n as Text);
  }
  return out;
}

function isSkippable(node: Text) {
  const parent = node.parentElement;
  if (!parent) return true;
  return !!parent.closest(
    "pre, code, mark[data-selection-id], button, a, [data-article-code-block]",
  );
}

function createMark(id: string) {
  const mark = document.createElement("mark");
  mark.dataset.selectionId = id;
  mark.className = "selection-ask-mark";
  mark.title = "查看询问 AI 的对话";
  mark.setAttribute("role", "button");
  mark.tabIndex = 0;
  return mark;
}

/** Wrap a slice of a single text node in a mark (safe; no surroundContents). */
function wrapTextSlice(node: Text, from: number, to: number, id: string) {
  const value = node.nodeValue || "";
  if (from >= to || from < 0 || to > value.length) return;
  const parent = node.parentNode;
  if (!parent) return;

  const before = value.slice(0, from);
  const mid = value.slice(from, to);
  const after = value.slice(to);
  const mark = createMark(id);
  mark.textContent = mid;

  const frag = document.createDocumentFragment();
  if (before) frag.appendChild(document.createTextNode(before));
  frag.appendChild(mark);
  if (after) frag.appendChild(document.createTextNode(after));
  parent.replaceChild(frag, node);
}

/**
 * Wrap [startAt, endAt) across concatenated text nodes without surroundContents.
 */
function wrapCrossNodeRange(
  nodes: Text[],
  concatStart: number,
  concatEnd: number,
  id: string,
): boolean {
  type Piece = { node: Text; start: number; end: number };
  const map: Piece[] = [];
  let concat = "";
  for (const node of nodes) {
    if (isSkippable(node)) continue;
    const start = concat.length;
    concat += node.nodeValue || "";
    map.push({ node, start, end: concat.length });
  }
  if (concatStart < 0 || concatEnd <= concatStart) return false;
  if (concatEnd > concat.length) return false;

  const overlapping = map.filter(
    (m) => m.end > concatStart && m.start < concatEnd,
  );
  if (!overlapping.length) return false;

  for (let i = overlapping.length - 1; i >= 0; i--) {
    const m = overlapping[i];
    const localFrom = Math.max(0, concatStart - m.start);
    const localTo = Math.min(
      m.node.nodeValue?.length || 0,
      concatEnd - m.start,
    );
    if (localFrom >= localTo) continue;
    if (!m.node.parentNode) continue;
    wrapTextSlice(m.node, localFrom, localTo, id);
  }
  return true;
}

/** Map normalized hit → raw concat span with correct end (no soft overshoot). */
function locateInConcat(
  concat: string,
  needleRaw: string,
): { start: number; end: number } | null {
  const exact = needleRaw.trim();
  if (!exact || exact.length < 2) return null;

  const start = concat.indexOf(exact);
  if (start >= 0) return { start, end: start + exact.length };

  const normConcat = normalizeWs(concat);
  const needle = normalizeWs(exact);
  if (!needle || needle.length < 2) return null;
  const nStart = normConcat.indexOf(needle);
  if (nStart < 0) return null;

  let rawI = 0;
  let normI = 0;
  let mappedStart = -1;
  let mappedEnd = -1;
  while (rawI < concat.length && normI < normConcat.length) {
    const ch = concat[rawI];
    if (/\s/.test(ch)) {
      if (normI < normConcat.length && normConcat[normI] === " ") {
        if (normI === nStart) mappedStart = rawI;
        if (mappedStart >= 0 && normI === nStart + needle.length - 1) {
          mappedEnd = rawI + 1;
        }
        normI += 1;
      }
      while (rawI < concat.length && /\s/.test(concat[rawI])) rawI += 1;
      continue;
    }
    if (normI === nStart) mappedStart = rawI;
    if (mappedStart >= 0 && normI === nStart + needle.length - 1) {
      mappedEnd = rawI + 1;
    }
    normI += 1;
    rawI += 1;
  }
  if (mappedStart < 0 || mappedEnd <= mappedStart) return null;
  return { start: mappedStart, end: mappedEnd };
}

/**
 * Best-effort underline for each selection.
 * Re-run after React remounts markdown so marks survive re-renders.
 */
export function applySelectionUnderlines(
  root: HTMLElement | null,
  selections: SelectionMark[],
): number {
  if (!root) return 0;

  const existingIds = new Set(
    Array.from(root.querySelectorAll("mark[data-selection-id]")).map(
      (el) => (el as HTMLElement).dataset.selectionId || "",
    ),
  );
  const wantedIds = new Set(selections.map((s) => s.id));
  const alreadyComplete =
    selections.length > 0 &&
    selections.every((s) => existingIds.has(s.id)) &&
    [...existingIds].every((id) => !id || wantedIds.has(id));
  if (alreadyComplete) return selections.length;

  unwrapExistingMarks(root);
  if (!selections.length) return 0;

  let applied = 0;
  const used = new Set<string>();

  for (const sel of selections) {
    if (!sel.id || used.has(sel.id)) continue;
    const raw = proseOnlyFromSelectionPayload(
      sel.mark_text || sel.selected_text || "",
    );
    const segments = splitMarkSegments(raw);
    if (!segments.length) continue;

    let any = false;
    for (const segment of segments) {
      // Re-collect after prior wraps so offsets stay valid for next segment.
      const nodes = collectTextNodes(root).filter((n) => !isSkippable(n));
      let concat = "";
      for (const node of nodes) concat += node.nodeValue || "";

      const loc = locateInConcat(concat, segment);
      if (!loc) continue;
      if (wrapCrossNodeRange(nodes, loc.start, loc.end, sel.id)) {
        any = true;
      }
    }
    if (any) {
      used.add(sel.id);
      applied += 1;
    }
  }

  return applied;
}
