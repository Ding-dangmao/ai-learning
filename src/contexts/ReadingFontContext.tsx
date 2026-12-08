import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import {
  applyReadingFontToDocument,
  DEFAULT_READING_FONT,
  PAPER_THEME,
  useReadingFont,
  type ReadingFontPrefs,
} from "@/hooks/content/useReadingFont";

type ReadingFontContextValue = ReturnType<typeof useReadingFont>;

const ReadingFontContext = createContext<ReadingFontContextValue | null>(null);

const FAMILY_CSS = {
  sans: '"Poppins", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"Source Serif 4", "Noto Serif SC", Georgia, "Songti SC", serif',
  song: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif',
  mono: '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace',
} as const;
const SIZE_CSS = { sm: "1rem", md: "1.125rem", lg: "1.25rem", xl: "1.375rem" } as const;
const LINE_CSS = { tight: "1.55", normal: "1.8", loose: "2.05" } as const;

export function ReadingFontProvider({
  children,
  forcedPrefs,
}: {
  children: ReactNode;
  /** When set (e.g. shared tutorial), lock reader to sharer's page style. */
  forcedPrefs?: ReadingFontPrefs | null;
}) {
  const local = useReadingFont();
  useEffect(() => {
    if (forcedPrefs) applyReadingFontToDocument(forcedPrefs);
  }, [forcedPrefs]);

  const value = useMemo<ReadingFontContextValue>(() => {
    if (!forcedPrefs) return local;
    const prefs = { ...DEFAULT_READING_FONT, ...forcedPrefs };
    return {
      prefs,
      setPrefs: () => undefined,
      reset: () => undefined,
      familyCss: FAMILY_CSS[prefs.family],
      sizeCss: SIZE_CSS[prefs.size],
      lineCss: LINE_CSS[prefs.lineHeight],
      paperTheme: PAPER_THEME[prefs.paper],
    };
  }, [forcedPrefs, local]);

  return (
    <ReadingFontContext.Provider value={value}>{children}</ReadingFontContext.Provider>
  );
}

export function useReadingFontContext() {
  const ctx = useContext(ReadingFontContext);
  if (!ctx) {
    throw new Error("useReadingFontContext must be used within ReadingFontProvider");
  }
  return ctx;
}
