/**
 * Preprocesses content to detect and format code snippets
 * Converts plain text code examples into proper markdown code blocks
 */

type CodePattern = {
  pattern: RegExp;
  language: string;
  minLength: number;
  contextBefore?: number;
  maxLines?: number;
};

// Only auto-wrap clearly unfenced SQL — never wrap `class` (C++/Java/JS collide).
const CODE_PATTERNS: CodePattern[] = [
  {
    pattern: /(?:^|\n|\.\s+)(CREATE\s+(?:SCHEMA|TABLE|VIEW|INDEX|DATABASE)\s+[^;.]+;)/gim,
    language: "sql",
    minLength: 15,
    contextBefore: 2,
  },
  {
    pattern: /(?:^|\n|\.\s+)(ALTER\s+TABLE\s+[^;.]+;)/gim,
    language: "sql",
    minLength: 12,
    contextBefore: 2,
  },
  {
    pattern: /(?:^|\n|\.\s+)(DROP\s+(?:TABLE|SCHEMA|VIEW|INDEX)\s+[^;.]+(?:CASCADE)?;)/gim,
    language: "sql",
    minLength: 12,
    contextBefore: 2,
  },
  {
    pattern: /(?:^|\n|\.\s+)(SELECT\s+[^;.]+FROM\s+[^;.]+(?:WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT)?[^;.]*;)/gim,
    language: "sql",
    minLength: 15,
    contextBefore: 2,
  },
  {
    pattern: /(?:^|\n|\.\s+)(INSERT\s+INTO\s+[^;.]+(?:VALUES|SELECT)[^;.]+;)/gim,
    language: "sql",
    minLength: 15,
    contextBefore: 2,
  },
  {
    pattern: /(?:^|\n|\.\s+)(UPDATE\s+[^;.]+SET\s+[^;.]+(?:WHERE)?[^;.]*;)/gim,
    language: "sql",
    minLength: 15,
    contextBefore: 2,
  },
  {
    pattern: /(?:^|\n|\.\s+)(DELETE\s+FROM\s+[^;.]+(?:WHERE)?[^;.]*;)/gim,
    language: "sql",
    minLength: 12,
    contextBefore: 2,
  },
  {
    pattern: /(?:^|\n|\.\s+)(CREATE\s+TABLE\s+[^;]+\([^)]+\)[^;]*;)/gims,
    language: "sql",
    minLength: 30,
    contextBefore: 2,
  },
];

