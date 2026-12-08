import React from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { atomDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import remarkGfm from "remark-gfm";
import SafeReactMarkdown from "@/components/ui/SafeReactMarkdown";

function prismLang(language: string): string {
  const l = (language || "").toLowerCase();
  if (l === "c++") return "cpp";
  if (l === "c") return "c";
  if (l === "py") return "python";
  if (l === "js" || l === "javascript") return "javascript";
  if (l === "ts" || l === "typescript") return "typescript";
  if (l === "csharp" || l === "cs" || l === "c#") return "csharp";
  return l || "text";
}

const components = {
  p: ({ children }: any) => (
    <p className="my-2.5 text-base font-medium text-slate-950 leading-[1.7] last:mb-0 first:mt-0">
      {children}
    </p>
  ),
  ul: ({ children }: any) => (
    <ul className="my-2.5 list-disc pl-5 text-base text-slate-950 space-y-1.5 leading-[1.7]">
      {children}
    </ul>
  ),
  ol: ({ children }: any) => (
    <ol className="my-2.5 list-decimal pl-5 text-base text-slate-950 space-y-1.5 leading-[1.7]">
      {children}
    </ol>
  ),
  li: ({ children }: any) => <li className="leading-[1.7]">{children}</li>,
  strong: ({ children }: any) => (
    <strong className="font-semibold text-black">{children}</strong>
  ),
  em: ({ children }: any) => <em className="italic text-slate-900">{children}</em>,
  a: ({ href, children }: any) => (
    <a href={href} className="text-brand-primary underline underline-offset-2" target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  code: ({ inline, className, children, ...props }: any) => {
    const match = /language-([\w-+#]+)/.exec(className || "");
    const raw = String(children ?? "").replace(/\n$/, "");
    if (!inline && (match || raw.includes("\n"))) {
      const language = match?.[1] || "text";
      return (
        <div className="relative my-3 overflow-hidden rounded-xl border border-slate-700 shadow-md bg-gray-950">
          {language && language !== "text" && language !== "plaintext" && (
            <div className="absolute top-0 right-0 z-10 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider text-white bg-brand-purple/90 rounded-bl-lg">
              {language === "c++" ? "cpp" : language}
            </div>
          )}
          <SyntaxHighlighter
            style={atomDark}
            language={prismLang(language)}
            PreTag="div"
            customStyle={{
              margin: 0,
              padding: "1.05rem 1.15rem",
              background: "transparent",
              fontSize: "0.95rem",
              lineHeight: "1.7",
            }}
            showLineNumbers={raw.split("\n").length > 5}
            wrapLines={false}
            {...props}
          >
            {raw}
          </SyntaxHighlighter>
        </div>
      );
    }
    return (
      <code
        className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[0.92em] text-slate-950"
        {...props}
      >
        {children}
      </code>
    );
  },
  pre: ({ children }: any) => <>{children}</>,
};

type Props = {
  children: string;
  className?: string;
};

/** Markdown for assessment prompts — code fences highlighted, no article extras. */
export function AssessmentPromptMarkdown({ children, className }: Props) {
  const text = String(children || "").trim() || "（题目）";
  return (
    <div className={className}>
      <SafeReactMarkdown remarkPlugins={[remarkGfm]} components={components as any}>
        {text}
      </SafeReactMarkdown>
    </div>
  );
}

export default AssessmentPromptMarkdown;
