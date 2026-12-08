"use client";

import * as React from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  applyUiThemeToDocument,
  DEFAULT_UI_THEME,
  isUiThemeId,
  UI_THEME_STORAGE_KEY,
  type UiThemeId,
} from "@/theme/ui-themes";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: UiThemeId;
  storageKey?: string;
};

type ThemeProviderState = {
  /** Legacy light/dark slot — kept for callers; driven by ui theme */
  theme: "light" | "dark";
  uiTheme: UiThemeId;
  setUiTheme: (theme: UiThemeId) => void;
};

const ThemeProviderContext = createContext<ThemeProviderState | undefined>(undefined);

function readStoredTheme(storageKey: string, fallback: UiThemeId): UiThemeId {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (isUiThemeId(raw)) return raw;
  } catch {
    /* ignore */
  }
  return fallback;
}

export function ThemeProvider({
  children,
  defaultTheme = DEFAULT_UI_THEME,
  storageKey = UI_THEME_STORAGE_KEY,
  ...props
}: ThemeProviderProps) {
  const [uiTheme, setUiThemeState] = useState<UiThemeId>(() =>
    readStoredTheme(storageKey, defaultTheme)
  );

  const setUiTheme = useCallback(
    (theme: UiThemeId) => {
      setUiThemeState(theme);
      try {
        window.localStorage.setItem(storageKey, theme);
      } catch {
        /* ignore */
      }
      applyUiThemeToDocument(theme);
    },
    [storageKey]
  );

  useEffect(() => {
    applyUiThemeToDocument(uiTheme);
  }, [uiTheme]);

  const value = useMemo<ThemeProviderState>(
    () => ({
      theme: uiTheme === "geek" ? "dark" : "light",
      uiTheme,
      setUiTheme,
    }),
    [uiTheme, setUiTheme]
  );

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
};
