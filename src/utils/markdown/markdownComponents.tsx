import React from "react";
import { Prism as SyntaxHighlighter } from "react-syntax-highlighter";
import { atomDark } from "react-syntax-highlighter/dist/esm/styles/prism";
import { processTextWithQuestions } from "./textProcessors";
import { KeyIdeaCard } from "@/components/content/blocks/KeyIdeaCard";
import { CheckpointCard } from "@/components/content/blocks/CheckpointCard";
import { DeepDiveAccordion } from "@/components/content/blocks/DeepDiveAccordion";
import { SummaryBullets } from "@/components/content/blocks/SummaryBullets";
import { InlineQuizCard } from "@/components/content/blocks/InlineQuizCard";
import { VisualExplainerCard } from "@/components/content/blocks/VisualExplainerCard";
import { RunnableCodeBlock } from "@/components/content/blocks/RunnableCodeBlock";
import { BookgraphAuthImage } from "@/components/content/blocks/BookgraphAuthImage";
import { ResizableContentImage } from "@/components/content/blocks/ResizableContentImage";
import { isCodeSandboxEnabled } from "@/utils/features/borrowFlags";
import { isArticleRunnable } from "@/utils/sandbox/runCode";

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"');
}

const BOOKGRAPH_IMG_RE =
  /(?:^|\/)(?:study-api\/)?bookgraph\/books\/([0-9a-f-]{36})\/images\/([0-9a-f-]{36})/i;
const API_BOOKS_IMG_RE =
  /\/api\/books\/([0-9a-f-]{36})\/images\/([0-9a-f-]{36})/i;
const SHARE_IMG_RE =
  /(?:^|\/)study-api\/share\/(?:articles|tutorials)\/([^/]+)\/images\/([0-9a-f-]{36})\/([0-9a-f-]{36})/i;
const FIG_SCHEME_RE =
  /^bookgraph-fig:\/\/([0-9a-f-]{36})\/([0-9a-f-]{36})/i;

/** True for private BFF or public share figure URLs. */
export function isBookgraphImageSrc(src?: string | null): boolean {
  const value = String(src || "").trim();
  if (!value) return false;
  return (
    BOOKGRAPH_IMG_RE.test(value) ||
    API_BOOKS_IMG_RE.test(value) ||
    SHARE_IMG_RE.test(value) ||
    FIG_SCHEME_RE.test(value)
  );
}

/**
 * Rewrite BookGraph figure URLs to study-api BFF path.
 * When ``shareToken`` is set, rewrite to the public share image proxy
 * so anonymous readers can load textbook figures.
 */
export function resolveBookgraphImageSrc(
  src?: string | null,
  shareToken?: string | null,
): string | undefined {
  if (!src) return src ?? undefined;
  const value = String(src).trim();
  if (!value) return undefined;

  const shareHit = value.match(SHARE_IMG_RE);
  if (shareHit) {
    const tok = (shareToken || shareHit[1] || "").trim();
    return `/study-api/share/tutorials/${tok}/images/${shareHit[2]}/${shareHit[3]}`;
  }

  let bookId = "";
  let blockId = "";
  const studyMatch = value.match(BOOKGRAPH_IMG_RE);
  if (studyMatch) {
    bookId = studyMatch[1];
    blockId = studyMatch[2];
  } else {
    const apiMatch = value.match(API_BOOKS_IMG_RE);
    if (apiMatch) {
      bookId = apiMatch[1];
      blockId = apiMatch[2];
    } else {
      const figMatch = value.match(FIG_SCHEME_RE);
      if (figMatch) {
        bookId = figMatch[1];
        blockId = figMatch[2];
      }
    }
  }

  if (bookId && blockId) {
    const tok = (shareToken || "").trim();
    if (tok) {
      return `/study-api/share/tutorials/${tok}/images/${bookId}/${blockId}`;
    }
    return `/study-api/bookgraph/books/${bookId}/images/${blockId}`;
  }
  return value;
}


