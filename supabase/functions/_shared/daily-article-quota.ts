import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

/**
 * Default daily full-tutorial limit (one path ≈ 10 outline steps).
 * Per-user limit comes from subscription_plans.limits.daily_tutorial_generations.
 * Current product rule: all tiers temporarily share 3/day.
 */
export const DAILY_ARTICLE_LIMIT = 3;

/** Peek used/limit/remaining for a user today (no consume). */
export async function getDailyTutorialUsage(
  userId: string,
  supabaseUrl: string,
  serviceRoleKey: string,
): Promise<{ used: number; limit: number; remaining: number; day: string }> {
  const limit = await resolveDailyTutorialLimit(userId, supabaseUrl, serviceRoleKey);
  const day = shanghaiDay();
  const client = createClient(supabaseUrl, serviceRoleKey);
  const used = await readDayCount(client, userId, day);
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    day,
  };
}

/** Resolve daily tutorial quota from active subscription plan (fallback: Free / default 3). */
export async function resolveDailyTutorialLimit(
  userId: string,
  supabaseUrl: string,
  serviceRoleKey: string,
): Promise<number> {
  try {
    const client = createClient(supabaseUrl, serviceRoleKey);
    const { data: sub } = await client
      .from("user_subscriptions")
      .select("plan_code")
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle();

    const planCode = sub?.plan_code || "free";
    const { data: plan } = await client
      .from("subscription_plans")
      .select("limits")
      .eq("code", planCode)
      .maybeSingle();

    const n = Number(plan?.limits?.daily_tutorial_generations);
    if (Number.isFinite(n) && n >= 0) return Math.floor(n);
  } catch (e) {
    console.warn("[quota] resolveDailyTutorialLimit failed:", e);
  }
  return DAILY_ARTICLE_LIMIT;
}

