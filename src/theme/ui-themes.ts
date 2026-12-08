export const UI_THEME_IDS = [
  "modern",
  "reading",
  "docs",
  "geek",
  "magazine",
  "vibrant",
] as const;

export type UiThemeId = (typeof UI_THEME_IDS)[number];

export const DEFAULT_UI_THEME: UiThemeId = "modern";
export const UI_THEME_STORAGE_KEY = "topc-ui-theme";

export type UiThemeMeta = {
  id: UiThemeId;
  /** Preview swatches shown in the picker */
  swatches: [string, string, string];
  /** Whether this theme forces dark document class */
  dark: boolean;
};

export const UI_THEMES: UiThemeMeta[] = [
  {
    id: "modern",
    swatches: ["#1E4B8C", "#4FA3D9", "#F26A1B"],
    dark: false,
  },
  {
    id: "reading",
    swatches: ["#3D3A34", "#8B7355", "#E8E2D6"],
    dark: false,
  },
  {
    id: "docs",
    swatches: ["#E85D04", "#1A1A2E", "#F8F9FA"],
    dark: false,
  },
  {
    id: "geek",
    swatches: ["#0070F3", "#29B8FF", "#16171D"],
    dark: true,
  },
  {
    id: "magazine",
    swatches: ["#1D1D1F", "#86868B", "#F5F5F7"],
    dark: false,
  },
  {
    id: "vibrant",
    swatches: ["#58CC02", "#1CB0F6", "#FFC800"],
    dark: false,
  },
];

export function isUiThemeId(value: unknown): value is UiThemeId {
  return typeof value === "string" && (UI_THEME_IDS as readonly string[]).includes(value);
}

export function applyUiThemeToDocument(theme: UiThemeId) {
  const root = document.documentElement;
  root.setAttribute("data-ui-theme", theme);
  const meta = UI_THEMES.find((t) => t.id === theme);
  root.classList.toggle("dark", Boolean(meta?.dark));
  root.classList.toggle("light", !meta?.dark);

  const themeColor = meta?.swatches[0] ?? "#1E4B8C";
  const themeColorMeta = document.querySelector('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute("content", themeColor);
  }
}
