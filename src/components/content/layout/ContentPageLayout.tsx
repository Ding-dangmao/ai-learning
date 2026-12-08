import { ReactNode, useCallback, useEffect, useState } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

const SIDEBAR_STORAGE_KEY = "topc-content-sidebar-hidden";

interface ContentPageLayoutProps {
  children: ReactNode;
  onGoToProjects: () => void;
  topRef: React.RefObject<HTMLDivElement>;
  topic: string | null;
  miniMapSidebar?: ReactNode;
}

const ContentPageLayout = ({
  children,
  topRef,
  miniMapSidebar,
}: ContentPageLayoutProps) => {
  const { t } = useI18n();
  const [sidebarHidden, setSidebarHidden] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, sidebarHidden ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [sidebarHidden]);

  const hideSidebar = useCallback(() => setSidebarHidden(true), []);
  const showSidebar = useCallback(() => setSidebarHidden(false), []);

  const showDesktopSidebar = Boolean(miniMapSidebar) && !sidebarHidden;
  const childList = Array.isArray(children) ? children : [children];

  return (
    <div className="article-reading-page w-full relative min-h-screen">
      <div ref={topRef}></div>

      <div className="pointer-events-none fixed inset-0 -z-0 overflow-hidden">
        <div className="absolute top-1/4 left-0 w-96 h-96 bg-gradient-to-br from-brand-primary/3 to-brand-accent/3 rounded-full blur-3xl" />
        <div className="absolute top-1/2 right-0 w-96 h-96 bg-gradient-to-br from-brand-highlight/3 to-brand-primary/3 rounded-full blur-3xl" />
        <div className="absolute bottom-1/4 left-1/3 w-96 h-96 bg-gradient-to-br from-brand-accent/3 to-brand-highlight/3 rounded-full blur-3xl" />
      </div>

      <div className="relative z-20">{childList[0]}</div>

      {/* Mobile: sidebar in document flow */}
      {miniMapSidebar && !sidebarHidden && (
        <div className="relative z-10 block lg:hidden">
          <div className="mx-auto px-4 pt-4">
            <div className="mb-2 flex justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 rounded-full"
                onClick={hideSidebar}
                aria-label={t.contentUi.hideSidebar}
              >
                <PanelRightClose className="h-3.5 w-3.5" />
                {t.contentUi.hideSidebar}
              </Button>
            </div>
            {miniMapSidebar}
          </div>
        </div>
      )}

      <div className="relative z-10 bg-transparent text-foreground">
        <div
          className={cn(
            "mx-auto px-3 sm:px-4 max-w-full",
            showDesktopSidebar && "lg:pr-[min(420px,32vw)]"
          )}
        >
          <div className="w-full min-w-0">{childList.slice(1)}</div>
        </div>
      </div>

      {/* Desktop: truly fixed sidebar — survives page scroll */}
      {showDesktopSidebar && (
        <aside
          className="pointer-events-none fixed bottom-3 right-3 top-20 z-30 hidden w-[min(400px,30vw)] min-w-[320px] lg:block"
          aria-label={t.contentUi.showSidebar}
        >
          <div className="pointer-events-auto flex h-full flex-col gap-3 overflow-hidden rounded-2xl">
            <div className="flex shrink-0 justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="gap-1.5 rounded-full bg-card/95 backdrop-blur shadow-sm"
                onClick={hideSidebar}
                aria-label={t.contentUi.hideSidebar}
                title={t.contentUi.hideSidebar}
              >
                <PanelRightClose className="h-3.5 w-3.5" />
                <span className="hidden xl:inline">{t.contentUi.hideSidebar}</span>
              </Button>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pr-1">
              {miniMapSidebar}
            </div>
          </div>
        </aside>
      )}

      {miniMapSidebar && sidebarHidden && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className={cn(
            "fixed right-3 top-1/2 z-40 -translate-y-1/2 gap-1.5 rounded-full lg:right-4",
            // Frosted / nitride glass when collapsed — low visual noise over article
            "border border-white/40 bg-white/35 text-slate-700 shadow-md",
            "backdrop-blur-md backdrop-saturate-150",
            "hover:bg-white/55 hover:text-slate-900 hover:border-white/55",
            "supports-[backdrop-filter]:bg-white/25",
          )}
          onClick={showSidebar}
          aria-label={t.contentUi.showSidebar}
          title={t.contentUi.showSidebar}
        >
          <PanelRightOpen className="h-4 w-4 opacity-80" />
          <span className="pr-0.5 font-medium">{t.contentUi.showSidebar}</span>
        </Button>
      )}
    </div>
  );
};

export default ContentPageLayout;