const FENCE_RE = /```([^\n`]*)\n([\s\S]*?)```/g;

function looksLikeCpp(code: string): boolean {
  return (
    /#include\s*[<"]/.test(code) ||
    /\b(?:std::|nullptr|size_t|reinterpret_cast|static_cast|dynamic_cast|::operator\s+new|::operator\s+delete)\b/.test(
      code,
    ) ||
    /\b(?:SOCKET|DWORD|HANDLE|WSA[A-Z][a-zA-Z]+|closesocket|htons|htonl|INADDR_ANY|SOCKADDR)\b/.test(
      code,
    ) ||
    /^\s*public\s*:/m.test(code) ||
    /^\s*private\s*:/m.test(code) ||
    /~\w+\s*\(/.test(code)
  );
}

/** Real programming fence langs — do not split these for Chinese comments. */
const TRUSTED_CODE_LANGS = new Set([
  "c",
  "cpp",
  "c++",
  "csharp",
  "cs",
  "java",
  "python",
  "py",
  "javascript",
  "js",
  "typescript",
  "ts",
  "go",
  "rust",
  "sql",
  "bash",
  "shell",
]);

function looksLikePython(code: string): boolean {
  return (
    /^\s*def\s+\w+\s*\(/m.test(code) ||
    /^\s*from\s+\w+\s+import\s+/m.test(code) ||
    /^\s*import\s+\w+/m.test(code) ||
    /\bself\./.test(code)
  );
}

function looksLikeJava(code: string): boolean {
  return (
    /\bpublic\s+class\b/.test(code) ||
    /\bSystem\.out\.println\b/.test(code) ||
    /\bimplements\s+\w+/.test(code)
  );
}

function looksLikeJs(code: string): boolean {
  return (
    /\b(?:const|let|var|=>|console\.log|require\(|module\.exports|export\s+(?:default|const|function))\b/.test(
      code,
    ) && !looksLikeCpp(code)
  );
}

function looksLikeCode(code: string): boolean {
  return (
    looksLikeCpp(code) ||
    looksLikePython(code) ||
    looksLikeJava(code) ||
    looksLikeJs(code) ||
    /\b(?:function\s+\w+\s*\(|console\.log|TypeError|typeof\s+)\b/.test(code)
  );
}

/** True when text contains prose / markdown (not pure source code). */
function looksLikeProse(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/^\s*#{1,6}\s/m.test(t)) return true;
  if (/^\s*\|.+\|\s*$/m.test(t)) return true;
  if (/^\s*---+\s*$/m.test(t)) return true;
  // Any dedicated prose line (Chinese sentence, heading, etc.)
  if (t.split("\n").some((line) => looksLikeProseLine(line))) return true;
  // Source files with Chinese comments are still code.
  if (looksLikeCode(t)) return false;
  const chars = t.replace(/\s/g, "");
  if (!chars.length) return false;
  const cjk = (chars.match(/[\u4e00-\u9fff]/g) || []).length;
  const cjkRatio = cjk / chars.length;
  if (cjkRatio >= 0.25) return true;
  return false;
}

function looksLikeProseLine(line: string): boolean {
  const t = line.trim();
  if (!t) return false;
  // Source comments (incl. Chinese) stay code — never treat as prose.
  if (/^\/\//.test(t) || /^\/\*/.test(t) || /^\*/.test(t) || /^#(?!#)\s*\w+/.test(t)) {
    return false;
  }
  if (/^#{1,6}\s/.test(t)) return true;
  if (/^\|.+\|/.test(t)) return true;
  if (/^---+$/.test(t)) return true;
  if (/^>\s/.test(t)) return true;
  // Code statement with trailing Chinese comment: `bind(...); // 绑定`
  if (
    /[{};]|#include|\b(?:if|for|while|return|else|switch|case|break|continue|sizeof|typedef|struct|class|public|private|protected)\b/.test(
      t,
    )
  ) {
    return false;
  }
  if (
    /[\u4e00-\u9fff]/.test(t) &&
    !/[{};]|function\s+\w+|const\s+\w+|let\s+\w+|var\s+\w+|def\s+\w+|#include|console\.|typeof\s*\(|=>/.test(
      t,
    )
  ) {
    return true;
  }
  return false;
}

function looksLikeCodeLine(line: string): boolean {
  const t = line.trim();
  if (!t || looksLikeProseLine(t)) return false;
  return (
    /^(?:function|const|let|var|class|def|import|from|public|private|protected|#include|console\.|return|if\s*\(|for\s*\(|while\s*\(|switch\s*\(|throw\s|try\s*\{|catch\s*\(|export\s|module\.|using\s|std::|typedef\b|template\s*<)/.test(
      t,
    ) ||
    /[{};]$/.test(t) ||
    /=>/.test(t) ||
    /^\s*\/\//.test(line) ||
    /^\s*#\w+/.test(line)
  );
}

/**
 * Split a mixed fence body into alternating prose (unfenced) and code (fenced) segments.
 */
