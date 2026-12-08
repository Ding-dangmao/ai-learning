// @ts-nocheck
/**
 * Create (or refresh) tutorial assessment blueprint.
 * Stages: early = first 5 chapters, late = last 5 chapters.
 * Target ~15 questions total (≈7 early + ≈8 late).
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";

const TOTAL_QUESTIONS = 15;
const EARLY_QUESTIONS = 7;
const LATE_QUESTIONS = 8;
const WINDOW = 5;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ("errorResponse" in authContext) return authContext.errorResponse;
    const { supabaseClient } = authContext;

    const body = await req.json().catch(() => ({}));
    const pathId = body?.path_id;
    if (!pathId) {
      return new Response(JSON.stringify({ error: "path_id required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: steps, error: stepsErr } = await supabaseClient
      .from("learning_steps")
      .select("id, title, content, order_index")
      .eq("path_id", pathId)
      .order("order_index", { ascending: true });

    if (stepsErr) throw stepsErr;
    const all = steps || [];
    const n = all.length;
    if (n < 2) {
      return new Response(
        JSON.stringify({ ok: false, reason: "need_at_least_2_steps", steps: n }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const earlySteps = all.slice(0, Math.min(WINDOW, n));
    const lateSteps = all.slice(Math.max(0, n - Math.min(WINDOW, n)));
    // late unlock index = first step of late window
    const lateUnlockIndex = Math.max(0, n - Math.min(WINDOW, n));
    const earlyUnlockIndex = 0;

    const { data: path } = await supabaseClient
      .from("learning_paths")
      .select("id, topic, tags")
      .eq("id", pathId)
      .maybeSingle();

    const toSummary = (s: any) => ({
      id: s.id,
      order_index: s.order_index,
      title: s.title,
      summary: String(s.content || "").slice(0, 240),
    });

    const assessmentConfig = {
      mode: "early_late_windows",
      total_questions_target: TOTAL_QUESTIONS,
      cognitive_mix: ["remember", "understand", "apply", "transfer"],
      grading_mode: "ai_assisted",
      topic: path?.topic || null,
      tags: Array.isArray(path?.tags) ? path.tags : [],
      material_only: true,
      stages: {
        early: {
          label: "前半测评（前 5 章）",
          unlock_step_index: earlyUnlockIndex,
          question_count: EARLY_QUESTIONS,
          step_summaries: earlySteps.map(toSummary),
        },
        late: {
          label: "后半测评（后 5 章）",
          unlock_step_index: lateUnlockIndex,
          question_count: LATE_QUESTIONS,
          step_summaries: lateSteps.map(toSummary),
        },
      },
      step_summaries: all.map(toSummary),
      question_count_min: TOTAL_QUESTIONS - 2,
      question_count_max: TOTAL_QUESTIONS + 2,
    };

    const { data: existing } = await supabaseClient
      .from("tutorial_assessment_blueprints")
      .select("id")
      .eq("path_id", pathId)
      .eq("status", "active")
      .maybeSingle();

    const triggerIndex = lateUnlockIndex;
    let blueprint;
    if (existing?.id) {
      const { data, error } = await supabaseClient
        .from("tutorial_assessment_blueprints")
        .update({
          trigger_step_index: triggerIndex,
          trigger_ratio: n > 0 ? lateUnlockIndex / n : 0.5,
          assessment_config: assessmentConfig,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.id)
        .select()
        .single();
      if (error) throw error;
      blueprint = data;
    } else {
      const { data, error } = await supabaseClient
        .from("tutorial_assessment_blueprints")
        .insert({
          path_id: pathId,
          trigger_step_index: triggerIndex,
          trigger_ratio: n > 0 ? lateUnlockIndex / n : 0.5,
          assessment_config: assessmentConfig,
          status: "active",
        })
        .select()
        .single();
      if (error) throw error;
      blueprint = data;
    }

    return new Response(
      JSON.stringify({
        ok: true,
        blueprint,
        stages: {
          early: { steps: earlySteps.length, questions: EARLY_QUESTIONS },
          late: { steps: lateSteps.length, questions: LATE_QUESTIONS },
        },
        total_questions_target: TOTAL_QUESTIONS,
        step_count: n,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[generate-tutorial-assessment]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
