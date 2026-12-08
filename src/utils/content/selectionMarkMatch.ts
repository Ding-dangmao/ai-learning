/** Shared matching helpers for Ask-AI underlines (markdown + DOM). */

export function normalizeWs(s: string) {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Build a plain-text projection of markdown while remembering source indices.
 * Skips common inline markers (`**`, `*`, `__`, `_`, backticks) so a browser
 * selection (rendered text) can still locate the underlying markdown span.
 * Fenced code is omitted from plain projection so marks never target fence bodies.
 */
export function projectMarkdownPlain(md: string): {
  plain: string;
  indexMap: number[];
} {
  const chars: string[] = [];
  const indexMap: number[] = [];
  let i = 0;
  const n = md.length;

  while (i < n) {
    // Skip fenced code entirely (keep marks on article prose only).
    if (md.startsWith("```", i)) {
      const close = md.indexOf("```", i + 3);
      i = close < 0 ? n : close + 3;
      continue;
    }

    // Bold / italic markers
    if (
      (md[i] === "*" && md[i + 1] === "*") ||
      (md[i] === "_" && md[i + 1] === "_")
    ) {
      i += 2;
      continue;
    }
    if (md[i] === "*" || md[i] === "_") {
      i += 1;
      continue;
    }

    // Inline code: keep inner text, drop backticks
    if (md[i] === "`") {
      const close = md.indexOf("`", i + 1);
      if (close < 0) {
        chars.push(md[i]);
        indexMap.push(i);
        i += 1;
        continue;
      }
      for (let j = i + 1; j < close; j++) {
        chars.push(md[j]);
        indexMap.push(j);
      }
      i = close + 1;
      continue;
    }

    chars.push(md[i]);
    indexMap.push(i);
    i += 1;
  }

  return { plain: chars.join(""), indexMap };
}

/** Map a normalized-whitespace hit back onto raw plain indices with correct length. */
function mapNormSpanToPlain(
  plain: string,
  normStart: number,
  normLen: number,
): { start: number; end: number } | null {
  if (normLen <= 0) return null;
  let rawI = 0;
  let normI = 0;
  let mappedStart = -1;
  let mappedEnd = -1;
  const norm = normalizeWs(plain);

  while (rawI < plain.length && normI < norm.length) {
    const ch = plain[rawI];
    if (/\s/.test(ch)) {
      // collapse run → one norm space (if present)
      if (normI < norm.length && norm[normI] === " ") {
        if (normI === normStart) mappedStart = rawI;
        if (mappedStart >= 0 && normI === normStart + normLen - 1) {
          mappedEnd = rawI + 1;
        }
        normI += 1;
      }
      while (rawI < plain.length && /\s/.test(plain[rawI])) rawI += 1;
      continue;
    }
    if (normI === normStart) mappedStart = rawI;
    if (mappedStart >= 0 && normI === normStart + normLen - 1) {
      mappedEnd = rawI + 1;
    }
    normI += 1;
    rawI += 1;
  }

  if (mappedStart < 0 || mappedEnd <= mappedStart) return null;
  return { start: mappedStart, end: mappedEnd };
}

export function findPlainInProjected(
  plain: string,
  indexMap: number[],
  needleRaw: string,
): { start: number; end: number } | null {
  const needle = needleRaw.trim();
  if (!needle || !plain) return null;

  // Exact contiguous match in projected plain
  const start = plain.indexOf(needle);
  if (start >= 0) {
    const end = start + needle.length;
    if (start >= indexMap.length) return null;
    return {
      start: indexMap[start],
      end: indexMap[Math.min(end, indexMap.length) - 1] + 1,
    };
  }

  // Normalized whitespace match with correct end mapping (no soft overshoot)
  const normPlain = normalizeWs(plain);
  const normNeedle = normalizeWs(needle);
  if (!normNeedle || normNeedle.length < 2) return null;
  const nStart = normPlain.indexOf(normNeedle);
  if (nStart < 0) return null;

  const mapped = mapNormSpanToPlain(plain, nStart, normNeedle.length);
  if (!mapped) return null;
  if (mapped.start >= indexMap.length) return null;
  return {
    start: indexMap[mapped.start],
    end: indexMap[Math.min(mapped.end, indexMap.length) - 1] + 1,
  };
}

/** Absorb dangling emphasis/code markers so wraps don't leave orphan `**`. */
function expandAroundMarkers(
  md: string,
  start: number,
  end: number,
): { start: number; end: number } {
  let s = start;
  let e = end;
  while (e < md.length && (md[e] === "*" || md[e] === "_" || md[e] === "`")) {
    e += 1;
  }
  while (s > 0 && (md[s - 1] === "*" || md[s - 1] === "_" || md[s - 1] === "`")) {
    s -= 1;
  }
  const slice = md.slice(s, e);
  const opens = (slice.match(/\*\*/g) || []).length;
  if (opens % 2 === 1 && md.startsWith("**", e)) e += 2;
  if (opens % 2 === 1 && s >= 2 && md.slice(s - 2, s) === "**") s -= 2;
  return { start: s, end: e };
}

/** True if index sits inside a ``` fence. */
export function isInsideCodeFence(source: string, index: number): boolean {
  const before = source.slice(0, index);
  return ((before.match(/```/g) || []).length % 2) === 1;
}

/** Reject / shrink spans that would cross or sit inside fenced code. */
export function clampSpanOutsideFences(
  md: string,
  start: number,
  end: number,
): { start: number; end: number } | null {
  if (start < 0 || end <= start || end > md.length) return null;
  if (isInsideCodeFence(md, start) || isInsideCodeFence(md, end - 1)) {
    return null;
  }
  const slice = md.slice(start, end);
  if (slice.includes("```")) return null;
  return { start, end };
}

export function findMarkdownSpanForSelection(
  markdown: string,
  selectedText: string,
): { start: number; end: number } | null {
  const needle = selectedText.trim();
  if (!needle || needle.length < 2) return null;

  const exact = markdown.indexOf(needle);
  if (exact >= 0) {
    const expanded = expandAroundMarkers(
      markdown,
      exact,
      exact + needle.length,
    );
    return clampSpanOutsideFences(markdown, expanded.start, expanded.end);
  }

  const { plain, indexMap } = projectMarkdownPlain(markdown);
  const hit = findPlainInProjected(plain, indexMap, needle);
  if (!hit) return null;
  const expanded = expandAroundMarkers(markdown, hit.start, hit.end);
  return clampSpanOutsideFences(markdown, expanded.start, expanded.end);
}

/** Split a multi-piece prose mark needle into individually matchable segments. */
export function splitMarkSegments(raw: string): string[] {
  const s = String(raw || "").trim();
  if (!s) return [];
  // Segments from expandSelection (newline-joined) or single prose blob
  const parts = s
    .split(/\n+/)
    .map((p) => normalizeWs(p))
    .filter((p) => p.length >= 2);
  return parts.length ? parts : [normalizeWs(s)].filter((p) => p.length >= 2);
}