function rebalanceMixedFenceBody(body: string, declaredLang: string): string {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  type Mode = "code" | "prose";
  let mode: Mode | null = null;
  const segments: Array<{ mode: Mode; lines: string[] }> = [];

  const pushLine = (next: Mode, line: string) => {
    if (!mode || mode !== next) {
      mode = next;
      segments.push({ mode: next, lines: [line] });
    } else {
      segments[segments.length - 1].lines.push(line);
    }
  };

  for (const line of lines) {
    if (!line.trim()) {
      if (mode) segments[segments.length - 1].lines.push(line);
      continue;
    }
    if (looksLikeProseLine(line)) pushLine("prose", line);
    else if (looksLikeCodeLine(line)) pushLine("code", line);
    else pushLine(mode || (looksLikeProse(line) ? "prose" : "code"), line);
  }

  if (segments.length <= 1) {
    const only = body.trim();
    if (looksLikeProse(only) && !looksLikeCode(only)) return `\n${only}\n`;
    const lang = inferCodeLanguage(only, declaredLang);
    return `\n\`\`\`${lang}\n${only}\n\`\`\`\n`;
  }

  return (
    "\n" +
    segments
      .map((seg) => {
        const text = seg.lines.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
        if (!text.trim()) return "";
        if (seg.mode === "prose") return `${text}\n`;
        const lang = inferCodeLanguage(text, declaredLang);
        return `\n\`\`\`${lang}\n${text}\n\`\`\`\n`;
      })
      .join("\n") +
    "\n"
  );
}

/** Infer a better fence language from code body when the tag is wrong/missing. */
const PRESERVED_FENCE_LANGS = new Set([
  "topc_inline_quiz",
  "topc_visual_explainer",
  "inline-quiz",
  "visual-explainer",
]);

export function inferCodeLanguage(code: string, declared?: string): string {
  const d = (declared || "").trim().toLowerCase();
  if (PRESERVED_FENCE_LANGS.has(d)) return d;
  if (looksLikeCpp(code)) return "cpp";
  if (looksLikePython(code)) return "python";
  if (looksLikeJava(code) && d !== "javascript" && d !== "typescript") return "java";
  if (looksLikeJs(code) || /\bfunction\s+\w+\s*\(/.test(code)) {
    if (d === "typescript" || /\binterface\s+\w+|:\s*\w+\s*[=;)]/.test(code)) {
      return "typescript";
    }
    return "javascript";
  }
  if (d && d !== "javascript") return d;
  if (d === "javascript" && looksLikeCpp(code)) return "cpp";
  return d || "text";
}

function mapPreferenceToFenceLang(pref?: string | null): string | null {
  if (!pref || pref === "auto") return null;
  const map: Record<string, string> = {
    c: "c",
    cpp: "cpp",
    python: "python",
    java: "java",
    javascript: "javascript",
    typescript: "typescript",
    go: "go",
    rust: "rust",
    csharp: "csharp",
    shell: "bash",
    sql: "sql",
  };
  return map[pref] || pref;
}

const FENCE_LANG_ALT =
  "javascript|typescript|js|ts|jsx|tsx|python|py|cpp|c\\+\\+|csharp|cs|java|go|rust|sql|bash|shell|text|plaintext";

/**
 * Fix "forgot to close fence before next opener" patterns WITHOUT merging prose
 * into a single code block (the old merge behavior caused text↔code swap).
 *
 * ```js
 * code1
 * prose...
 * ```javascript
 * code2
 * ```
 * → two fences + prose unwrapped from the first body when mixed.
 */
