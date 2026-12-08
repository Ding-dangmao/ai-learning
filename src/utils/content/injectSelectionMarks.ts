/** Inject persistent <mark> HTML into markdown so React owns underlines. */

import {
  findMarkdownSpanForSelection,
  projectMarkdownPlain,
  splitMarkSegments,
} from "./selectionMarkMatch";
import { proseOnlyFromSelectionPayload } from "./expandSelectionWithCodeBlocks";

export type SelectionMarkInput = {
  id: string;
  selected_text: string;
  /** Optional prose-only mark needle (preferred over stripping selected_text). */
  mark_text?: string | null;
};

function escapeHtml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapMark(id: string, visible: string) {
  return `<mark class="selection-ask-mark" data-selection-id="${escapeHtml(id)}" role="button" title="查看询问 AI 的对话">${escapeHtml(visible)}</mark>`;
}

/** Wrap selection spans with mark tags; never crosses fenced code. */
export function injectSelectionMarks(
  markdown: string,
  selections: SelectionMarkInput[],
): string {
  if (!markdown || !selections?.length) return markdown;

  let result = markdown;
  const sorted = [...selections].sort(
    (a, b) =>
      (b.selected_text || "").trim().length -
      (a.selected_text || "").trim().length,
  );

  for (const sel of sorted) {
    const id = String(sel.id || "").trim();
    if (!id) continue;
    if (result.includes(`data-selection-id="${id}"`)) continue;

    const raw = proseOnlyFromSelectionPayload(
      sel.mark_text || sel.selected_text || "",
    );
    if (!raw || raw.length < 2) continue;

    const segments = splitMarkSegments(raw);
    // Apply from the end of the document so earlier indices stay stable.
    const hits: { start: number; end: number; visible: string }[] = [];
    let working = result;
    for (const segment of segments) {
      const match = findMarkdownSpanForSelection(working, segment);
      if (!match) continue;
      const sliced = working.slice(match.start, match.end);
      const visible = projectMarkdownPlain(sliced).plain || sliced;
      hits.push({ ...match, visible });
      // Prevent the same span matching twice for overlapping segments
      working =
        working.slice(0, match.start) +
        " ".repeat(Math.max(1, match.end - match.start)) +
        working.slice(match.end);
    }
    if (!hits.length) continue;

    hits.sort((a, b) => b.start - a.start);
    for (const hit of hits) {
      result =
        result.slice(0, hit.start) +
        wrapMark(id, hit.visible) +
        result.slice(hit.end);
    }
  }

  return result;
}
