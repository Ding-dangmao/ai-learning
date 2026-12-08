// @ts-nocheck
/**
 * Read Learner DNA snapshot. No write side-effects.
 * Cold start: invoke aggregate once then re-read.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ("errorResponse" in authContext) {
      return authContext.errorResponse;
    }
    const { supabaseClient, user } = authContext;

    let snapshot = await loadSnapshot(supabaseClient, user.id);
    let stale = false;

    if (!snapshot?.last_aggregated_at) {
      stale = true;
      await triggerAggregate(supabaseClient, user.id, req);
      snapshot = await loadSnapshot(supabaseClient, user.id);
    } else {
      const ageMs = Date.now() - new Date(snapshot.last_aggregated_at).getTime();
      if (ageMs > 6 * 3600 * 1000) {
        stale = true;
        // soft refresh in background style within request budget
        await triggerAggregate(supabaseClient, user.id, req);
        snapshot = await loadSnapshot(supabaseClient, user.id);
      }
    }

    const { data: foundationProfile } = await supabaseClient
      .from("user_profiles")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();

    const legacy = snapshot?.legacy_flat || defaultLegacyFlat(foundationProfile);
    const dimensions = {
      foundation: snapshot?.foundation || {},
      behavior: snapshot?.behavior || {},
      capability: snapshot?.capability || {},
      preference: snapshot?.preference || {},
      goals: snapshot?.goals || {},
      mastery_summary: snapshot?.mastery_summary || {},
      learning_dna: snapshot?.learning_dna || {},
    };

    return new Response(
      JSON.stringify({
        profile: legacy,
        dimensions,
        confidence: snapshot?.confidence || {},
        profile_version: snapshot?.profile_version || 1,
        last_aggregated_at: snapshot?.last_aggregated_at || null,
        stale,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      },
    );
  } catch (error) {
    console.error("Error in get-user-learning-profile:", error);
    return new Response(
      JSON.stringify({ error: (error as Error)?.message || "Unexpected error" }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 400,
      },
    );
  }
});

async function loadSnapshot(supabaseClient: any, userId: string) {
  const { data } = await supabaseClient
    .from("user_learning_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return data;
}

async function triggerAggregate(supabaseClient: any, userId: string, req: Request) {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) return;

    // Direct internal call via fetch to avoid nested functions.invoke auth issues
    await fetch(`${supabaseUrl}/functions/v1/aggregate-learner-profile`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: req.headers.get("Authorization") || `Bearer ${serviceRoleKey}`,
        "X-Topc-Token": req.headers.get("X-Topc-Token") || "",
        apikey: serviceRoleKey,
      },
      body: JSON.stringify({ user_id: userId, since_hours: 24 * 90 }),
    });
  } catch (err) {
    console.warn("[get-user-learning-profile] aggregate trigger failed", err);
  }
}

function defaultLegacyFlat(profile: any) {
  return {
    avgCompletionTime: 0,
    learningVelocity: "normal",
    optimalSessionLength: 15,
    preferredDifficulty: 3,
    difficultyGap: 0,
    avgSuccessRate: 0,
    prefersAudio: false,
    prefersVisual: false,
    prefersText: true,
    preferredLearningTimes: [],
    devicePreference: null,
    hintUsageRate: 0,
    skipRate: 0,
    exampleUsageRate: 0,
    remediationFrequency: 0,
    failureRecoveryRate: 0,
    conceptsNeedingRemediation: [],
    totalLearningTimeMinutes: profile?.total_learning_time_minutes || 0,
    dailyAverageMinutes: 0,
    longestStreakDays: profile?.longest_streak_days || 0,
    currentStreakDays: profile?.learning_streak_days || 0,
    mostEngagedTopics: [],
    leastEngagedTopics: [],
  };
}