function collapseNestedFenceOpeners(content: string): string {
  const re = new RegExp(
    "```([^\\n`]*)\\n([\\s\\S]*?)```(" + FENCE_LANG_ALT + ")\\n([\\s\\S]*?)```",
    "gi",
  );
  return content.replace(
    re,
    (full, outerLang: string, head: string, innerLang: string, tail: string) => {
      // If head already has a fence closer, we matched two sequential fences
      // (the next opener's ``` was treated as a closer). Leave them alone.
      if (/(^|\n)```[ \t]*(\n|$)/.test(head)) {
        return full;
      }

      const headT = String(head).replace(/^\n+/, "").replace(/\n+$/, "");
      const tailT = String(tail).replace(/^\n+/, "").replace(/\n+$/, "");
      const declared1 = String(outerLang || "").trim();
      const declared2 = String(innerLang || "").trim();

      // Missing close before next opener — split mixed prose/code on each side.
      return `${rebalanceMixedFenceBody(headT, declared1)}${rebalanceMixedFenceBody(tailT, declared2)}`;
    },
  );
}

/** Wrap orphan "javascript\nfunction ..." left outside fences after a bad close. */
function wrapOrphanLanguagePrefixedCode(content: string): string {
  const langRe = new RegExp("^(" + FENCE_LANG_ALT + ")$", "i");
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const prev = out.length ? out[out.length - 1] : "";
    const prevIsFence = /^```/.test(prev.trim());
    if (
      !prevIsFence &&
      langRe.test(line.trim()) &&
      i + 1 < lines.length &&
      looksLikeCodeLine(lines[i + 1])
    ) {
      const lang = line.trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const cur = lines[i];
        if (/^```/.test(cur.trim()) || looksLikeProseLine(cur) || /^#{1,6}\s/.test(cur.trim())) {
          break;
        }
        if (!cur.trim() && codeLines.length > 0) {
          // blank: peek ahead — stop if next is prose
          const next = lines[i + 1];
          if (next && looksLikeProseLine(next)) break;
        }
        if (!cur.trim() || looksLikeCodeLine(cur) || /^\s*\/\//.test(cur) || /^\s*}/.test(cur)) {
          codeLines.push(cur);
          i += 1;
          continue;
        }
        break;
      }
      while (codeLines.length && !codeLines[codeLines.length - 1].trim()) codeLines.pop();
      if (codeLines.length) {
        out.push(
          `\`\`\`${inferCodeLanguage(codeLines.join("\n"), lang)}`,
          ...codeLines,
          "```",
        );
        continue;
      }
      out.push(line);
      continue;
    }
    out.push(line);
    i += 1;
  }
  return out.join("\n");
}

/**
 * Fence consecutive unfenced code lines (e.g. function ... console.log) sitting as paragraphs.
 */
function wrapUnfencedCodeRuns(content: string): string {
  const fenceRanges = collectFenceRanges(content);
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  // Map line start offsets
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }

  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const start = lineStarts[i];
    const end = start + lines[i].length;
    if (isInsideRanges(start, end, fenceRanges) || !looksLikeCodeLine(lines[i])) {
      out.push(lines[i]);
      i += 1;
      continue;
    }
    const codeLines: string[] = [];
    while (i < lines.length) {
      const s = lineStarts[i];
      const e = s + lines[i].length;
      if (isInsideRanges(s, e, fenceRanges)) break;
      const cur = lines[i];
      if (looksLikeCodeLine(cur) || (/^\s*}/.test(cur) && codeLines.length) || (/^\s*\/\//.test(cur) && codeLines.length)) {
        codeLines.push(cur);
        i += 1;
        continue;
      }
      if (!cur.trim() && codeLines.length) {
        const next = lines[i + 1];
        if (next && looksLikeCodeLine(next)) {
          codeLines.push(cur);
          i += 1;
          continue;
        }
      }
      break;
    }
    while (codeLines.length && !codeLines[codeLines.length - 1].trim()) {
      i -= 1;
      codeLines.pop();
    }
    if (codeLines.length >= 1 && looksLikeCode(codeLines.join("\n"))) {
      const lang = inferCodeLanguage(codeLines.join("\n"));
      out.push(`\`\`\`${lang}`, ...codeLines, "```");
    } else {
      out.push(...codeLines);
    }
  }
  return out.join("\n");
}

/**
 * Normalize existing fences: fix wrong language tags, unwrap prose fences,
 * split mixed text/code bodies.
 */