export type QuotaResult =
  | { allowed: true; used: number; limit: number; day: string; consumed: boolean }
  | {
      allowed: false;
      used: number;
      limit: number;
      day: string;
      resetAt: string;
      consumed: false;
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

/** Next midnight Asia/Shanghai as ISO string. */
export function shanghaiResetAt(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const y = Number(parts.find((p) => p.type === "year")?.value);
  const m = Number(parts.find((p) => p.type === "month")?.value);
  const d = Number(parts.find((p) => p.type === "day")?.value);
  // Approximate next Shanghai midnight via UTC+8 fixed offset
  const nextMidnightUtcMs = Date.UTC(y, m - 1, d + 1, 0, 0, 0) - 8 * 3600 * 1000;
  return new Date(nextMidnightUtcMs).toISOString();
}

async function readDayCount(
  client: ReturnType<typeof createClient>,
  userId: string,
  day: string,
): Promise<number> {
  const { data, error } = await client
    .from("user_daily_article_quota")
    .select("count")
    .eq("user_id", userId)
    .eq("day", day)
    .maybeSingle();
  if (error) {
    throw new Error(`Quota check failed: ${error.message}`);
  }
  return Number(data?.count ?? 0);
}

/**
 * Atomically consume one daily tutorial slot for a learning path.
 * Same path_id never consumes twice (plan regenerate / step content free).
 */
export async function consumeDailyTutorialSlot(
  userId: string,
  pathId: string,
  supabaseUrl: string,
  serviceRoleKey: string,
  limit = DAILY_ARTICLE_LIMIT,
): Promise<QuotaResult> {
  const day = shanghaiDay();
  const client = createClient(supabaseUrl, serviceRoleKey);

  const { data: already, error: alreadyError } = await client
    .from("user_tutorial_quota_paths")
    .select("path_id")
    .eq("path_id", pathId)
    .maybeSingle();

  if (alreadyError) {
    throw new Error(`Quota path check failed: ${alreadyError.message}`);
  }

  const used = await readDayCount(client, userId, day);

  if (already?.path_id) {
    return { allowed: true, used, limit, day, consumed: false };
  }

  if (used >= limit) {
    return {
      allowed: false,
      used,
      limit,
      day,
      resetAt: shanghaiResetAt(),
      consumed: false,
    };
  }

  const { error: pathInsertError } = await client
    .from("user_tutorial_quota_paths")
    .insert({ path_id: pathId, user_id: userId, day });

  if (pathInsertError) {
    // Concurrent claim for same path — treat as already consumed
    if (pathInsertError.code === "23505") {
      const again = await readDayCount(client, userId, day);
      return { allowed: true, used: again, limit, day, consumed: false };
    }
    throw new Error(`Quota path insert failed: ${pathInsertError.message}`);
  }

  const { data: existing } = await client
    .from("user_daily_article_quota")
    .select("count")
    .eq("user_id", userId)
    .eq("day", day)
    .maybeSingle();

  if (!existing) {
    const { data: inserted, error: insertError } = await client
      .from("user_daily_article_quota")
      .insert({ user_id: userId, day, count: 1, updated_at: new Date().toISOString() })
      .select("count")
      .maybeSingle();

    if (insertError) {
      if (insertError.code === "23505") {
        // Day row raced — fall through to conditional increment
      } else {
        await client.from("user_tutorial_quota_paths").delete().eq("path_id", pathId);
        throw new Error(`Quota insert failed: ${insertError.message}`);
      }
    } else {
      return {
        allowed: true,
        used: Number(inserted?.count ?? 1),
        limit,
        day,
        consumed: true,
      };
    }
  }

  const current = await readDayCount(client, userId, day);
  if (current >= limit) {
    await client.from("user_tutorial_quota_paths").delete().eq("path_id", pathId);
    return {
      allowed: false,
      used: current,
      limit,
      day,
      resetAt: shanghaiResetAt(),
      consumed: false,
    };
  }

  const { data: updated, error: updateError } = await client
    .from("user_daily_article_quota")
    .update({
      count: current + 1,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("day", day)
    .eq("count", current)
    .select("count")
    .maybeSingle();

  if (updateError) {
    await client.from("user_tutorial_quota_paths").delete().eq("path_id", pathId);
    throw new Error(`Quota update failed: ${updateError.message}`);
  }

  if (!updated) {
    // Lost race on counter — retry whole flow
    await client.from("user_tutorial_quota_paths").delete().eq("path_id", pathId);
    return await consumeDailyTutorialSlot(userId, pathId, supabaseUrl, serviceRoleKey, limit);
  }

  return {
    allowed: true,
    used: Number(updated.count),
    limit,
    day,
    consumed: true,
  };
}

/** @deprecated Use consumeDailyTutorialSlot — kept name for older imports. */
export const consumeDailyArticleSlot = async (
  userId: string,
  supabaseUrl: string,
  serviceRoleKey: string,
  limit = DAILY_ARTICLE_LIMIT,
  pathId?: string,
): Promise<QuotaResult> => {
  if (!pathId) {
    throw new Error("pathId is required for tutorial quota");
  }
  return consumeDailyTutorialSlot(userId, pathId, supabaseUrl, serviceRoleKey, limit);
};

/** Refund one slot after a failed plan generation (best-effort). */
export async function refundDailyTutorialSlot(
  userId: string,
  pathId: string,
  supabaseUrl: string,
  serviceRoleKey: string,
): Promise<void> {
  const day = shanghaiDay();
  const client = createClient(supabaseUrl, serviceRoleKey);

  const { data: pathRow } = await client
    .from("user_tutorial_quota_paths")
    .select("path_id, day")
    .eq("path_id", pathId)
    .maybeSingle();

  if (!pathRow) return;

  await client.from("user_tutorial_quota_paths").delete().eq("path_id", pathId);

  const refundDay = String(pathRow.day || day);
  const { data } = await client
    .from("user_daily_article_quota")
    .select("count")
    .eq("user_id", userId)
    .eq("day", refundDay)
    .maybeSingle();
  const used = Number(data?.count ?? 0);
  if (used <= 0) return;
  await client
    .from("user_daily_article_quota")
    .update({
      count: used - 1,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("day", refundDay)
    .eq("count", used);
}

/** @deprecated Use refundDailyTutorialSlot */
export async function refundDailyArticleSlot(
  userId: string,
  supabaseUrl: string,
  serviceRoleKey: string,
  pathId?: string,
): Promise<void> {
  if (!pathId) return;
  await refundDailyTutorialSlot(userId, pathId, supabaseUrl, serviceRoleKey);
}

/** Resolve learning_paths.user_id for a step. */
export async function resolvePathOwnerUserId(
  stepId: string,
  supabaseUrl: string,
  serviceRoleKey: string,
): Promise<{ userId: string; pathId: string } | null> {
  const client = createClient(supabaseUrl, serviceRoleKey);
  const { data: step, error: stepError } = await client
    .from("learning_steps")
    .select("path_id")
    .eq("id", stepId)
    .maybeSingle();

  if (stepError || !step?.path_id) {
    console.warn("[quota] resolve step failed:", stepError?.message);
    return null;
  }

  const pathId = String(step.path_id);
  const { data: path, error: pathError } = await client
    .from("learning_paths")
    .select("user_id")
    .eq("id", pathId)
    .maybeSingle();

  if (pathError || !path?.user_id) {
    console.warn("[quota] resolve path owner failed:", pathError?.message);
    return null;
  }

  return { userId: String(path.user_id), pathId };
}
