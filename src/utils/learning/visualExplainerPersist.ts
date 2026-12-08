import type { VisualScript } from "@/utils/learning/visualScene";

const BLOCK_RE = /:::visual-explainer[ \t]*\r?\n[\s\S]*?\r?\n[ \t]*:::[ \t]*(?:\r?\n|$)/g;

/** Embed or replace a :::visual-explainer JSON block in step markdown. */
export function upsertVisualExplainerBlock(
  content: string,
  script: VisualScript,
): string {
  const payload = {
    status: "ready",
    format: "walkthrough" as const,
    title: script.title,
    script,
    sources: script.sources || [],
  };
  const block = `:::visual-explainer\n${JSON.stringify(payload, null, 2)}\n:::\n`;
  const base = String(content || "");
  if (BLOCK_RE.test(base)) {
    BLOCK_RE.lastIndex = 0;
    return base.replace(BLOCK_RE, block);
  }
  return `${base.trimEnd()}\n\n${block}`;
}

/** Strip any visual-explainer fence (legacy HTML or script). */
export function stripVisualExplainerBlock(content: string): string {
  BLOCK_RE.lastIndex = 0;
  return String(content || "").replace(BLOCK_RE, "").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