export function normalizeMarkdownCodeFences(
  content: string,
  preferredLanguage?: string | null,
): string {
  if (!content || typeof content !== "string") return content;

  const preferred = mapPreferenceToFenceLang(preferredLanguage);
  let next = collapseNestedFenceOpeners(content);

  next = next.replace(FENCE_RE, (_full, rawLang: string, body: string) => {
    const declared = String(rawLang || "").trim();
    const declaredKey = declared.toLowerCase();
    // Keep structured UI payloads (quiz / visual explainer) intact.
    if (PRESERVED_FENCE_LANGS.has(declaredKey)) {
      const kept = String(body || "").replace(/^\n+/, "").replace(/\n+$/, "");
      return `\n\`\`\`${declaredKey}\n${kept}\n\`\`\`\n`;
    }

    // Nested fences inside a body break rendering — strip inner fence markers.
    let cleaned = body
      .replace(/^```[^\n]*\n?/gm, "")
      .replace(/\n?```$/gm, "")
      .replace(/^```/gm, "")
      .replace(/```$/gm, "");

    cleaned = cleaned.replace(/^\n+/, "").replace(/\n+$/, "");

    // Prose-only fence → unwrap so headings/tables render normally.
    if (looksLikeProse(cleaned) && !looksLikeCode(cleaned)) {
      return `\n${cleaned}\n`;
    }

    // Mixed prose + code inside one fence → split.
    // Never split trusted programming fences (Chinese // comments are normal).
    const declaredTrusted = TRUSTED_CODE_LANGS.has(declaredKey);
    if (
      !declaredTrusted &&
      looksLikeProse(cleaned) &&
      looksLikeCode(cleaned)
    ) {
      return rebalanceMixedFenceBody(cleaned, declared || preferred || "");
    }

    let lang = inferCodeLanguage(cleaned, declared);

    // Never keep javascript/typescript tags on C/C++ bodies
    if (looksLikeCpp(cleaned)) {
      lang = preferred === "c" ? "c" : "cpp";
    } else if (preferred && looksLikeCode(cleaned)) {
      // Only apply path preference when body is actually code.
      if (preferred === "python" && looksLikePython(cleaned)) lang = "python";
      else if (
        (preferred === "javascript" || preferred === "typescript") &&
        looksLikeJs(cleaned)
      ) {
        lang = preferred;
      } else if (preferred === "cpp" || preferred === "c") {
        if (looksLikeCpp(cleaned)) lang = preferred;
      } else if (!declared || declared === "text" || declared === "plaintext") {
        lang = preferred;
      }
    }

    return `\n\`\`\`${lang}\n${cleaned}\n\`\`\`\n`;
  });

  next = wrapOrphanLanguagePrefixedCode(next);
  next = wrapUnfencedCodeRuns(next);
  return next;
}

function collectFenceRanges(content: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  const re = /```[\s\S]*?```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    ranges.push({ start: m.index, end: m.index + m[0].length });
  }
  return ranges;
}

function isInsideRanges(
  start: number,
  end: number,
  ranges: Array<{ start: number; end: number }>,
): boolean {
  return ranges.some((r) => start >= r.start && end <= r.end);
}

/**
 * Detects unfenced SQL snippets and converts them to markdown code blocks.
 * Skips anything already inside a fenced block.
 */
export function preprocessContentForCodeBlocks(content: string): string {
  if (!content || typeof content !== "string") {
    return content;
  }

  let processed = content;
  const processedRanges: Array<{ start: number; end: number }> = [];

  for (const codePattern of CODE_PATTERNS) {
    const fenceRanges = collectFenceRanges(processed);
    const matches = Array.from(processed.matchAll(codePattern.pattern));
    
    for (let i = matches.length - 1; i >= 0; i--) {
      const match = matches[i];
      if (!match || match.index === undefined) continue;

      const codeText = match[1] || match[0];
      let startIndex = match.index;
      const endIndex = startIndex + match[0].length;

      if (codePattern.contextBefore) {
        const beforeText = processed.substring(
          Math.max(0, startIndex - codePattern.contextBefore),
          startIndex,
        );
        if (beforeText.match(/[.\n]$/)) {
          startIndex = Math.max(0, startIndex - codePattern.contextBefore);
        }
      }

      if (codeText.length < codePattern.minLength) continue;

      if (isInsideRanges(startIndex, endIndex, fenceRanges)) continue;

      const overlaps = processedRanges.some(
        (range) =>
          (startIndex >= range.start && startIndex < range.end) ||
                 (endIndex > range.start && endIndex <= range.end) ||
          (startIndex < range.start && endIndex > range.end),
      );
      if (overlaps) continue;

      if (codePattern.maxLines) {
        const lines = codeText.split("\n").length;
        if (lines > codePattern.maxLines) continue;
      }

      let cleanCode = codeText.trim();
      cleanCode = cleanCode.replace(/^[(`"'`]/, "").replace(/[)`"'`]$/, "");
      cleanCode = cleanCode.replace(/^```[\w]*\n?/, "").replace(/\n?```$/, "");
      if (cleanCode.includes("```")) continue;

      const beforeMatch = processed.substring(Math.max(0, startIndex - 10), startIndex);
      const afterMatch = processed.substring(
        endIndex,
        Math.min(processed.length, endIndex + 10),
      );
      if (beforeMatch.includes("```") || afterMatch.includes("```")) continue;

      const beforeChar = startIndex > 0 ? processed[startIndex - 1] : "";
      const afterChar = endIndex < processed.length ? processed[endIndex] : "";
      const prefix = beforeChar && beforeChar !== "\n" && beforeChar !== " " ? " " : "";
      const suffix = afterChar && afterChar !== "\n" && afterChar !== " " ? " " : "";

      const codeBlock = `${prefix}\n\n\`\`\`${codePattern.language}\n${cleanCode}\n\`\`\`\n\n${suffix}`;
      processed =
        processed.substring(0, startIndex) + codeBlock + processed.substring(endIndex);
      processedRanges.push({
        start: startIndex,
        end: startIndex + codeBlock.length,
      });
    }
  }

  processed = processed.replace(/\n{4,}/g, "\n\n\n");
  return processed;
}

