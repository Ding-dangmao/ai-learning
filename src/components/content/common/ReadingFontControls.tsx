import { Type, Check, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";
import {
  PAPER_THEME,
  type ReadingFontFamily,
  type ReadingFontSize,
  type ReadingLineHeight,
  type ReadingPaper,
} from "@/hooks/content/useReadingFont";
import { useReadingFontContext } from "@/contexts/ReadingFontContext";

const FAMILIES: ReadingFontFamily[] = ["sans", "serif", "song", "mono"];
const SIZES: ReadingFontSize[] = ["sm", "md", "lg", "xl"];
const LEADINGS: ReadingLineHeight[] = ["tight", "normal", "loose"];
const PAPERS: ReadingPaper[] = ["paper", "white", "mist", "sage", "sepia", "night"];

export function ReadingFontControls({ className }: { className?: string }) {
  const { t } = useI18n();
  const rf = t.readingFont;
  const { prefs, setPrefs, reset } = useReadingFontContext();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn("gap-1.5 rounded-full", className)}
          aria-label={rf.aria}
        >
          <Type className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{rf.shortLabel}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[320px] space-y-4 p-4 max-h-[min(80vh,560px)] overflow-y-auto">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">{rf.title}</p>
            <p className="text-xs text-muted-foreground">{rf.subtitle}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground"
            onClick={reset}
          >
            <RotateCcw className="mr-1 h-3 w-3" />
            {rf.reset}
          </Button>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">{rf.paper}</p>
          <div className="grid grid-cols-3 gap-1.5">
            {PAPERS.map((id) => {
              const active = prefs.paper === id;
              const theme = PAPER_THEME[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPrefs({ paper: id })}
                  className={cn(
                    "rounded-xl border p-2 text-left transition-all",
                    active
                      ? "border-primary ring-2 ring-primary/25"
                      : "border-border hover:border-primary/40"
                  )}
                  style={{ backgroundColor: theme.swatch, color: theme.fg }}
                >
                  <span className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold leading-tight">
                      {rf.papers[id]}
                    </span>
                    {active && <Check className="h-3 w-3 shrink-0" />}
                  </span>
                  <span
                    className="mt-1 block text-[10px] leading-snug opacity-70"
                    style={{ color: theme.muted }}
                  >
                    {rf.paperHints[id]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">{rf.family}</p>
          <div className="grid grid-cols-2 gap-1.5">
            {FAMILIES.map((id) => {
              const active = prefs.family === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPrefs({ family: id })}
                  className={cn(
                    "rounded-lg border px-2.5 py-2 text-left text-xs transition-colors",
                    active
                      ? "border-primary bg-primary/5 ring-1 ring-primary/25"
                      : "border-border hover:border-primary/40"
                  )}
                  style={{
                    fontFamily:
                      id === "sans"
                        ? '"Poppins", "PingFang SC", sans-serif'
                        : id === "serif"
                          ? '"Source Serif 4", "Noto Serif SC", serif'
                          : id === "song"
                            ? '"Noto Serif SC", "Songti SC", serif'
                            : "ui-monospace, Menlo, monospace",
                  }}
                >
                  <span className="flex items-center justify-between gap-1">
                    <span className="font-medium">{rf.families[id]}</span>
                    {active && <Check className="h-3 w-3 text-primary" />}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-muted-foreground">
                    {rf.familyHints[id]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">{rf.size}</p>
          <div className="flex gap-1.5">
            {SIZES.map((id) => {
              const active = prefs.size === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPrefs({ size: id })}
                  className={cn(
                    "flex-1 rounded-lg border py-2 text-center font-medium transition-colors",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border text-foreground hover:border-primary/40"
                  )}
                  style={{
                    fontSize:
                      id === "sm" ? "12px" : id === "md" ? "14px" : id === "lg" ? "16px" : "18px",
                  }}
                >
                  {rf.sizes[id]}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">{rf.lineHeight}</p>
          <div className="flex gap-1.5">
            {LEADINGS.map((id) => {
              const active = prefs.lineHeight === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPrefs({ lineHeight: id })}
                  className={cn(
                    "flex-1 rounded-lg border px-2 py-2 text-center text-xs transition-colors",
                    active
                      ? "border-primary bg-primary/5 ring-1 ring-primary/25"
                      : "border-border hover:border-primary/40"
                  )}
                >
                  {rf.lineHeights[id]}
                </button>
              );
            })}
          </div>
        </div>

        <div
          className="rounded-xl border p-3"
          style={{
            fontFamily: "var(--article-font-family)",
            fontSize: "var(--article-font-size)",
            lineHeight: "var(--article-line-height)",
            backgroundColor: "var(--article-bg)",
            color: "var(--article-fg)",
            borderColor: "var(--article-border)",
          }}
        >
          <p className="text-[0.95em] font-semibold mb-1">{rf.previewTitle}</p>
          <p className="text-[0.9em]" style={{ color: "var(--article-muted)" }}>
            {rf.previewBody}
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default ReadingFontControls;
