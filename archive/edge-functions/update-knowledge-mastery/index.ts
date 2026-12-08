// @ts-nocheck
/**
 * Apply high-confidence assessment_evidence → user_knowledge_mastery.
 * Completion-only signals MUST NOT call this for upward verified/application moves.
 */
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";

const CONFIDENCE_FLOOR = 0.55;

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authContext = await getAuthContext(req);
    if ("errorResponse" in authContext) return authContext.errorResponse;
    const { supabaseClient, user } = authContext;

    const body = await req.json().catch(() => ({}));
    const assessmentId = body?.assessment_id;
    const evaluationId = body?.evaluation_id;
    const userId = body?.user_id === user.id ? body.user_id : user.id;

    let evaluation = null;
    if (evaluationId) {
      const { data } = await supabaseClient
        .from("assessment_evaluations")
        .select("*")
        .eq("id", evaluationId)
        .maybeSingle();
      evaluation = data;
    } else if (assessmentId) {
      const { data } = await supabaseClient
        .from("assessment_evaluations")
        .select("*")
        .eq("assessment_id", assessmentId)
        .order("evaluated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      evaluation = data;
    }

    if (!evaluation) {
      return new Response(JSON.stringify({ ok: false, reason: "no_evaluation" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const confidence = Number(evaluation.confidence ?? 0);
    const drives = Boolean(evaluation.drives_mastery) && confidence >= CONFIDENCE_FLOOR;

    const { data: evidence } = await supabaseClient
      .from("assessment_evidence")
      .select("*")
      .eq("evaluation_id", evaluation.id)
      .eq("user_id", userId);

    if (!evidence?.length) {
      return new Response(JSON.stringify({ ok: true, updated: 0, drives_mastery: drives }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const updated = [];
    for (const ev of evidence) {
      const key = ev.knowledge_key;
      const { data: existing } = await supabaseClient
        .from("user_knowledge_mastery")
        .select("*")
        .eq("user_id", userId)
        .eq("knowledge_key", key)
        .maybeSingle();

      const row = existing || {
        user_id: userId,
        knowledge_key: key,
        knowledge_id: ev.knowledge_id,
        understanding: 0,
        application: 0,
        transfer: 0,
        retention: 50,
        mastery_score: 0,
        confidence: 0,
        attempts: 0,
        correct_attempts: 0,
        independent_successes: 0,
        assisted_successes: 0,
        evidence_count: 0,
      };

      row.attempts = Number(row.attempts || 0) + 1;
      row.evidence_count = Number(row.evidence_count || 0) + 1;
      row.last_practiced_at = new Date().toISOString();

      const score = Number(ev.score ?? 0);
      const result = ev.result;

      // Always record observation; only raise verified levels when drives_mastery
      if (result === "failed") {
        row.understanding = Math.max(0, Number(row.understanding || 0) - 8);
        row.application = Math.max(0, Number(row.application || 0) - 10);
        row.confidence = Math.min(Number(row.confidence || 0), 0.5);
      } else if (!drives) {
        // low confidence: tiny understanding observation only
        row.understanding = Math.min(
          100,
          Number(row.understanding || 0) + (result === "demonstrated" ? 4 : 2),
        );
        row.confidence = Math.max(Number(row.confidence || 0), Math.min(confidence, 0.5));
      } else if (result === "demonstrated") {
        // Mid-tutorial high-confidence demo should visibly move mastery (toward L2+)
        row.understanding = Math.min(100, Number(row.understanding || 0) + 35);
        row.application = Math.min(100, Number(row.application || 0) + 40);
        row.transfer = Math.min(100, Number(row.transfer || 0) + 12);
        row.correct_attempts = Number(row.correct_attempts || 0) + 1;
        row.independent_successes = Number(row.independent_successes || 0) + 1;
        row.last_verified_at = new Date().toISOString();
        row.confidence = Math.max(Number(row.confidence || 0), confidence);
      } else if (result === "partially_demonstrated") {
        row.understanding = Math.min(100, Number(row.understanding || 0) + 18);
        row.application = Math.min(100, Number(row.application || 0) + 16);
        row.transfer = Math.min(100, Number(row.transfer || 0) + 4);
        row.correct_attempts = Number(row.correct_attempts || 0) + 1;
        row.assisted_successes = Number(row.assisted_successes || 0) + 1;
        row.confidence = Math.max(Number(row.confidence || 0), confidence * 0.85);
      } else {
        // uncertain
        row.understanding = Math.min(100, Number(row.understanding || 0) + 3);
        row.confidence = Math.min(Number(row.confidence || 0.4), 0.45);
      }

      // extra transfer when key or score implies transfer / high precision
      if (drives && result === "demonstrated" && String(key).includes("transfer")) {
        row.transfer = Math.min(100, Number(row.transfer || 0) + 10);
      } else if (drives && score >= 0.85) {
        row.transfer = Math.min(100, Number(row.transfer || 0) + 6);
      }

      const U = Number(row.understanding || 0);
      const A = Number(row.application || 0);
      const T = Number(row.transfer || 0);
      const R = Number(row.retention || 50);
      row.mastery_score = Math.round((0.25 * U + 0.35 * A + 0.25 * T + 0.15 * R) * 10) / 10;
      row.updated_at = new Date().toISOString();

      await supabaseClient
        .from("user_knowledge_mastery")
        .upsert(row, { onConflict: "user_id,knowledge_key" });

      // profile_evidence chain
      await supabaseClient.from("profile_evidence").insert({
        user_id: userId,
        dimension: "mastery",
        claim_key: key,
        claim_value: {
          assessment_evaluation_id: evaluation.id,
          attempt_id: evaluation.attempt_id,
          knowledge_key: key,
          result,
          score,
          drives_mastery: drives,
          assessment_id: assessmentId || evaluation.assessment_id,
          source: "assessment",
        },
        summary: `${key}: ${result} (score=${score}, conf=${confidence})`,
      });

      updated.push({ knowledge_key: key, mastery_score: row.mastery_score, result, drives });
    }

    return new Response(
      JSON.stringify({ ok: true, updated: updated.length, items: updated, drives_mastery: drives }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[update-knowledge-mastery]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
