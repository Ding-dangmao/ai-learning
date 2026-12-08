// @ts-nocheck
/**
 * Learner DNA aggregator: events (+ legacy tables) → six-dimension snapshot.
 * Writes user_learning_profiles, user_knowledge_mastery, user_skill_profiles,
 * profile_evidence, and syncs streak/total time onto user_profiles.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";

const HALF_LIFE_BEHAVIOR_DAYS = 30;
const HALF_LIFE_PREFERENCE_DAYS = 60;
const FORGET_LAMBDA_PER_DAY = 0.02;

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

    let sinceHours = 24 * 90;
    let targetUserId = user.id;
    try {
      const body = await req.json();
      if (body?.since_hours) sinceHours = Number(body.since_hours) || sinceHours;
      // service paths may pass user_id; still scope to auth user for safety
      if (body?.user_id && body.user_id === user.id) targetUserId = body.user_id;
    } catch {
      // empty ok
    }

    const sinceIso = new Date(Date.now() - sinceHours * 3600 * 1000).toISOString();

    const [
      { data: events },
      { data: profile },
      { data: sessions },
      { data: progress },
      { data: workOutputs },
      { data: paths },
      { data: goals },
      { data: behaviorLogs },
    ] = await Promise.all([
      supabaseClient
        .from("learning_events")
        .select("*")
        .eq("user_id", targetUserId)
        .gte("occurred_at", sinceIso)
        .order("occurred_at", { ascending: false })
        .limit(2000),
      supabaseClient.from("user_profiles").select("*").eq("user_id", targetUserId).maybeSingle(),
      supabaseClient
        .from("learning_sessions")
        .select("*")
        .eq("user_id", targetUserId)
        .order("started_at", { ascending: false })
        .limit(500),
      supabaseClient.from("progress_tracking").select("*").eq("user_id", targetUserId),
      supabaseClient.from("work_outputs").select("*").eq("user_id", targetUserId),
      supabaseClient
        .from("learning_paths")
        .select("id,topic,tags,is_completed")
        .eq("user_id", targetUserId),
      supabaseClient
        .from("user_learning_goals")
        .select("*")
        .eq("user_id", targetUserId)
        .eq("status", "active"),
      supabaseClient
        .from("behavior_logs")
        .select("*")
        .eq("user_id", targetUserId)
        .order("timestamp", { ascending: false })
        .limit(250),
    ]);

    const now = Date.now();
    const eventRows = events || [];
    const sessionRows = sessions || [];
    const progressRows = progress || [];
    const workRows = workOutputs || [];
    const pathRows = paths || [];
    const goalRows = goals || [];
    const behaviorRows = behaviorLogs || [];

    const timeStats = computeLearningTimeStats(sessionRows);
    const longestStreakDays = Math.max(
      timeStats.longestStreakDays,
      profile?.longest_streak_days || 0,
    );

    // --- foundation (declared) ---
    const foundation = {
      background: profile?.background || {
        role: profile?.role,
        industry: profile?.industry,
        experience_level: profile?.experience_level,
      },
      skill_self_assessment: profile?.skill_self_assessment || {
        skill_data: profile?.skill_data,
        skill_apps: profile?.skill_apps,
        skill_automation: profile?.skill_automation,
        skill_ai_reasoning: profile?.skill_ai_reasoning,
      },
      learning_goals: profile?.learning_goals || {
        short_term: profile?.goals_short_term,
        long_term: profile?.goals_long_term,
        immediate_challenge: profile?.immediate_challenge,
      },
      target_level: profile?.target_level || profile?.experience_level || null,
      daily_learning_time_minutes: profile?.daily_learning_time_minutes || null,
      preferred_learning_style: {
        learning_style: profile?.learning_style,
        preferred_pace: profile?.preferred_pace,
        preferred_formats: profile?.preferred_formats,
      },
      content_style: {
        default_content_style: profile?.default_content_style,
        default_content_length: profile?.default_content_length,
        default_content_complexity: profile?.default_content_complexity,
        default_preferred_examples: profile?.default_preferred_examples,
        default_learning_approach: profile?.default_learning_approach,
      },
      onboarding_version: profile?.content_style_setup_version || 0,
    };

    // --- behavior with decay ---
    const behavior = buildBehaviorDimension(eventRows, sessionRows, behaviorRows, now);

    // --- capability ---
    const capability = buildCapabilityDimension(eventRows, progressRows, workRows, now);

    // --- preference (declared + observed effects) ---
    const preference = buildPreferenceDimension(profile, sessionRows, behaviorRows, eventRows, now);

    // --- goals ---
    const goalsDim = {
      active: goalRows,
      declared_short_term: profile?.goals_short_term || null,
      declared_long_term: profile?.goals_long_term || null,
      immediate_challenge: profile?.immediate_challenge || null,
    };

    // --- mastery updates ---
    const masteryUpdates = await upsertMasteryFromEvidence(
      supabaseClient,
      targetUserId,
      eventRows,
      progressRows,
      workRows,
      pathRows,
      now,
    );

    // Resolve step:<uuid> / bare UUIDs → human titles for DNA UI (never show raw hashes)
    const labeledMastery = await attachMasteryLabels(supabaseClient, masteryUpdates);

    const lowSorted = labeledMastery
      .filter((m) => m.mastery_score < 50)
      .sort((a, b) => {
        // Prefer concept/skill labels over raw step completions for DNA chips
        const rank = (m: any) => {
          const k = String(m.knowledge_key || "");
          if (k.startsWith("concept:") || k.startsWith("skill:")) return 0;
          if (k.startsWith("step:")) return 2;
          return 1;
        };
        return rank(a) - rank(b) || a.mastery_score - b.mastery_score;
      });

    const mastery_summary = {
      tracked_keys: labeledMastery.length,
      low_mastery: lowSorted.slice(0, 10),
      high_forgetting_risk: labeledMastery
        .filter((m) => m.forgetting_risk > 0.4)
        .slice(0, 10),
      avg_mastery:
        labeledMastery.length > 0
          ? round(
            labeledMastery.reduce((s, m) => s + m.mastery_score, 0) / labeledMastery.length,
            1,
          )
          : null,
    };

    // --- skill profiles (observed from tags) ---
    await upsertSkillProfiles(supabaseClient, targetUserId, pathRows, workRows, profile);

    // --- learning_dna summary (NOT a single score) ---
    const learning_dna = {
      learning_velocity: capability.learning_velocity,
      independence: capability.independence,
      persistence: capability.persistence,
      preferred_difficulty: preference.observed_difficulty ?? preference.declared_difficulty ?? 3,
      optimal_session_minutes: behavior.optimal_session_minutes,
      active_vs_wall_ratio: behavior.active_vs_wall_ratio,
    };

    const confidence = {
      foundation: profile ? 0.9 : 0.2,
      behavior: clamp01(eventRows.length / 40 + sessionRows.length / 20),
      capability: clamp01(progressRows.length / 20 + workRows.length / 5),
      preference: clamp01((profile?.default_content_style ? 0.4 : 0) + sessionRows.length / 30),
      goals: goalRows.length || profile?.goals_short_term ? 0.7 : 0.2,
      mastery: clamp01(masteryUpdates.length / 15),
    };

    const legacy_flat = {
      avgCompletionTime: capability.avg_completion_time,
      learningVelocity: capability.learning_velocity,
      optimalSessionLength: behavior.optimal_session_minutes,
      preferredDifficulty: learning_dna.preferred_difficulty,
      difficultyGap: capability.difficulty_gap,
      avgSuccessRate: capability.avg_success_rate,
      prefersAudio: preference.prefers_audio,
      prefersVisual: preference.prefers_visual,
      prefersText: preference.prefers_text,
      preferredLearningTimes: behavior.preferred_learning_times,
      devicePreference: behavior.device_preference,
      hintUsageRate: capability.hint_dependency,
      skipRate: capability.skip_rate,
      exampleUsageRate: capability.example_usage_rate,
      remediationFrequency: capability.remediation_frequency,
      failureRecoveryRate: capability.failure_recovery_rate,
      conceptsNeedingRemediation: capability.concepts_needing_remediation,
      totalLearningTimeMinutes: timeStats.totalLearningTimeMinutes,
      dailyAverageMinutes: timeStats.dailyAverageMinutes,
      longestStreakDays: longestStreakDays,
      currentStreakDays: timeStats.currentStreakDays,
      mostEngagedTopics: behavior.most_engaged_topics,
      leastEngagedTopics: behavior.least_engaged_topics,
    };

    const snapshot = {
      user_id: targetUserId,
      profile_version: 1,
      foundation,
      behavior,
      capability,
      preference,
      goals: goalsDim,
      mastery_summary,
      learning_dna,
      confidence,
      data_window: { start: sinceIso, end: new Date().toISOString() },
      legacy_flat,
      last_aggregated_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const { error: upsertError } = await supabaseClient
      .from("user_learning_profiles")
      .upsert(snapshot, { onConflict: "user_id" });

    if (upsertError) {
      console.error("[aggregate] upsert profile", upsertError);
      throw upsertError;
    }

    // Sync counters onto declared profile (side effect lives here, not on read)
    await supabaseClient
      .from("user_profiles")
      .update({
        total_learning_time_minutes: timeStats.totalLearningTimeMinutes,
        learning_streak_days: timeStats.currentStreakDays,
        longest_streak_days: longestStreakDays,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", targetUserId);

    // Evidence samples
    const evidenceRows = [];
    if (capability.independence != null) {
      evidenceRows.push({
        user_id: targetUserId,
        dimension: "capability",
        claim_key: "independence",
        claim_value: { score: capability.independence },
        summary: `independence=${capability.independence} from independent vs assisted successes`,
      });
    }
    for (const m of labeledMastery.slice(0, 5)) {
      evidenceRows.push({
        user_id: targetUserId,
        dimension: "mastery",
        claim_key: m.knowledge_key,
        claim_value: {
          mastery_score: m.mastery_score,
          label: m.label,
          U: m.understanding,
          A: m.application,
          T: m.transfer,
          R: m.retention,
          confidence: m.confidence,
        },
        summary: `mastery ${m.label || m.knowledge_key}=${m.mastery_score}`,
      });
    }
    if (evidenceRows.length) {
      await supabaseClient.from("profile_evidence").insert(evidenceRows);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        profile_version: 1,
        last_aggregated_at: snapshot.last_aggregated_at,
        confidence,
        mastery_updated: masteryUpdates.length,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("[aggregate-learner-profile]", error);
    return new Response(
      JSON.stringify({ ok: false, error: (error as Error)?.message || "Unexpected error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});

/** Attach human-readable labels; step:<uuid> → learning_steps.title. */
async function attachMasteryLabels(supabaseClient: any, rows: any[]) {
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const stepIds: string[] = [];
  for (const m of rows) {
    const key = String(m.knowledge_key || "");
    const fromStep = key.startsWith("step:") ? key.slice(5) : null;
    const id = fromStep || (uuidRe.test(key) ? key : null);
    if (id) stepIds.push(id);
  }
  const uniqueIds = [...new Set(stepIds)];
  const titleById = new Map<string, string>();
  if (uniqueIds.length) {
    const { data: steps } = await supabaseClient
      .from("learning_steps")
      .select("id, title")
      .in("id", uniqueIds);
    for (const s of steps || []) {
      if (s?.id && s?.title) titleById.set(String(s.id), String(s.title));
    }
  }

  return rows.map((m) => {
    const key = String(m.knowledge_key || "");
    const fromStep = key.startsWith("step:") ? key.slice(5) : null;
    const id = fromStep || (uuidRe.test(key) ? key : null);
    let label = m.label || null;
    if (!label && id && titleById.has(id)) {
      label = titleById.get(id);
    } else if (!label) {
      label = humanizeKnowledgeKey(key);
    }
    return { ...m, label };
  });
}

