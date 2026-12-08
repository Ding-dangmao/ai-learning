import { supabase } from "@/integrations/supabase/client";
import { getCurrentUserId } from "@/integrations/topc-auth/currentUser";

/** Fallback when plan cannot be resolved. */
export const MONTHLY_SELECTION_ASK_LIMIT = 60;
export const SELECTION_ASK_LIMIT_CODE = "SELECTION_ASK_LIMIT";

export type SelectionAskQuotaStatus = {
  used: number;
  limit: number;
  remaining: number;
  month: string;
  planCode?: string;
  planName?: string;
};

/** Calendar month in Asia/Shanghai (YYYY-MM). */
export function shanghaiMonth(now = new Date()): string {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  return day.slice(0, 7);
}

export async function resolvePlanSelectionAskLimit(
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

    const n = Number(plan?.limits?.monthly_selection_asks);
    return {
      limit:
        Number.isFinite(n) && n >= 0
          ? Math.floor(n)
          : MONTHLY_SELECTION_ASK_LIMIT,
      planCode,
      planName: plan?.name_zh || plan?.name || planCode,
    };
  } catch (e) {
    console.warn("[selection-quota] resolve failed:", e);
    return {
      limit: MONTHLY_SELECTION_ASK_LIMIT,
      planCode: "free",
      planName: "免费版",
    };
  }
}

export async function fetchSelectionAskQuota(): Promise<SelectionAskQuotaStatus> {
  const userId = getCurrentUserId();
  const month = shanghaiMonth();
  if (!userId) {
    return {
      used: 0,
      limit: MONTHLY_SELECTION_ASK_LIMIT,
      remaining: MONTHLY_SELECTION_ASK_LIMIT,
      month,
    };
  }

  const planInfo = await resolvePlanSelectionAskLimit(userId);
  const limit = planInfo.limit;

  const { data, error } = await (supabase as any)
    .from("user_monthly_selection_quota")
    .select("count")
    .eq("user_id", userId)
    .eq("month", month)
    .maybeSingle();

  if (error) {
    console.warn("[selection-quota] fetch failed:", error.message);
    return {
      used: 0,
      limit,
      remaining: limit,
      month,
      planCode: planInfo.planCode,
      planName: planInfo.planName,
    };
  }

  const used = Math.min(limit, Number(data?.count ?? 0));
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    month,
    planCode: planInfo.planCode,
    planName: planInfo.planName,
  };
}

export class SelectionAskLimitError extends Error {
  readonly code = SELECTION_ASK_LIMIT_CODE;
  readonly limit: number;
  readonly used: number;

  constructor(message: string, opts?: { limit?: number; used?: number }) {
    super(message);
    this.name = "SelectionAskLimitError";
    this.limit = opts?.limit ?? MONTHLY_SELECTION_ASK_LIMIT;
    this.used = opts?.used ?? MONTHLY_SELECTION_ASK_LIMIT;
  }
}

export function isSelectionAskLimitError(
  err: unknown,
): err is SelectionAskLimitError {
  return (
    err instanceof SelectionAskLimitError ||
    (err instanceof Error &&
      (err.message.includes(SELECTION_ASK_LIMIT_CODE) ||
        err.message.includes("选区询问额度") ||
        err.message.includes("Selection ask limit")))
  );
}

export async function assertSelectionAskQuotaAvailable(): Promise<SelectionAskQuotaStatus> {
  const status = await fetchSelectionAskQuota();
  if (status.remaining <= 0) {
    throw new SelectionAskLimitError(
      `选区询问额度已用完（本月 ${status.limit} 次）。请升级套餐或下月再试。`,
      { limit: status.limit, used: status.used },
    );
  }
  return status;
}

/** Consume one selection-ask AI call for the current user/month. */
export async function consumeSelectionAskQuota(): Promise<SelectionAskQuotaStatus> {
  const userId = getCurrentUserId();
  if (!userId) {
    throw new SelectionAskLimitError("请先登录后再使用选区询问");
  }

  const status = await assertSelectionAskQuotaAvailable();
  const month = status.month;
  const next = status.used + 1;
  const db = supabase as any;

  const { data: existing } = await db
    .from("user_monthly_selection_quota")
    .select("count")
    .eq("user_id", userId)
    .eq("month", month)
    .maybeSingle();

  if (existing) {
    const { error } = await db
      .from("user_monthly_selection_quota")
      .update({ count: next, updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("month", month);
    if (error) throw error;
  } else {
    const { error } = await db.from("user_monthly_selection_quota").insert({
      user_id: userId,
      month,
      count: 1,
    });
    if (error) throw error;
  }

  return {
    ...status,
    used: next,
    remaining: Math.max(0, status.limit - next),
  };
}
