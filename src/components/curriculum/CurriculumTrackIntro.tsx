import { useMemo } from "react";
import {
  BookOpen,
  Compass,
  Layers,
  ListTree,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type ParsedNodeIntro = {
  index: string;
  title: string;
  learn?: string;
  prereq?: string;
  depth?: string;
};

export type ParsedTrackIntro = {
  meta: string[];
  overallPrereq?: string;
  nodes: ParsedNodeIntro[];
  structured: boolean;
  plain?: string;
};

/** Parse Redis-style overview (and similar) into sections. */
export function parseTrackDescription(raw: string): ParsedTrackIntro {
  const text = String(raw || "").replace(/\r\n/g, "\n").trim();
  if (!text) return { meta: [], nodes: [], structured: false, plain: "" };

  const hasMarkers =
    /【整体前置】/.test(text) ||
    /【各节点/.test(text) ||
    /(^|\n)\s*\d+\.\s+.+\n\s*[·•\-]\s*学到/.test(text);

  if (!hasMarkers) {
    return { meta: [], nodes: [], structured: false, plain: text };
  }

  const lines = text.split("\n");
  const meta: string[] = [];
  let overallPrereq: string | undefined;
  const nodes: ParsedNodeIntro[] = [];
  let mode: "meta" | "nodes" = "meta";
  let current: ParsedNodeIntro | null = null;

  const flush = () => {
    if (current) {
      nodes.push(current);
      current = null;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const prereqBlock = trimmed.match(/^【整体前置】\s*(.*)$/);
    if (prereqBlock) {
      flush();
      overallPrereq = prereqBlock[1] || "";
      mode = "meta";
      continue;
    }

    if (/^【各节点/.test(trimmed)) {
      flush();
      mode = "nodes";
      continue;
    }

    const nodeHead = trimmed.match(/^(\d+)\.\s+(.+)$/);
    if (nodeHead && (mode === "nodes" || /学到|前置|深度/.test(text))) {
      flush();
      mode = "nodes";
      current = { index: nodeHead[1], title: nodeHead[2] };
      continue;
    }

    const field = trimmed.match(/^[·•\-]\s*(学到|前置|深度)\s*[：:]\s*(.+)$/);
    if (field && current) {
      const key = field[1];
      const val = field[2];
      if (key === "学到") current.learn = val;
      else if (key === "前置") current.prereq = val;
      else current.depth = val;
      continue;
    }

    if (mode === "meta" && !overallPrereq) {
      meta.push(trimmed);
    } else if (overallPrereq !== undefined && mode === "meta" && !nodes.length) {
      overallPrereq = `${overallPrereq} ${trimmed}`.trim();
    } else if (current) {
      current.title = `${current.title} ${trimmed}`.trim();
    } else {
      meta.push(trimmed);
    }
  }
  flush();

  return {
    meta,
    overallPrereq,
    nodes,
    structured: meta.length > 0 || !!overallPrereq || nodes.length > 0,
  };
}

function FieldRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "learn" | "prereq" | "depth";
}) {
  const toneClass =
    tone === "learn"
      ? "bg-emerald-50 text-emerald-800 border-emerald-100"
      : tone === "prereq"
        ? "bg-amber-50 text-amber-900 border-amber-100"
        : "bg-sky-50 text-sky-900 border-sky-100";
  return (
    <div className="flex gap-2 items-start text-sm leading-relaxed">
      <span
        className={cn(
          "shrink-0 mt-0.5 rounded-md border px-1.5 py-0.5 text-[11px] font-semibold tracking-wide",
          toneClass,
        )}
      >
        {label}
      </span>
      <span className="text-foreground/85 min-w-0">{value}</span>
    </div>
  );
}

type Props = {
  objective?: string | null;
  description?: string | null;
  objectiveLabel: string;
  introLabel: string;
  /** list = shorter scroll; detail = taller scroll */
  variant?: "list" | "detail";
  className?: string;
};