/**
 * Enhances markdown formatting with better structure.
 * Avoid mutating insides of fenced code blocks.
 */
/**
 * Protect GFM tables (and fences) from list/heading blank-line heuristics.
 * Otherwise `| --- |` separators look like list markers and a blank line is
 * inserted between separator and body — breaking the table so only thead
 * renders and body rows show as raw `| ... || ... |` text.
 */
function protectMarkdownTables(content: string): {
  text: string;
  tables: string[];
} {
  const tables: string[] = [];
  // Header row + separator + following pipe rows
  const text = content.replace(
    /(^|\n)(\|[^\n]+\|\s*\n\|[\s:|-]+\|\s*\n(?:\|[^\n]+\|\s*\n?)*)/g,
    (_m, lead: string, block: string) => {
      const token = `@@TABLE_${tables.length}@@`;
      tables.push(block.replace(/\s+$/, "") + "\n");
      return `${lead}${token}`;
    },
  );
  return { text, tables };
}

function isPipeRow(line: string): boolean {
  return /^\s*\|.+\|\s*$/.test(line);
}

function isSeparatorRow(line: string): boolean {
  if (!isPipeRow(line)) return false;
  const cells = line.split("|").map((c) => c.trim()).filter(Boolean);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function splitCollapsedPipeRows(line: string): string[] {
  // "| a | b || c | d |" → ["| a | b |", "| c | d |"]
  if (!line.includes("||")) return [line];
  const parts = line.split(/\|\|/g);
  if (parts.length < 2) return [line];
  const rows: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    let part = parts[i].trim();
    if (!part) continue;
    if (!part.startsWith("|")) part = `| ${part}`;
    if (!part.endsWith("|")) part = `${part} |`;
    rows.push(part.replace(/\s+/g, " ").replace(/\|\s*/g, "| ").replace(/\s*\|/g, " |").replace(/^\s+|\s+$/g, ""));
  }
  return rows.length ? rows : [line];
}