function humanizeKnowledgeKey(key: string) {
  if (!key) return "未命名知识点";
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRe.test(key) || /^step:[0-9a-f-]{36}$/i.test(key)) {
    return "章节掌握（待测评）";
  }
  return key
    .replace(/^skill:/i, "")
    .replace(/^concept:/i, "")
    .replace(/^domain:/i, "")
    .replace(/^step:/i, "")
    .replace(/[-_]/g, " ")
    .trim() || "未命名知识点";
}

function round(n: number, d = 2) {
  const p = 10 ** d;
  return Math.round(n * p) / p;
}
function clamp01(n: number) {
  return Math.max(0, Math.min(1, n));
}
function decayWeight(ageDays: number, halfLifeDays: number) {
  return Math.pow(2, -ageDays / halfLifeDays);
}
function ageDays(iso: string, now: number) {
  return Math.max(0, (now - new Date(iso).getTime()) / 86400000);
}
function avg(nums: number[], fallback = 0) {
  if (!nums.length) return fallback;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/** Wall-clock session length (opened → closed). */
function sessionWallSeconds(session: any): number {
  if (typeof session?.duration_seconds === "number" && session.duration_seconds >= 0) {
    return session.duration_seconds;
  }
  if (session?.started_at && session?.ended_at) {
    return Math.max(
      0,
      Math.round((new Date(session.ended_at).getTime() - new Date(session.started_at).getTime()) / 1000),
    );
  }
  return 0;
}

/**
 * Active learning seconds: visible + interactive time.
 * Always capped by wall-clock so active/wall never exceeds 1.
 */
function sessionActiveSeconds(session: any): number {
  const wall = sessionWallSeconds(session);
  const raw =
    typeof session?.active_seconds === "number" && session.active_seconds > 0
      ? session.active_seconds
      : wall;
  if (wall <= 0) return Math.max(0, raw);
  return Math.min(raw, wall);
}

/** @deprecated alias — prefer sessionActiveSeconds / sessionWallSeconds */
function sessionDurationSeconds(session: any): number {
  return sessionActiveSeconds(session);
}

function computeLearningTimeStats(sessions: any[]) {
  const byDay = new Map<string, number>();
  let totalSeconds = 0;
  for (const s of sessions) {
    const sec = sessionDurationSeconds(s);
    totalSeconds += sec;
    if (!s.started_at) continue;
    const day = new Date(s.started_at).toISOString().slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + sec);
  }
  const days = [...byDay.keys()].sort();
  let currentStreak = 0;
  let longest = 0;
  let run = 0;
  const today = new Date().toISOString().slice(0, 10);
  const daySet = new Set(days);
  // current streak walking backward from today/yesterday
  let cursor = new Date();
  for (let i = 0; i < 400; i++) {
    const key = cursor.toISOString().slice(0, 10);
    if (daySet.has(key)) {
      currentStreak++;
      cursor.setDate(cursor.getDate() - 1);
    } else if (i === 0) {
      // allow starting from yesterday
      cursor.setDate(cursor.getDate() - 1);
      continue;
    } else break;
  }
  for (const d of days) {
    if (!run) {
      run = 1;
    } else {
      const prev = new Date(d);
      prev.setDate(prev.getDate() - 1);
      const prevKey = prev.toISOString().slice(0, 10);
      // check consecutive with previous day in sorted list
      run = days.includes(prevKey) || true ? run + 1 : 1;
    }
    // simpler consecutive scan
  }
  // recompute longest properly
  run = 0;
  let prevDate: string | null = null;
  for (const d of days) {
    if (!prevDate) {
      run = 1;
    } else {
      const expected = new Date(prevDate);
      expected.setDate(expected.getDate() + 1);
      run = expected.toISOString().slice(0, 10) === d ? run + 1 : 1;
    }
    longest = Math.max(longest, run);
    prevDate = d;
  }

  const dayCount = Math.max(byDay.size, 1);
  return {
    totalLearningTimeMinutes: Math.round(totalSeconds / 60),
    dailyAverageMinutes: Math.round(totalSeconds / 60 / dayCount),
    currentStreakDays: currentStreak,
    longestStreakDays: Math.max(longest, currentStreak),
  };
}