export function CurriculumTrackIntro({
  objective,
  description,
  objectiveLabel,
  introLabel,
  variant = "list",
  className,
}: Props) {
  const parsed = useMemo(
    () => parseTrackDescription(description || ""),
    [description],
  );
  const isDetail = variant === "detail";
  const objectiveMax = isDetail ? "max-h-28" : "max-h-24";
  const introMax = isDetail ? "max-h-[280px]" : "max-h-[240px]";

  if (!objective && !description) return null;

  return (
    <div className={cn("space-y-3", className)}>
      {objective ? (
        <div className="relative overflow-hidden rounded-2xl border border-[#1E4B8C]/15 bg-gradient-to-br from-[#1E4B8C]/[0.06] via-white to-[#F26A1B]/[0.05] shadow-sm">
          <div className="absolute -right-6 -top-6 h-24 w-24 rounded-full bg-[#1E4B8C]/5 blur-2xl pointer-events-none" />
          <div className="relative flex items-start gap-3 px-4 pt-3.5 pb-2">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#1E4B8C]/10 text-[#1E4B8C]">
              <Compass className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#1E4B8C]/80 mb-1">
                {objectiveLabel}
              </div>
              <div
                className={cn(
                  "overflow-y-auto overscroll-contain pr-1 text-sm md:text-[15px] text-foreground leading-relaxed",
                  objectiveMax,
                )}
              >
                {objective}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {description ? (
        <div className="rounded-2xl border border-border/80 bg-card shadow-sm overflow-hidden flex flex-col">
          <div className="flex items-center gap-2 border-b border-border/60 bg-muted/40 px-4 py-2.5 shrink-0">
            <ListTree className="h-4 w-4 text-muted-foreground" />
            <span className="text-xs font-semibold text-foreground/80 tracking-wide">
              {introLabel}
            </span>
            {parsed.nodes.length > 0 ? (
              <span className="ml-auto text-[11px] text-muted-foreground">
                {parsed.nodes.length} 个节点 · 可滚动
              </span>
            ) : null}
          </div>

          <div
            className={cn(
              "px-4 py-3 space-y-3 overflow-y-auto overscroll-contain",
              introMax,
            )}
          >
            {parsed.structured ? (
              <>
                {parsed.meta.length > 0 && (
                  <div className="space-y-2">
                    {parsed.meta.map((line, i) => (
                      <div
                        key={i}
                        className="flex gap-2.5 text-sm text-foreground/85 leading-relaxed"
                      >
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1E4B8C]/50" />
                        <span>
                          {line.startsWith("教材") ? (
                            <span className="inline-flex items-start gap-1.5">
                              <BookOpen className="h-3.5 w-3.5 mt-0.5 text-[#1E4B8C] shrink-0" />
                              <span>{line}</span>
                            </span>
                          ) : line.includes("偏理论") || line.includes("伪代码") ? (
                            <span className="inline-flex items-start gap-1.5">
                              <Sparkles className="h-3.5 w-3.5 mt-0.5 text-[#F26A1B] shrink-0" />
                              <span>{line}</span>
                            </span>
                          ) : (
                            line
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {parsed.overallPrereq ? (
                  <div className="rounded-xl border border-amber-200/70 bg-amber-50/70 px-3.5 py-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900 mb-1.5">
                      <Layers className="h-3.5 w-3.5" />
                      整体前置
                    </div>
                    <p className="text-sm text-amber-950/90 leading-relaxed">
                      {parsed.overallPrereq}
                    </p>
                  </div>
                ) : null}

                {parsed.nodes.length > 0 ? (
                  <div className="space-y-2.5">
                    <div className="text-xs font-semibold text-muted-foreground tracking-wide sticky top-0 bg-card/95 backdrop-blur-sm py-1 z-[1]">
                      各节点学什么 · 前置与深度
                    </div>
                    <ol className="space-y-2.5">
                      {parsed.nodes.map((n) => (
                        <li
                          key={`${n.index}-${n.title}`}
                          className="rounded-xl border border-border/70 bg-muted/20 px-3.5 py-3"
                        >
                          <div className="flex items-start gap-2.5 mb-2">
                            <span className="flex h-6 min-w-[1.5rem] items-center justify-center rounded-lg bg-[#1E4B8C]/10 text-[11px] font-bold text-[#1E4B8C]">
                              {n.index}
                            </span>
                            <span className="text-sm font-semibold text-foreground leading-snug pt-0.5">
                              {n.title}
                            </span>
                          </div>
                          <div className="space-y-1.5 pl-0 sm:pl-8">
                            {n.learn ? (
                              <FieldRow label="学到" value={n.learn} tone="learn" />
                            ) : null}
                            {n.prereq ? (
                              <FieldRow label="前置" value={n.prereq} tone="prereq" />
                            ) : null}
                            {n.depth ? (
                              <FieldRow label="深度" value={n.depth} tone="depth" />
                            ) : null}
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-foreground/85 leading-relaxed whitespace-pre-wrap">
                {parsed.plain || description}
              </p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default CurriculumTrackIntro;
