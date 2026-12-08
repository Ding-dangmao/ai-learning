import { loadStoredSession } from "@/integrations/topc-auth/client";
import { supabase } from "@/integrations/supabase/client";
import { getCurrentUserId } from "@/integrations/topc-auth/currentUser";

/** Fallback when subscription plan cannot be resolved. All tiers currently share 3/day. */
export const DAILY_ARTICLE_LIMIT = 3;
export const DAILY_ARTICLE_LIMIT_CODE = "DAILY_ARTICLE_LIMIT";
export const ARTICLE_QUOTA_CHANGED_EVENT = "article-quota-changed";

export type DailyArticleQuotaStatus = {
  used: number;
  limit: number;
  remaining: number;
  day: string;
  planCode?: string;
  planName?: string;
};

/** Calendar day in Asia/Shanghai (YYYY-MM-DD). */
export function shanghaiDay(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function notifyArticleQuotaChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ARTICLE_QUOTA_CHANGED_EVENT));
}

/** Resolve daily tutorial limit from active subscription plan. */
export async function resolvePlanTutorialLimit(
  userId: string,
): Promise<{ limit: number; planCode: string; planName?: string }> {
  try {
    const { data: sub } = await (supabase as any)
      .from("user_subscriptions")
      .select("plan_code")
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle();

    const planCode = String(sub?.plan_code || "free");
    const { data: plan } = await (supabase as any)
      .from("subscription_plans")
      .select("name_zh, name, limits")
      .eq("code", planCode)
      .maybeSingle();

    const n = Number(plan?.limits?.daily_tutorial_generations);
    return {
      limit: Number.isFinite(n) && n >= 0 ? Math.floor(n) : DAILY_ARTICLE_LIMIT,
      planCode,
      planName: plan?.name_zh || plan?.name || planCode,
    };
  } catch (e) {
    console.warn("[quota] resolvePlanTutorialLimit failed:", e);
    return { limit: DAILY_ARTICLE_LIMIT, planCode: "free", planName: "免费版" };
  }
}

export async function fetchDailyArticleQuota(): Promise<DailyArticleQuotaStatus> {
  const userId = getCurrentUserId();
  const day = shanghaiDay();
  if (!userId) {
    return { used: 0, limit: DAILY_ARTICLE_LIMIT, remaining: DAILY_ARTICLE_LIMIT, day };
  }

  const planInfo = await resolvePlanTutorialLimit(userId);
  const limit = planInfo.limit;

  const { data, error } = await (supabase as any)
    .from("user_daily_article_quota")
    .select("count")
    .eq("user_id", userId)
    .eq("day", day)
    .maybeSingle();

  if (error) {
    console.warn("[quota] fetch failed:", error.message);
    return {
      used: 0,
      limit,
      remaining: limit,
      day,
      planCode: planInfo.planCode,
      planName: planInfo.planName,
    };
  }

  const used = Math.min(limit, Number(data?.count ?? 0));
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    day,
    planCode: planInfo.planCode,
    planName: planInfo.planName,
  };
}

/** Block creating a brand-new tutorial when today's path quota is exhausted. */
export async function assertDailyTutorialQuotaAvailable(): Promise<void> {
  const status = await fetchDailyArticleQuota();
  if (status.remaining <= 0) {
    throw new DailyArticleLimitError(
      `Daily tutorial limit reached (${status.limit}/day). Try again after reset.`,
      { limit: status.limit, used: status.used },
    );
  }
}

export class DailyArticleLimitError extends Error {
  readonly code = DAILY_ARTICLE_LIMIT_CODE;
  readonly limit: number;
  readonly used: number;
  readonly resetAt?: string;

  constructor(message: string, opts?: { limit?: number; used?: number; resetAt?: string }) {
    super(message);
    this.name = "DailyArticleLimitError";
    this.limit = opts?.limit ?? DAILY_ARTICLE_LIMIT;
    this.used = opts?.used ?? DAILY_ARTICLE_LIMIT;
    this.resetAt = opts?.resetAt;
  }
}

export function isDailyArticleLimitError(err: unknown): err is DailyArticleLimitError {
  return (
    err instanceof DailyArticleLimitError ||
    (err instanceof Error &&
      (err.message.includes(DAILY_ARTICLE_LIMIT_CODE) ||
        err.message.includes("Daily article limit") ||
        err.message.includes("Daily tutorial limit")))
  );
}

/** Headers so Edge can resolve TOPC user when needed. */
export function topcFunctionHeaders(): Record<string, string> {
  const session = loadStoredSession();
  const token = session?.access_token;
  if (!token) return {};
  return {
    Authorization: `Bearer ${token}`,
    "X-Topc-Token": token,
  };
}

export function parseDailyArticleLimitPayload(data: unknown): DailyArticleLimitError | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  const errText = String(d.error || "");
  if (
    d.code !== DAILY_ARTICLE_LIMIT_CODE &&
    !errText.includes("Daily article limit") &&
    !errText.includes("Daily tutorial limit")
  ) {
    return null;
  }
  return new DailyArticleLimitError(String(d.error || "Daily tutorial limit reached"), {
    limit: typeof d.limit === "number" ? d.limit : DAILY_ARTICLE_LIMIT,
    used: typeof d.used === "number" ? d.used : DAILY_ARTICLE_LIMIT,
    resetAt: typeof d.reset_at === "string" ? d.reset_at : undefined,
  });
}
