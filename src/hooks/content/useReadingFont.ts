import { useCallback, useEffect, useMemo, useState } from "react";

export const READING_FONT_STORAGE_KEY = "topc-reading-font";

export const READING_FONT_FAMILIES = ["sans", "serif", "song", "mono"] as const;
export const READING_FONT_SIZES = ["sm", "md", "lg", "xl"] as const;
export const READING_LINE_HEIGHTS = ["tight", "normal", "loose"] as const;
export const READING_PAPERS = ["paper", "white", "mist", "sage", "sepia", "night"] as const;

export type ReadingFontFamily = (typeof READING_FONT_FAMILIES)[number];
export type ReadingFontSize = (typeof READING_FONT_SIZES)[number];
export type ReadingLineHeight = (typeof READING_LINE_HEIGHTS)[number];
export type ReadingPaper = (typeof READING_PAPERS)[number];

export type ReadingFontPrefs = {
  family: ReadingFontFamily;
  size: ReadingFontSize;
  lineHeight: ReadingLineHeight;
  paper: ReadingPaper;
};

export const DEFAULT_READING_FONT: ReadingFontPrefs = {
  family: "sans",
  size: "md",
  lineHeight: "normal",
  paper: "paper",
};

const FAMILY_CSS: Record<ReadingFontFamily, string> = {
  sans: '"Poppins", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"Source Serif 4", "Noto Serif SC", Georgia, "Songti SC", serif',
  song: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif',
  mono: '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace',
};

const SIZE_CSS: Record<ReadingFontSize, string> = {
  sm: "1rem",
  md: "1.125rem",
  lg: "1.25rem",
  xl: "1.375rem",
};

const LINE_CSS: Record<ReadingLineHeight, string> = {
  tight: "1.55",
  normal: "1.8",
  loose: "2.05",
};

/** Reading surfaces tuned for long-form comfort (not pure #fff glare). */
export const PAPER_THEME: Record<
  ReadingPaper,
  { bg: string; fg: string; muted: string; border: string; page: string; swatch: string }
> = {
  paper: {
    bg: "#F7F1E8",
    fg: "#2C2825",
    muted: "#6B635B",
    border: "#E4D8C8",
    page: "#EFE6DA",
    swatch: "#F7F1E8",
  },
  white: {
    bg: "#FFFFFF",
    fg: "#1F2937",
    muted: "#6B7280",
    border: "#E5E7EB",
    page: "#F3F4F6",
    swatch: "#FFFFFF",
  },
  mist: {
    bg: "#EEF2F6",
    fg: "#1E293B",
    muted: "#64748B",
    border: "#D5DEE8",
    page: "#E2E8F0",
    swatch: "#EEF2F6",
  },
  sage: {
    bg: "#EAF2EA",
    fg: "#1F2A1F",
    muted: "#5B6B5B",
    border: "#CDDCCD",
    page: "#DDE8DD",
    swatch: "#EAF2EA",
  },
  sepia: {
    bg: "#F3E6D0",
    fg: "#3B2F22",
    muted: "#7A654E",
    border: "#E0CBA8",
    page: "#E8D7B8",
    swatch: "#F3E6D0",
  },
  night: {
    bg: "#1C2128",
    fg: "#E6EDF3",
    muted: "#9DA7B3",
    border: "#30363D",
    page: "#12151A",
    swatch: "#1C2128",
  },
};

function isFamily(v: unknown): v is ReadingFontFamily {
  return typeof v === "string" && (READING_FONT_FAMILIES as readonly string[]).includes(v);
}
function isSize(v: unknown): v is ReadingFontSize {
  return typeof v === "string" && (READING_FONT_SIZES as readonly string[]).includes(v);
}
function isLine(v: unknown): v is ReadingLineHeight {
  return typeof v === "string" && (READING_LINE_HEIGHTS as readonly string[]).includes(v);
}
function isPaper(v: unknown): v is ReadingPaper {
  return typeof v === "string" && (READING_PAPERS as readonly string[]).includes(v);
}

export function readStoredReadingFont(): ReadingFontPrefs {
  if (typeof window === "undefined") return DEFAULT_READING_FONT;
  try {
    const raw = window.localStorage.getItem(READING_FONT_STORAGE_KEY);
    if (!raw) return DEFAULT_READING_FONT;
    const parsed = JSON.parse(raw) as Partial<ReadingFontPrefs>;
    return {
      family: isFamily(parsed.family) ? parsed.family : DEFAULT_READING_FONT.family,
      size: isSize(parsed.size) ? parsed.size : DEFAULT_READING_FONT.size,
      lineHeight: isLine(parsed.lineHeight) ? parsed.lineHeight : DEFAULT_READING_FONT.lineHeight,
      paper: isPaper(parsed.paper) ? parsed.paper : DEFAULT_READING_FONT.paper,
    };
  } catch {
    return DEFAULT_READING_FONT;
  }
}

export function applyReadingFontToDocument(prefs: ReadingFontPrefs) {
  const root = document.documentElement;
  const paper = PAPER_THEME[prefs.paper];
  root.style.setProperty("--article-font-family", FAMILY_CSS[prefs.family]);
  root.style.setProperty("--article-font-size", SIZE_CSS[prefs.size]);
  root.style.setProperty("--article-line-height", LINE_CSS[prefs.lineHeight]);
  root.style.setProperty("--article-bg", paper.bg);
  root.style.setProperty("--article-fg", paper.fg);
  root.style.setProperty("--article-muted", paper.muted);
  root.style.setProperty("--article-border", paper.border);
  root.style.setProperty("--article-page-bg", paper.page);
  root.setAttribute("data-reading-font", prefs.family);
  root.setAttribute("data-reading-size", prefs.size);
  root.setAttribute("data-reading-leading", prefs.lineHeight);
  root.setAttribute("data-reading-paper", prefs.paper);
}

export function useReadingFont() {
  const [prefs, setPrefsState] = useState<ReadingFontPrefs>(() => readStoredReadingFont());

  useEffect(() => {
    applyReadingFontToDocument(prefs);
  }, [prefs]);

  const setPrefs = useCallback((next: Partial<ReadingFontPrefs>) => {
    setPrefsState((prev) => {
      const merged = { ...prev, ...next };
      try {
        window.localStorage.setItem(READING_FONT_STORAGE_KEY, JSON.stringify(merged));
      } catch {
        /* ignore */
      }
      applyReadingFontToDocument(merged);
      return merged;
    });
  }, []);

  const reset = useCallback(() => {
    setPrefs(DEFAULT_READING_FONT);
  }, [setPrefs]);

  return useMemo(
    () => ({
      prefs,
      setPrefs,
      reset,
      familyCss: FAMILY_CSS[prefs.family],
      sizeCss: SIZE_CSS[prefs.size],
      lineCss: LINE_CSS[prefs.lineHeight],
      paperTheme: PAPER_THEME[prefs.paper],
    }),
    [prefs, setPrefs, reset]
  );
}