export const getMarkdownComponents = (
  topic?: string,
  onInsightRequest?: (question: string) => void,
  concepts?: any[],
  onConceptClick?: (concept: string) => void,
  blockContext?: {
    stepTitle?: string;
    stepId?: string;
    pathId?: string;
    baseContent?: string;
    onContentUpdated?: (newContent: string) => void;
    /** Public share token — figure URLs go through unauthenticated proxy. */
    shareToken?: string | null;
  },
) => {
  const shareToken = blockContext?.shareToken || null;
  return {
    h1: ({ node, ...props }) => (
      <h1 className="text-3xl font-bold mt-8 mb-6 text-gradient-purple border-b pb-3 border-brand-purple/20" {...props} />
    ),
    h2: ({ node, children, ...props }: any) => {
      const title = typeof children === 'string' ? children : 
                   Array.isArray(children) ? children.join('') : '';
      const id = `section-${title.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')}`;
      return (
        <h2 id={id} className="text-2xl font-bold mt-8 mb-5 text-brand-purple" {...props}>
          {children}
        </h2>
      );
    },
    h3: ({ node, children, ...props }: any) => {
      const title = typeof children === 'string' ? children : 
                   Array.isArray(children) ? children.join('') : '';
      const id = `section-${title.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')}`;
      return (
        <h3 id={id} className="text-xl font-semibold mt-7 mb-4 text-brand-purple/90" {...props}>
          {children}
        </h3>
      );
    },
    h4: ({ node, ...props }) => (
      <h4 className="text-lg font-semibold mt-6 mb-3 text-brand-purple/80" {...props} />
    ),
    p: ({ node, children, ...props }) => {
      // Process paragraph content for questions if needed
      if (topic && onInsightRequest) {
        let processedContent: React.ReactNode = children;

        // Check if we have a string to process
        if (typeof children === 'string') {
          // Process for questions
          processedContent = processTextWithQuestions(children, topic, onInsightRequest);
        }

        return (
          <p className="my-5 text-pretty relative group article-body" {...props}>
            {processedContent}
          </p>
        );
      }
      return <p className="my-5 text-pretty relative group article-body" {...props}>{children}</p>;
    },
    ul: ({ node, ...props }) => (
      <ul className="my-6 pl-6 space-y-3 list-disc" {...props} />
    ),
    ol: ({ node, ...props }) => (
      <ol className="my-6 pl-6 space-y-3 list-decimal" {...props} />
    ),
    li: ({ node, children, ordered, ...props }) => {
      return <li className="pl-2 mb-2 article-body" {...props}>{children}</li>;
    },
    blockquote: ({ node, ...props }) => (
      <blockquote className="border-l-4 border-brand-purple pl-6 py-3 my-6 bg-brand-purple/5 italic rounded-r-lg" {...props} />
    ),
    pre: ({ node, children, ...props }) => {
      const kids = React.Children.toArray(children);

      // code→InlineQuizCard/VisualExplainerCard/RunnableCodeBlock already resolved — don't wrap
      if (
        kids.length === 1 &&
        React.isValidElement(kids[0]) &&
        (kids[0].type === InlineQuizCard ||
          kids[0].type === VisualExplainerCard ||
          kids[0].type === RunnableCodeBlock)
      ) {
        return <>{kids[0]}</>;
      }

      // Fallback: language from hast node (when child type isn't string "code")
      const hastCode = Array.isArray(node?.children)
        ? node.children.find((c: any) => c?.tagName === "code")
        : null;
      const hastClass = Array.isArray(hastCode?.properties?.className)
        ? hastCode.properties.className.join(" ")
        : String(hastCode?.properties?.className || "");
      const hastLang =
        /language-([\w-]+)/.exec(hastClass)?.[1]?.toLowerCase() || "";
      const hastText = Array.isArray(hastCode?.children)
        ? hastCode.children.map((c: any) => c?.value || "").join("")
        : "";

      if (hastLang === "topc_inline_quiz" || hastLang === "inline-quiz") {
        return (
          <InlineQuizCard
            raw={hastText.replace(/\n$/, "")}
            context={{
              pathId: blockContext?.pathId,
              stepId: blockContext?.stepId,
              stepTitle: blockContext?.stepTitle,
              topic,
            }}
          />
        );
      }
      if (hastLang === "topc_visual_explainer" || hastLang === "visual-explainer") {
        return (
          <VisualExplainerCard
            raw={hastText.replace(/\n$/, "")}
            topic={topic}
            stepTitle={blockContext?.stepTitle}
            stepId={blockContext?.stepId}
            pathId={blockContext?.pathId}
            baseContent={blockContext?.baseContent}
            onContentUpdated={blockContext?.onContentUpdated}
          />
        );
      }

      const codeElement = kids.find((child: any) => {
        if (!React.isValidElement(child)) return false;
        if (child.type === "code") return true;
        const cls = String((child.props as any)?.className || "");
        return /language-/.test(cls);
      }) as any;

      if (codeElement) {
        const className = codeElement.props?.className || "";
        const match = /language-([\w-]+)/.exec(className);
        const code = String(codeElement.props?.children || "").replace(/\n$/, "");
        const language = (match?.[1] || "text").toLowerCase();

        if (language === "topc_inline_quiz" || language === "inline-quiz") {
          return (
            <InlineQuizCard
              raw={code}
              context={{
                pathId: blockContext?.pathId,
                stepId: blockContext?.stepId,
                stepTitle: blockContext?.stepTitle,
                topic,
              }}
            />
          );
        }
        if (language === "topc_visual_explainer" || language === "visual-explainer") {
          return (
            <VisualExplainerCard
              raw={code}
              topic={topic}
              stepTitle={blockContext?.stepTitle}
              stepId={blockContext?.stepId}
              pathId={blockContext?.pathId}
              baseContent={blockContext?.baseContent}
              onContentUpdated={blockContext?.onContentUpdated}
            />
          );
        }

        if (isCodeSandboxEnabled() && isArticleRunnable(language, code)) {
          return (
            <RunnableCodeBlock
              key={`${language}:${code.slice(0, 48)}`}
              code={code}
              language={language}
            />
          );
        }

        const langLabel = language === "c++" ? "cpp" : language;
        return (
          <div
            className="relative my-8 group article-code-block"
            data-article-code-block="1"
            data-code-lang={langLabel || "text"}
            data-code-source={code}
          >
            {language && language !== "text" && language !== "plaintext" && (
              <div className="absolute top-0 right-0 z-10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white bg-brand-purple/90 rounded-tl-lg rounded-br-lg">
                {langLabel}
              </div>
            )}
            <div className="relative overflow-hidden rounded-xl border border-brand-purple/20 shadow-xl bg-gray-900">
              <div className="absolute inset-0 bg-gradient-to-br from-brand-purple/5 via-transparent to-brand-pink/5 pointer-events-none" />
              <SyntaxHighlighter
                style={atomDark}
                language={
                  language === "c++"
                    ? "cpp"
                    : language === "c"
                      ? "c"
                      : language || "text"
                }
                PreTag="div"
                customStyle={{
                  margin: 0,
                  padding: "1.5rem",
                  background: "transparent",
                  fontSize: "0.95rem",
                  lineHeight: "1.7",
                }}
                showLineNumbers={code.split("\n").length > 5}
                wrapLines={false}
                {...props}
              >
                {code}
              </SyntaxHighlighter>
            </div>
          </div>
        );
      }

      return (
        <pre className="my-6 p-4 bg-gray-100 rounded-lg overflow-x-auto" {...props}>
          {children}
        </pre>
      );
    },
    code: ({ node, inline, className, children, ...props }) => {
      const match = /language-([\w-]+)/.exec(className || "");
      const language = (match?.[1] || "").toLowerCase();
      const raw = String(children).replace(/\n$/, "");

      // Fenced quiz / visual — handle here so we never fall into SyntaxHighlighter
      if (!inline && (language === "topc_inline_quiz" || language === "inline-quiz")) {
        return (
          <InlineQuizCard
            raw={raw}
            context={{
              pathId: blockContext?.pathId,
              stepId: blockContext?.stepId,
              stepTitle: blockContext?.stepTitle,
              topic,
            }}
          />
        );
      }
      if (
        !inline &&
        (language === "topc_visual_explainer" || language === "visual-explainer")
      ) {
        return (
          <VisualExplainerCard
            raw={raw}
            topic={topic}
            stepTitle={blockContext?.stepTitle}
            stepId={blockContext?.stepId}
            pathId={blockContext?.pathId}
            baseContent={blockContext?.baseContent}
            onContentUpdated={blockContext?.onContentUpdated}
          />
        );
      }

      if (inline) {
        return (
          <code
            className="px-2 py-1 rounded-md bg-brand-purple/10 font-mono text-brand-pink text-sm border border-brand-purple/20"
            {...props}
          >
            {children}
          </code>
        );
      }

      return (
        <code className={className} {...props}>
          {children}
        </code>
      );
    },
    a: ({ node, children, href, ...props }) => {
      // Check if this is an "Explore Further" link (starts with #)
      if (href?.startsWith('#') && onInsightRequest) {
        const questionText = typeof children === 'string' ? children :
                           Array.isArray(children) ? children.join('') : '';
        return (
          <button
            onClick={(e) => {
              e.preventDefault();
              onInsightRequest(questionText);
            }}
            className="text-brand-purple hover:text-brand-pink underline transition-colors cursor-pointer text-left"
            {...props}
          >
            {children}
          </button>
        );
      }
      return <a href={href} className="text-brand-purple hover:text-brand-pink underline transition-colors" {...props}>{children}</a>;
    },
    img: ({ node, src, alt, ...props }: any) => {
      const resolved = resolveBookgraphImageSrc(src, shareToken) || src;
      const caption = typeof alt === "string" && alt.trim() && !alt.startsWith("http")
        ? alt.trim()
        : "";
      const looksBookgraph = isBookgraphImageSrc(resolved);
      // Hide invented/empty textbook image refs (e.g. ![图]() or ![图](教材图1-13)).
      if (!resolved || (!looksBookgraph && !/^https?:\/\//i.test(String(resolved)))) {
        return caption ? (
          <p className="my-3 text-sm text-muted-foreground text-center">{caption}</p>
        ) : null;
      }
      // BookGraph BFF requires Bearer; share proxy is public. Native <img> cannot
      // send Authorization, so always fetch via BookgraphAuthImage for figures.
      const imgClass =
        "block h-auto w-full rounded-md border border-gray-200 object-contain shadow-sm";
      if (looksBookgraph) {
        return (
          <BookgraphAuthImage
            src={String(resolved)}
            alt={alt || caption || "教材插图"}
            caption={caption}
            className={imgClass}
          />
        );
      }
      return (
        <ResizableContentImage
          src={String(resolved)}
          alt={alt || caption || "教材插图"}
          caption={caption}
          className={imgClass}
          imgProps={{ loading: "lazy", ...props }}
        />
      );
    },
    hr: ({ node, ...props }) => (
      <hr className="my-8 border-t-2 border-brand-purple/20 rounded-full" {...props} />
    ),
    table: ({ node, children, ...props }: any) => (
      <div className="my-6 overflow-x-auto rounded-lg border border-gray-200 shadow-sm">
        <table className="min-w-full divide-y divide-gray-200" {...props}>
          {children}
        </table>
      </div>
    ),
    thead: ({ node, children, ...props }: any) => (
      <thead className="bg-brand-purple/10" {...props}>
        {children}
      </thead>
    ),
    th: ({ node, children, isHeader, ...props }: any) => (
      <th
        className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-brand-purple"
        {...props}
      >
        {children}
      </th>
    ),
    td: ({ node, children, isHeader, ...props }: any) => (
      <td className="px-4 py-3 text-sm border-t border-gray-100 align-top" {...props}>
        {children}
      </td>
    ),
    tbody: ({ node, children, ...props }: any) => (
      <tbody className="bg-white" {...props}>
        {children}
      </tbody>
    ),
    tr: ({ node, children, ...props }: any) => (
      <tr className="hover:bg-gray-50/80" {...props}>
        {children}
      </tr>
    ),
    div: ({ node, children, ...props }: any) => {
      // Handle custom blocks with data-custom-block attribute
      const blockType =
        node?.properties?.['data-custom-block'] ||
        node?.properties?.dataCustomBlock ||
        props?.['data-custom-block'] ||
        props?.dataCustomBlock;
      
      if (blockType) {
        // Extract raw markdown content from AST node children
        // This preserves markdown syntax before it's converted to React elements
        let content: string = '';
        
        if (node?.children && Array.isArray(node.children)) {
          // Extract raw markdown content from AST children
          // This preserves markdown syntax like **bold** before it's converted
          const extractFromAST = (astChildren: any[]): string => {
            return astChildren.map((child: any) => {
              if (child.type === 'text') {
                // Text nodes contain the raw markdown
                return child.value || '';
              }
              if (child.type === 'element') {
                // For HTML elements, reconstruct markdown syntax
                const tagName = child.tagName || '';
                const innerContent = child.children ? extractFromAST(child.children) : '';
                
                // Reconstruct common markdown patterns
                if (tagName === 'strong' || tagName === 'b') {
                  return `**${innerContent}**`;
                }
                if (tagName === 'em' || tagName === 'i') {
                  return `*${innerContent}*`;
                }
                if (tagName === 'code') {
                  return `\`${innerContent}\``;
                }
                if (tagName === 'p') {
                  return innerContent;
                }
                // For other elements, just return inner content
                return innerContent;
              }
              return '';
            }).join('');
          };
          content = extractFromAST(node.children).trim();
        } else if (typeof children === 'string') {
          content = children;
        } else if (Array.isArray(children)) {
          // Fallback: extract text from React children
          const extractText = (child: any): string => {
            if (typeof child === 'string') return child;
            if (typeof child === 'number') return String(child);
            if (React.isValidElement(child)) {
              if (child.props?.children) {
                return extractText(child.props.children);
              }
            }
            return '';
          };
          content = children.map(extractText).join('').trim();
        } else if (children) {
          content = String(children).trim();
        }

        // Render appropriate block component with markdown content
        switch (blockType) {
          case 'key-idea':
            return <KeyIdeaCard>{content}</KeyIdeaCard>;
          case 'checkpoint':
            return <CheckpointCard>{content}</CheckpointCard>;
          case 'deep-dive':
            return <DeepDiveAccordion>{content}</DeepDiveAccordion>;
          case 'summary':
            return <SummaryBullets>{content}</SummaryBullets>;
          case 'inline-quiz':
            return (
              <InlineQuizCard
                raw={decodeHtmlEntities(content)}
                context={{
                  pathId: blockContext?.pathId,
                  stepId: blockContext?.stepId,
                  stepTitle: blockContext?.stepTitle,
                  topic,
                }}
              />
            );
          case 'visual-explainer':
            return (
              <VisualExplainerCard
                raw={decodeHtmlEntities(content)}
                topic={topic}
                stepTitle={blockContext?.stepTitle}
                stepId={blockContext?.stepId}
                pathId={blockContext?.pathId}
                baseContent={blockContext?.baseContent}
                onContentUpdated={blockContext?.onContentUpdated}
              />
            );
          default:
            return <div {...props}>{children}</div>;
        }
      }
      
      // Default div rendering
      return <div {...props}>{children}</div>;
    },
  };
};
