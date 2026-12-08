import { Palette, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n";
import { useTheme } from "./theme-provider";
import { UI_THEMES, type UiThemeId } from "@/theme/ui-themes";

function themeLabel(t: ReturnType<typeof useI18n>["t"], id: UiThemeId) {
  return t.theme.themes[id].name;
}

function themeDesc(t: ReturnType<typeof useI18n>["t"], id: UiThemeId) {
  return t.theme.themes[id].desc;
}

/** Compact nav control: open a 6-theme picker */
export function ThemeSwitcher({ className }: { className?: string }) {
  const { uiTheme, setUiTheme } = useTheme();
  const { t } = useI18n();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn(
            "h-8 gap-1.5 rounded-full border-border bg-background/80 px-2.5 text-xs font-medium shadow-sm",
            className
          )}
          aria-label={t.theme.switcherAria}
        >
          <Palette className="h-3.5 w-3.5 text-primary" />
          <span className="hidden lg:inline">{t.theme.shortLabel}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[320px] p-3 sm:w-[360px]">
        <div className="mb-2">
          <p className="text-sm font-semibold">{t.theme.title}</p>
          <p className="text-xs text-muted-foreground">{t.theme.subtitle}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {UI_THEMES.map((theme) => {
            const active = uiTheme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => setUiTheme(theme.id)}
                className={cn(
                  "relative rounded-xl border p-2.5 text-left transition-all",
                  active
                    ? "border-primary ring-2 ring-primary/30 bg-primary/5"
                    : "border-border hover:border-primary/40 hover:bg-muted/50"
                )}
              >
                {active && (
                  <span className="absolute right-2 top-2 text-primary">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                )}
                <div className="mb-2 flex gap-1">
                  {theme.swatches.map((c) => (
                    <span
                      key={c}
                      className="h-3 w-3 rounded-full border border-black/5"
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <div className="pr-4 text-xs font-semibold leading-tight">
                  {themeLabel(t, theme.id)}
                </div>
                <div className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                  {themeDesc(t, theme.id)}
                </div>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** Full settings grid for style switching */
export function ThemePicker({ className }: { className?: string }) {
  const { uiTheme, setUiTheme } = useTheme();
  const { t } = useI18n();

  return (
    <div className={cn("grid gap-3 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {UI_THEMES.map((theme) => {
        const active = uiTheme === theme.id;
        return (
          <button
            key={theme.id}
            type="button"
            onClick={() => setUiTheme(theme.id)}
            className={cn(
              "group relative overflow-hidden rounded-2xl border p-4 text-left transition-all",
              active
                ? "border-primary ring-2 ring-primary/25 shadow-md"
                : "border-border hover:border-primary/40 hover:shadow-sm"
            )}
          >
            <div
              className="mb-3 h-16 w-full rounded-xl"
              style={{
                background: `linear-gradient(135deg, ${theme.swatches[0]} 0%, ${theme.swatches[1]} 55%, ${theme.swatches[2]} 100%)`,
              }}
            />
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold">{themeLabel(t, theme.id)}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {themeDesc(t, theme.id)}
                </div>
              </div>
              {active ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground">
                  <Check className="h-3 w-3" />
                  {t.theme.current}
                </span>
              ) : theme.id === "modern" ? (
                <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                  {t.theme.recommended}
                </span>
              ) : null}
            </div>
          </button>
        );
      })}
    </div>
  );
}
