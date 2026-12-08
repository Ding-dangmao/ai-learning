import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Crown, FileText } from "lucide-react";
import { useAuth } from "@/hooks/auth";
import { useI18n, interpolate } from "@/i18n";
import {
  ARTICLE_QUOTA_CHANGED_EVENT,
  DAILY_ARTICLE_LIMIT,
  fetchDailyArticleQuota,
  type DailyArticleQuotaStatus,
} from "@/utils/learning/dailyArticleQuota";
import { cn } from "@/lib/utils";

const AUTH_PATHS = new Set([
  "/sign-in",
  "/sign-up",
  "/signup-success",
  "/forgot-password",
  "/auth",
]);

/** Role-based honorific shown on the bottom-right quota chip. */
export function planHonorific(planCode?: string): string {
  switch ((planCode || "free").toLowerCase()) {
    case "pro":
      return "敬爱的 Pro 学员";
    case "plus":
      return "尊贵的 Plus 会员";
    case "early_supporter":
      return "敬重的早期支持者";
    case "free":
    default:
      return "亲爱的学习者";
  }
}

/**
 * Bottom-right floating badge: role honorific + daily tutorial quota.
 */
export function DailyArticleQuotaBadge() {
  const { user } = useAuth();
  const { t } = useI18n();
  const location = useLocation();
  const [status, setStatus] = useState<DailyArticleQuotaStatus | null>(null);

  const onAuthPage = AUTH_PATHS.has(location.pathname);
  // Article / tutorial / share reading pages: keep the viewport clean.
  const onReadingPage =
    location.pathname.startsWith("/content") ||
    location.pathname.startsWith("/s/") ||
    location.pathname.startsWith("/share/");

  const refresh = useCallback(async () => {
    if (!user) {
      setStatus(null);
      return;
    }
    try {
      const next = await fetchDailyArticleQuota();
      setStatus(next);
    } catch {
      /* ignore */
    }
  }, [user]);

  useEffect(() => {
    void refresh();
  }, [refresh, location.pathname]);

  useEffect(() => {
    const onChanged = () => void refresh();
    window.addEventListener(ARTICLE_QUOTA_CHANGED_EVENT, onChanged);
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener(ARTICLE_QUOTA_CHANGED_EVENT, onChanged);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const honorific = useMemo(
    () => planHonorific(status?.planCode),
    [status?.planCode],
  );

  if (!user || onAuthPage || onReadingPage || !status) return null;

  const exhausted = status.remaining <= 0;
  const limit = status.limit || DAILY_ARTICLE_LIMIT;
  const quotaLabel = interpolate(t.contentUi.dailyArticleQuotaBadge, {
    used: String(status.used),
    limit: String(limit),
    remaining: String(status.remaining),
  });
  const planLabel = status.planName || status.planCode || "免费版";
  const isPaid = ["plus", "pro", "early_supporter"].includes(
    (status.planCode || "").toLowerCase(),
  );

  return (
    <div
      data-archive-hide-chrome
      className="pointer-events-none fixed bottom-4 right-4 z-40"
      aria-live="polite"
    >
      <Link
        to="/pricing"
        className={cn(
          "pointer-events-auto flex flex-col gap-1 rounded-2xl border px-3.5 py-2.5 shadow-lg backdrop-blur-md text-xs font-medium transition hover:shadow-xl min-w-[11.5rem]",
          exhausted
            ? "bg-red-50/95 border-red-200 text-red-800"
            : isPaid
            ? "bg-white/95 border-amber-200 text-slate-800"
            : "bg-white/95 border-gray-200 text-gray-800",
        )}
        title={`${honorific} · ${t.contentUi.dailyArticleQuotaHint}`}
      >
        <span className="flex items-center gap-1.5 leading-none">
          {isPaid ? (
            <Crown
              className={cn(
                "h-3.5 w-3.5 shrink-0",
                exhausted ? "text-red-600" : "text-amber-500",
              )}
            />
          ) : (
            <FileText
              className={cn(
                "h-3.5 w-3.5 shrink-0",
                exhausted ? "text-red-600" : "text-primary",
              )}
            />
          )}
          <span
            className={cn(
              "whitespace-nowrap font-semibold tracking-tight",
              exhausted ? "text-red-800" : isPaid ? "text-amber-800" : "text-slate-800",
            )}
          >
            {honorific}
          </span>
        </span>
        <span className="flex items-center justify-between gap-2 leading-none pl-5">
          <span className="text-muted-foreground whitespace-nowrap">
            {quotaLabel}
            <span className="mx-1">·</span>
            <span className={exhausted ? "text-red-700" : "text-primary"}>
              {planLabel}
            </span>
          </span>
          <span
            className={cn(
              "inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[10px] font-semibold",
              exhausted
                ? "bg-red-600 text-white"
                : isPaid
                ? "bg-amber-100 text-amber-800"
                : "bg-primary/10 text-primary",
            )}
          >
            {status.remaining}/{limit}
          </span>
        </span>
      </Link>
    </div>
  );
}

export default DailyArticleQuotaBadge;
