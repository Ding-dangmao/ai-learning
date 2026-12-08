import React, { useMemo, useState } from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { atomDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { Copy, Check, Play, RotateCcw, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { isArticleRunnable, runCode, type RunResult } from "@/utils/sandbox/runCode";

interface RunnableCodeBlockProps {
  code: string;
  language: string;
  className?: string;
}

function prismLang(language: string): string {
  const l = language.toLowerCase();
  if (l === "c++") return "cpp";
  if (l === "c") return "c";
  if (l === "py") return "python";
  if (l === "js" || l === "javascript") return "javascript";
  if (l === "ts" || l === "typescript") return "typescript";
  return l || "text";
}

export const RunnableCodeBlock: React.FC<RunnableCodeBlockProps> = ({
  code: initialCode,
  language,
  className,
}) => {
  const [draft, setDraft] = useState(initialCode);
  const [editing, setEditing] = useState(false);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);

  const runnable = useMemo(
    () => isArticleRunnable(language, draft),
    [language, draft],
  );

  const label =
    language === "c++" ? "cpp" : language === "py" ? "python" : language;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  }

  function handleReset() {
    setDraft(initialCode);
    setResult(null);
    setEditing(false);
  }

  async function handleRun() {
    if (!runnable || running) return;
    setRunning(true);
    setResult(null);
    try {
      setResult(await runCode(language, draft));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div
      className={cn("relative my-8 group article-code-block", className)}
      data-article-code-block="1"
      data-code-lang={label || language || "text"}
      data-code-source={draft}
    >
      <div className="flex items-center justify-between gap-2 mb-0 rounded-t-xl border border-b-0 border-brand-purple/20 bg-gray-900 px-3 py-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-white/80">
          {label && label !== "text" && label !== "plaintext" ? label : "code"}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-white/80 hover:bg-white/10 hover:text-white"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "已复制" : "复制"}
          </button>
          {!editing ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-white/80 hover:bg-white/10 hover:text-white"
            >
              编辑
            </button>
          ) : (
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-white/80 hover:bg-white/10 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置
            </button>
          )}
          {runnable && (
            <button
              type="button"
              onClick={handleRun}
              disabled={running}
              className="inline-flex items-center gap-1 rounded-md bg-brand-purple/90 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-purple disabled:opacity-60"
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {running ? "运行中…" : "运行"}
            </button>
          )}
        </div>
      </div>

      <div className="relative overflow-hidden rounded-b-xl border border-brand-purple/20 shadow-xl bg-gray-900">
        <div className="absolute inset-0 bg-gradient-to-br from-brand-purple/5 via-transparent to-brand-pink/5 pointer-events-none" />
        {editing ? (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="relative z-10 w-full min-h-[160px] resize-y bg-transparent p-6 font-mono text-[0.95rem] leading-[1.7] text-gray-100 outline-none"
          />
        ) : (
          <SyntaxHighlighter
            style={atomDark}
            language={prismLang(language)}
            PreTag="div"
            customStyle={{
              margin: 0,
              padding: "1.5rem",
              background: "transparent",
              fontSize: "0.95rem",
              lineHeight: "1.7",
            }}
            showLineNumbers={draft.split("\n").length > 5}
            wrapLines={false}
          >
            {draft}
          </SyntaxHighlighter>
        )}
      </div>

      {result && (
        <div
          className={cn(
            "mt-2 rounded-lg border px-3 py-2 font-mono text-sm whitespace-pre-wrap",
            result.ok
              ? "border-emerald-500/30 bg-emerald-50 text-emerald-900"
              : "border-rose-500/30 bg-rose-50 text-rose-900",
          )}
        >
          <div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-sans opacity-80">
            <span>{result.ok ? "成功" : "失败"}</span>
            <span>· {result.status}</span>
            {result.time != null && <span>· {result.time}s</span>}
            {result.engine && <span>· {result.engine}</span>}
          </div>
          {result.stdout ? <div>{result.stdout}</div> : null}
          {result.stderr ? (
            <div className={result.stdout ? "mt-2 opacity-90" : undefined}>
              {result.stderr}
            </div>
          ) : null}
          {!result.stdout && !result.stderr ? (
            <div className="opacity-60">（无输出）</div>
          ) : null}
        </div>
      )}
    </div>
  );
};