/** Repair common LLM table glitches before GFM parse. */
export function normalizeMarkdownTables(content: string): string {
  if (!content || typeof content !== "string") return content;

  const fences: string[] = [];
  let text = content.replace(/```[\s\S]*?```/g, (block) => {
    const token = `@@FENCE_${fences.length}@@`;
    fences.push(block);
    return token;
  });

  text = text.replace(/｜/g, "|");

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const expanded = splitCollapsedPipeRows(lines[i]);
    for (const row of expanded) out.push(row);
  }

  const final: string[] = [];
  for (let i = 0; i < out.length; i++) {
    const line = out[i];
    const prev = final[final.length - 1] || "";
    const next = out[i + 1] || "";

    // Blank line before table when prose immediately precedes header+sep/body
    if (
      isPipeRow(line) &&
      !isSeparatorRow(line) &&
      prev &&
      !isPipeRow(prev) &&
      prev.trim() !== "" &&
      (isSeparatorRow(next) || isPipeRow(next))
    ) {
      final.push("");
    }

    final.push(line);

    // Insert missing separator: header then data row (not already a sep)
    if (
      isPipeRow(line) &&
      !isSeparatorRow(line) &&
      isPipeRow(next) &&
      !isSeparatorRow(next) &&
      !isPipeRow(prev) // table start only
    ) {
      const cols = line.split("|").map((c) => c.trim()).filter(Boolean).length;
      if (cols >= 2) {
        final.push(`| ${Array.from({ length: cols }, () => "---").join(" | ")} |`);
      }
    }
  }

  text = final.join("\n");
  text = text.replace(/@@FENCE_(\d+)@@/g, (_m, idx) => fences[Number(idx)] || "");
  return text;
}