function buildBehaviorDimension(events: any[], sessions: any[], behaviorLogs: any[], now: number) {
  const activeTicks = events.filter((e) => e.event_type === "active_time_tick");
  let weightedActive = 0;
  let wSum = 0;
  for (const e of activeTicks) {
    const w = decayWeight(ageDays(e.occurred_at, now), HALF_LIFE_BEHAVIOR_DAYS);
    weightedActive += (Number(e.payload?.active_seconds) || 0) * w;
    wSum += w;
  }
  const wall = sessions.reduce((s, x) => s + sessionWallSeconds(x), 0);
  const active = sessions.reduce((s, x) => s + sessionActiveSeconds(x), 0);
  // optimal session uses wall-clock averages (not active-only)
  const durations = sessions.map(sessionWallSeconds).filter((n) => n > 0);
  const hours = sessions
    .map((s) => (s.started_at ? new Date(s.started_at).getHours() : null))
    .filter((h) => typeof h === "number") as number[];
  const hourCounts: Record<number, number> = {};
  hours.forEach((h) => {
    hourCounts[h] = (hourCounts[h] || 0) + 1;
  });
  const preferred_learning_times = Object.entries(hourCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([h]) => `${String(h).padStart(2, "0")}:00`);

  const deviceCounts: Record<string, number> = {};
  sessions.forEach((s) => {
    if (s.device_type) deviceCounts[s.device_type] = (deviceCounts[s.device_type] || 0) + 1;
  });
  const device_preference =
    Object.entries(deviceCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  const retries = events.filter((e) => e.event_type === "task_attempted" || e.event_type === "task_failed").length;
  const completes = events.filter((e) => e.event_type === "task_completed" || e.event_type === "content_completed").length;
  const searches = behaviorLogs.filter((b) => b.action_type === "search").length;

  // topic engagement from sessions + paths would need join; keep from session path counts later
  return {
    active_learning_seconds_weighted: Math.round(weightedActive),
    optimal_session_minutes: Math.max(Math.round(avg(durations, 300) / 60), 5),
    // Cap at 1.0 — active cannot exceed wall after sessionActiveSeconds clamp
    active_vs_wall_ratio: wall > 0 ? round(Math.min(1, active / wall), 2) : null,
    retry_rate: completes > 0 ? round(retries / Math.max(completes, 1), 2) : 0,
    search_frequency: searches,
    preferred_learning_times,
    device_preference,
    most_engaged_topics: [],
    least_engaged_topics: [],
    event_count_window: events.length,
  };
}

function buildCapabilityDimension(events: any[], progress: any[], work: any[], now: number) {
  const completionTimes = progress
    .map((p) => Number(p.completion_time))
    .filter((n) => Number.isFinite(n));
  const avg_completion_time = Math.round(avg(completionTimes, 0));
  const learning_velocity =
    avg_completion_time > 0 && avg_completion_time < 240
      ? "fast"
      : avg_completion_time > 600
      ? "deliberate"
      : "normal";

  const successRates = progress.map((p) => Number(p.success_rate)).filter((n) => Number.isFinite(n));
  const avg_success_rate = round(avg(successRates, 0), 1);

  const totalAttempts = progress.reduce((s, p) => s + (p.attempts_count || 1), 0) || 1;
  const hint_dependency = round(
    progress.reduce((s, p) => s + (p.hints_requested || 0), 0) / totalAttempts,
    2,
  );
  const skip_rate = round(progress.filter((p) => p.skipped).length / Math.max(progress.length, 1), 2);
  const example_usage_rate = round(
    progress.reduce((s, p) => s + (p.examples_viewed || 0), 0) / Math.max(progress.length, 1),
    2,
  );
  const remediation_frequency = round(
    progress.filter((p) => p.remediation_needed).length / Math.max(progress.length, 1),
    2,
  );

  const independent = events.filter(
    (e) =>
      (e.event_type === "task_completed") &&
      Number(e.payload?.hints_used || 0) === 0 &&
      e.payload?.success !== false,
  ).length;
  const assisted = events.filter(
    (e) => e.event_type === "task_completed" && Number(e.payload?.hints_used || 0) > 0,
  ).length;
  const failures = events.filter((e) => e.event_type === "task_failed").length;
  const independence = clamp01(independent / Math.max(independent + assisted + 1, 1));
  const persistence = clamp01((independent + assisted) / Math.max(failures + independent + assisted, 1));

  const userDiff = avg(
    progress.map((p) => Number(p.difficulty_rating)).filter((n) => Number.isFinite(n)),
    3,
  );
  const sysDiff = avg(
    progress.map((p) => Number(p.system_difficulty_rating)).filter((n) => Number.isFinite(n)),
    3,
  );

  const scores = work
    .map((w) => Number(w.auto_score ?? w.manual_score))
    .filter((n) => Number.isFinite(n));

  return {
    avg_completion_time,
    learning_velocity,
    avg_success_rate,
    hint_dependency,
    skip_rate,
    example_usage_rate,
    remediation_frequency,
    failure_recovery_rate: round(independent / Math.max(failures, 1), 2),
    independence: round(independence, 2),
    persistence: round(persistence, 2),
    problem_solving: scores.length ? round(avg(scores) / 100, 2) : null,
    transfer_ability: null,
    difficulty_gap: round(userDiff - sysDiff, 1),
    concepts_needing_remediation: [],
    comprehension_speed: learning_velocity,
  };
}

function buildPreferenceDimension(profile: any, sessions: any[], behaviorLogs: any[], events: any[], now: number) {
  const totalSessions = Math.max(sessions.length, 1);
  const prefers_audio =
    sessions.filter((s) => s.audio_played).length / totalSessions >= 0.3;
  const prefers_text =
    sessions.filter((s) => (s.content_scrolled_percent || 0) > 60).length / totalSessions >= 0.4;
  const exampleEvents = events.filter((e) => e.event_type === "example_viewed").length;
  const prefers_visual = !prefers_audio && exampleEvents >= 3;

  // Observed difficulty from recent progress-like events
  const recentDiff = events
    .filter((e) => e.payload?.difficulty != null)
    .map((e) => ({
      d: Number(e.payload.difficulty),
      w: decayWeight(ageDays(e.occurred_at, now), HALF_LIFE_PREFERENCE_DAYS),
    }))
    .filter((x) => Number.isFinite(x.d));
  let observed_difficulty = null;
  if (recentDiff.length) {
    const sw = recentDiff.reduce((s, x) => s + x.w, 0) || 1;
    observed_difficulty = round(recentDiff.reduce((s, x) => s + x.d * x.w, 0) / sw, 1);
  }

  // LI-D: reading / code practice → observed preference with sample thresholds
  const reading = events.filter((e) => e.event_type === "content_reading_progress");
  const codeActs = events.filter((e) => e.event_type === "code_practice_activity");
  const deepReads = reading.filter(
    (e) => Number(e.payload?.active_seconds || 0) >= 45 || Number(e.payload?.scroll_percent || 0) >= 70,
  ).length;
  const revisits = reading.filter((e) => e.payload?.revisit === true).length;
  const runCount = codeActs.reduce((s, e) => s + Number(e.payload?.run_count || 0), 0);
  const hintCount = codeActs.reduce((s, e) => s + Number(e.payload?.hint_count || 0), 0);

  let stylePreference = "balanced";
  if (deepReads >= 3 && runCount < 2) stylePreference = "text_deep_read";
  else if (runCount >= 3) stylePreference = "hands_on_code";
  else if (exampleEvents >= 4) stylePreference = "example_driven";
  else if (prefers_audio) stylePreference = "audio";
  else if (prefers_visual) stylePreference = "visual";

  const sampleCount = reading.length + codeActs.length + exampleEvents;
  // 1–2 observe / 3–5 early / 6+ medium confidence — never claim high from browsing alone
  let prefConfidence = 0;
  if (sampleCount >= 6) prefConfidence = 0.55;
  else if (sampleCount >= 3) prefConfidence = 0.35;
  else if (sampleCount >= 1) prefConfidence = 0.15;

  const observed = {
    preference: stylePreference,
    confidence: prefConfidence,
    sample_count: sampleCount,
    source: "behavior_events",
    signals: {
      deep_reads: deepReads,
      revisits,
      code_runs: runCount,
      code_hints: hintCount,
      examples_viewed: exampleEvents,
      prefers_audio,
      prefers_text,
      prefers_visual,
    },
    // Explicit: more examples ≠ higher programming ability
    does_not_raise_skill: true,
  };

  return {
    declared: {
      learning_style: profile?.learning_style,
      preferred_pace: profile?.preferred_pace,
      preferred_formats: profile?.preferred_formats,
      content_style: profile?.default_content_style,
      content_length: profile?.default_content_length,
      content_complexity: profile?.default_content_complexity,
      preferred_examples: profile?.default_preferred_examples,
      learning_approach: profile?.default_learning_approach,
      code_language: profile?.default_code_language,
    },
    observed: sampleCount > 0 ? observed : {
      preference: null,
      confidence: 0,
      sample_count: 0,
      source: "behavior_events",
      signals: observed.signals,
      does_not_raise_skill: true,
    },
    prefers_audio,
    prefers_visual,
    prefers_text: prefers_text && !prefers_audio && !prefers_visual,
    observed_difficulty,
    declared_difficulty: 3,
    format_effectiveness: {},
  };
}

async function upsertMasteryFromEvidence(
  supabaseClient: any,
  userId: string,
  events: any[],
  progress: any[],
  work: any[],
  paths: any[],
  now: number,
) {
  const byKey = new Map<string, any>();

  const touch = (key: string) => {
    if (!byKey.has(key)) {
      byKey.set(key, {
        knowledge_key: key,
        understanding: 0,
        application: 0,
        transfer: 0,
        retention: 50,
        attempts: 0,
        correct_attempts: 0,
        independent_successes: 0,
        assisted_successes: 0,
        evidence_count: 0,
        last_practiced_at: null,
        last_verified_at: null,
      });
    }
    return byKey.get(key);
  };

  for (const e of events) {
    const key =
      e.context?.knowledge_key ||
      (e.context?.step_id ? `step:${e.context.step_id}` : null) ||
      (Array.isArray(e.payload?.skill_tags) && e.payload.skill_tags[0]
        ? `skill:${e.payload.skill_tags[0]}`
        : null);
    if (!key) continue;
    const row = touch(key);
    row.evidence_count += 1;
    row.last_practiced_at = e.occurred_at;
    row.attempts += Number(e.payload?.attempts || 1);

    // LI-B gate: content/task completion is NOT verified mastery.
    // Completion may only contribute a tiny low-confidence understanding observation.
    if (e.event_type === "content_completed" || e.event_type === "question_answered") {
      const success = e.payload?.success !== false;
      row.understanding = Math.min(100, row.understanding + (success ? 4 : 1));
      // deliberately do NOT bump application / last_verified_at
    }
    if (e.event_type === "task_completed") {
      const success = e.payload?.success !== false;
      if (success) {
        row.understanding = Math.min(100, row.understanding + 3);
        // no application / independent_successes from bare completion
      }
    }
    // Assessment evidence is owned by update-knowledge-mastery; keep aggregate merge-safe:
    // merge existing DB mastery later rather than overwriting verified scores downward.
    if (e.event_type === "assessment_submitted") {
      row.evidence_count += 1;
    }
    // Projects still count as transfer when scored/submitted (work product), not mere step complete.
    if (e.event_type === "project_evaluated") {
      const score = Number(e.payload?.score);
      if (Number.isFinite(score) && score >= 60) {
        row.transfer = Math.min(100, row.transfer + 12);
        row.application = Math.min(100, row.application + 8);
        row.last_verified_at = e.occurred_at;
        row.correct_attempts += 1;
        row.independent_successes += 1;
      }
    }
  }

  // path completion alone: tiny understanding observation, never verified
  for (const p of paths) {
    if (!p.is_completed) continue;
    const tags = Array.isArray(p.tags) ? p.tags : [];
    for (const tag of tags.slice(0, 6)) {
      const row = touch(`skill:${String(tag).toLowerCase()}`);
      row.understanding = Math.min(100, Math.max(row.understanding, 15));
      row.evidence_count += 1;
    }
  }

  // Work outputs with auto/manual score may raise application; unscored tags = observation only
  for (const w of work) {
    const tags = Array.isArray(w.skill_tags_used) ? w.skill_tags_used : [];
    const score = Number(w.auto_score ?? w.manual_score);
    for (const tag of tags) {
      const row = touch(`skill:${String(tag).toLowerCase()}`);
      row.evidence_count += 1;
      if (Number.isFinite(score) && score >= 60) {
        row.application = Math.min(100, Math.max(row.application, score));
        row.transfer = Math.min(100, row.transfer + 10);
        row.last_verified_at = w.updated_at || w.created_at;
      } else {
        row.understanding = Math.min(100, Math.max(row.understanding, 20));
      }
    }
  }

  const results = [];
  for (const row of byKey.values()) {
    // retention decays from last verified/practiced
    const last = row.last_verified_at || row.last_practiced_at;
    const dt = last ? ageDays(last, now) : 30;
    const m0 = Math.max(row.understanding, row.application, 1) / 100;
    const forgetting_risk = round(1 - m0 * Math.exp(-FORGET_LAMBDA_PER_DAY * dt), 3);
    row.retention = round(Math.max(0, 100 * (1 - forgetting_risk)), 1);

    // Without verified evidence (assessment/project), cap application & confidence hard
    const hasVerified =
      Boolean(row.last_verified_at) || row.independent_successes > 0 || Number(row.transfer) > 0;
    if (!hasVerified) {
      row.application = Math.min(row.application, 15);
      row.transfer = Math.min(row.transfer, 10);
    }
    const U = row.understanding;
    const A = row.application;
    const T = row.transfer;
    const R = row.retention;
    const mastery_score = round(0.25 * U + 0.35 * A + 0.25 * T + 0.15 * R, 1);
    // Completion-only → very low confidence; must not look mastered
    const confidence = hasVerified
      ? clamp01(row.evidence_count / 6)
      : clamp01(Math.min(0.35, row.evidence_count / 20));

    // Merge: never overwrite higher verified scores written by update-knowledge-mastery
    const { data: existing } = await supabaseClient
      .from("user_knowledge_mastery")
      .select("*")
      .eq("user_id", userId)
      .eq("knowledge_key", row.knowledge_key)
      .maybeSingle();

    const mergeNum = (next: number, prev: number | null | undefined, takeMax: boolean) => {
      if (prev == null || !Number.isFinite(Number(prev))) return next;
      return takeMax ? Math.max(next, Number(prev)) : next;
    };

    const payload = {
      user_id: userId,
      knowledge_key: row.knowledge_key,
      mastery_score: mergeNum(mastery_score, existing?.mastery_score, true),
      understanding: mergeNum(round(U, 1), existing?.understanding, true),
      application: mergeNum(round(row.application, 1), existing?.application, hasVerified),
      transfer: mergeNum(round(row.transfer, 1), existing?.transfer, true),
      retention: round(R, 1),
      confidence: mergeNum(round(confidence, 2), existing?.confidence, true),
      attempts: Math.max(row.attempts, Number(existing?.attempts || 0)),
      correct_attempts: Math.max(row.correct_attempts, Number(existing?.correct_attempts || 0)),
      independent_successes: Math.max(
        row.independent_successes,
        Number(existing?.independent_successes || 0),
      ),
      assisted_successes: Math.max(row.assisted_successes, Number(existing?.assisted_successes || 0)),
      last_practiced_at: row.last_practiced_at || existing?.last_practiced_at || null,
      last_verified_at: row.last_verified_at || existing?.last_verified_at || null,
      forgetting_risk,
      evidence_count: Math.max(row.evidence_count, Number(existing?.evidence_count || 0)),
      updated_at: new Date().toISOString(),
    };
    // Recompute mastery from merged UATR
    payload.mastery_score = round(
      0.25 * payload.understanding +
        0.35 * payload.application +
        0.25 * payload.transfer +
        0.15 * payload.retention,
      1,
    );
    await supabaseClient
      .from("user_knowledge_mastery")
      .upsert(payload, { onConflict: "user_id,knowledge_key" });
    results.push(payload);
  }
  return results;
}

async function upsertSkillProfiles(
  supabaseClient: any,
  userId: string,
  paths: any[],
  work: any[],
  profile: any,
) {
  const map = new Map<string, any>();
  const touch = (key: string) => {
    if (!map.has(key)) {
      map.set(key, {
        skill_key: key,
        declared_level: null,
        observed_level: null,
        verified_level: null,
        confidence: 0,
        evidence_count: 0,
      });
    }
    return map.get(key);
  };

  if (profile?.skill_self_assessment && typeof profile.skill_self_assessment === "object") {
    for (const [k, v] of Object.entries(profile.skill_self_assessment)) {
      const row = touch(String(k));
      row.declared_level = Number(v);
    }
  } else {
    for (const [k, v] of Object.entries({
      skill_data: profile?.skill_data,
      skill_apps: profile?.skill_apps,
      skill_automation: profile?.skill_automation,
      skill_ai_reasoning: profile?.skill_ai_reasoning,
    })) {
      if (v != null) touch(k).declared_level = Number(v);
    }
  }

  // Path exposure → weak observation only; never verified from completion
  for (const p of paths) {
    const tags = Array.isArray(p.tags) ? p.tags : [];
    for (const tag of tags) {
      const row = touch(String(tag).toLowerCase());
      row.evidence_count += 1;
      row.observed_level = Math.max(row.observed_level || 0, p.is_completed ? 25 : 10);
      // preserve existing metadata.level if already set by update-skill-profile
    }
  }
  for (const w of work) {
    const tags = Array.isArray(w.skill_tags_used) ? w.skill_tags_used : [];
    const score = Number(w.auto_score ?? w.manual_score);
    for (const tag of tags) {
      const row = touch(String(tag).toLowerCase());
      row.evidence_count += 1;
      if (Number.isFinite(score) && score >= 60) {
        row.verified_level = Math.max(row.verified_level || 0, score);
        row.observed_level = Math.max(row.observed_level || 0, score);
      } else {
        row.observed_level = Math.max(row.observed_level || 0, 20);
      }
    }
  }

  for (const row of map.values()) {
    const { data: existing } = await supabaseClient
      .from("user_skill_profiles")
      .select("*")
      .eq("user_id", userId)
      .eq("skill_key", row.skill_key)
      .maybeSingle();

    const verified = Math.max(Number(row.verified_level || 0), Number(existing?.verified_level || 0)) || null;
    const observed = Math.max(Number(row.observed_level || 0), Number(existing?.observed_level || 0)) || null;
    const evidenceCount = Math.max(row.evidence_count, Number(existing?.evidence_count || 0));
    // Without verified_level, keep confidence low and metadata.level at L0
    const hasVerified = verified != null && verified > 0;
    const confidence = hasVerified
      ? Math.max(clamp01(evidenceCount / 5), Number(existing?.confidence || 0))
      : Math.min(0.35, clamp01(evidenceCount / 12));
    const meta = { ...(existing?.metadata || {}) };
    if (!meta.level || meta.level === "L0") {
      if (!hasVerified) {
        meta.level = "L0";
        meta.level_num = 0;
        meta.level_confidence = confidence;
      }
    }

    await supabaseClient.from("user_skill_profiles").upsert(
      {
        user_id: userId,
        skill_key: row.skill_key,
        declared_level: row.declared_level ?? existing?.declared_level ?? null,
        observed_level: observed,
        verified_level: verified,
        confidence,
        evidence_count: evidenceCount,
        last_assessed_at: existing?.last_assessed_at || new Date().toISOString(),
        metadata: meta,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,skill_key" },
    );
  }
}