export function enhanceMarkdownFormatting(content: string): string {
  if (!content || typeof content !== "string") {
    return content;
  }

  const fences: string[] = [];
  let enhanced = content.replace(/```[\s\S]*?```/g, (block) => {
    const token = `@@FENCE_${fences.length}@@`;
    fences.push(block);
    return token;
  });

  const protectedTables = protectMarkdownTables(enhanced);
  enhanced = protectedTables.text;

  enhanced = enhanced.replace(/([^\n])\n(#{1,4}\s+)/g, "$1\n\n$2");
  enhanced = enhanced.replace(/(#{1,4}\s+[^\n]+)\n([^\n#@])/g, "$1\n\n$2");
  // Only treat "-", "*", "+" as list markers at line start (not table --- separators)
  enhanced = enhanced.replace(/(^|\n)([^\n]*)\n([*\-+]|\d+\.)\s/g, (match, lead, prev, marker) => {
    if (/^\s*\|/.test(prev) || /^\s*\|/.test(String(marker))) return match;
    if (/^\s*$/.test(prev)) return match;
    return `${lead}${prev}\n\n${marker} `;
  });
  enhanced = enhanced.replace(
    /(^|\n)([*\-+]|\d+\.)\s[^\n]+\n([^\n*\-+\d@|])/g,
    (match, lead, _listMarker, after) => {
      if (!String(after).match(/^[*\-+\d]/)) {
        return `${lead}${match.slice(lead.length).replace(/\n([^\n*\-+\d@|])/, "\n\n$1")}`;
    }
    return match;
    },
  );
  enhanced = enhanced.replace(/\n{4,}/g, "\n\n\n");

  enhanced = enhanced.replace(/@@TABLE_(\d+)@@/g, (_m, idx) => protectedTables.tables[Number(idx)] || "");
  enhanced = enhanced.replace(/@@FENCE_(\d+)@@/g, (_m, idx) => fences[Number(idx)] || "");
  return enhanced;
}

/**
 * Preprocesses custom markdown blocks (:::block-type)
 */
function escapeForHtmlText(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Extract a balanced `{...}` JSON object starting at `from` (must point at `{`). */
function extractBalancedJsonObject(src: string, from: number): string | null {
  if (from < 0 || from >= src.length || src[from] !== "{") return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(from, i + 1);
    }
  }
  return null; // truncated / unbalanced
}

function isValidInlineQuizJson(raw: string): boolean {
  try {
    const data = JSON.parse(raw);
    return !!data && typeof data.prompt === "string" && data.prompt.length > 0;
  } catch {
    return false;
  }
}

/**
 * Normalize :::inline-quiz blocks (multiline, same-line JSON, missing closing :::).
 * Incomplete / truncated quiz JSON is dropped so raw garbage never shows in the article.
 */
export function normalizeInlineQuizBlocks(content: string): string {
  if (!content || !content.includes("inline-quiz")) return content;

  let out = "";
  let i = 0;
  const marker = /:::\s*inline-quiz\b/gi;

  while (i < content.length) {
    marker.lastIndex = i;
    const m = marker.exec(content);
    if (!m) {
      out += content.slice(i);
      break;
    }

    out += content.slice(i, m.index);
    let cursor = m.index + m[0].length;
    // optional whitespace / newline after marker
    while (cursor < content.length && /[ \t\r\n]/.test(content[cursor])) cursor += 1;

    const jsonStart = content.indexOf("{", cursor);
    // Allow a small gap (spaces) before JSON; otherwise treat as broken and skip to EOL-ish
    if (jsonStart < 0 || jsonStart - cursor > 8) {
      // Skip until closing ::: or end of paragraph
      const close = content.indexOf(":::", cursor);
      i = close >= 0 ? close + 3 : content.length;
      continue;
    }

    const json = extractBalancedJsonObject(content, jsonStart);
    if (!json || !isValidInlineQuizJson(json)) {
      // Drop truncated quiz: advance past broken region (to ::: or EOF)
      const close = content.indexOf(":::", jsonStart);
      i = close >= 0 ? close + 3 : content.length;
      continue;
    }

    let after = jsonStart + json.length;
    while (after < content.length && /[ \t\r\n]/.test(content[after])) after += 1;
    if (content.slice(after, after + 3) === ":::") after += 3;

    out += `\n\n\`\`\`topc_inline_quiz\n${json}\n\`\`\`\n\n`;
    i = after;
  }

  return out;
}

export function preprocessCustomBlocks(content: string): string {
  if (!content || typeof content !== "string") {
    return content;
  }

  // Quizzes first (tolerant); then other ::: blocks with classic fence form.
  const next = normalizeInlineQuizBlocks(content);

  const blockPattern =
    /^:::\s*(key-idea|checkpoint|deep-dive|summary|visual-explainer)[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*:::[ \t]*$/gm;
  return next.replace(blockPattern, (_match, blockType, blockContent) => {
    const trimmedContent = String(blockContent).trim();
    if (blockType === "visual-explainer") {
      return `\n\n\`\`\`topc_visual_explainer\n${trimmedContent}\n\`\`\`\n\n`;
    }
    const safe = trimmedContent;
    return `\n<div data-custom-block="${blockType}">${safe}</div>\n`;
  });
}

/**
 * Light LaTeX hygiene so KaTeX can render common LLM mistakes
 * (unescaped set braces after ∈ / ⊂, etc.). Skips fenced code.
 */
export function normalizeLatexMath(content: string): string {
  if (!content || typeof content !== "string") return content;

  const fences: string[] = [];
  let text = content.replace(/```[\s\S]*?```/g, (block) => {
    const token = `@@FENCE_${fences.length}@@`;
    fences.push(block);
    return token;
  });

  // \in {0,1} → \in \{0,1\}  (and ⊂ / ⊆ / ⊇ / ∉)
  text = text.replace(
    /(\\(?:in|notin|subset|subseteq|supset|supseteq|subsetneq)\s*)\{([^{}]+)\}/g,
    (_m, op: string, inner: string) => `${op}\\{${inner}\\}`,
  );

  text = text.replace(/@@FENCE_(\d+)@@/g, (_m, idx) => fences[Number(idx)] || "");
  return text;
}

/**
 * Main preprocessing function
 */
export function preprocessContent(
  content: string,
  options?: { codeLanguage?: string | null },
): string {
  if (!content || typeof content !== "string") {
    return content;
  }

  let processed = preprocessCustomBlocks(content);
  // Fix wrong fence languages / nested fences BEFORE any auto-wrap
  processed = normalizeMarkdownCodeFences(processed, options?.codeLanguage);
  processed = preprocessContentForCodeBlocks(processed);
  // Normalize again in case SQL wrap introduced anything odd
  processed = normalizeMarkdownCodeFences(processed, options?.codeLanguage);
  processed = normalizeMarkdownTables(processed);
  processed = normalizeLatexMath(processed);
  processed = enhanceMarkdownFormatting(processed);

  return processed;
}
