// @ts-nocheck
/**
 * Submit tutorial assessment answers → assessment_attempts + assessment_submitted event.
 * Optionally chains evaluate-assessment when evaluate=true (default).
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
    if ("errorResponse" in authContext) return authContext.errorResponse;
    const { supabaseClient, user } = authContext;

    const body = await req.json().catch(() => ({}));
    const assessmentId = body?.assessment_id;
    const answers = Array.isArray(body?.answers) ? body.answers : [];
    const skipped = Boolean(body?.skipped);
    const eventId = body?.event_id || crypto.randomUUID();
    const runEvaluate = body?.evaluate !== false;

    if (!assessmentId) {
      return new Response(JSON.stringify({ error: "assessment_id required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: assessment, error: aErr } = await supabaseClient
      .from("tutorial_assessments")
      .select("*")
      .eq("id", assessmentId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (aErr) throw aErr;
    if (!assessment) {
      return new Response(JSON.stringify({ error: "assessment_not_found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (skipped) {
      await supabaseClient
        .from("tutorial_assessments")
        .update({ status: "skipped", updated_at: new Date().toISOString() })
        .eq("id", assessmentId);

      await supabaseClient.from("learning_events").upsert(
        {
          user_id: user.id,
          event_id: eventId,
          event_type: "assessment_skipped",
          occurred_at: new Date().toISOString(),
          context: { path_id: assessment.path_id, assessment_id: assessmentId },
          payload: { stage: assessment.stage },
          source: "submit-assessment",
          schema_version: 1,
        },
        { onConflict: "user_id,event_id", ignoreDuplicates: true },
      );

      return new Response(
        JSON.stringify({
          ok: true,
          skipped: true,
          drives_mastery: false,
          message: "Skip writes no positive mastery evidence",
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (!answers.length) {
      return new Response(JSON.stringify({ error: "answers required (or skipped=true)" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: questions } = await supabaseClient
      .from("assessment_questions")
      .select("id")
      .eq("assessment_id", assessmentId);
    const qIds = new Set((questions || []).map((q) => q.id));

    const attemptRows = [];
    for (const a of answers) {
      if (!a?.question_id || !qIds.has(a.question_id)) continue;
      // event_id is uuid — derive a stable UUID when client omits one
      const rowEventId = a.event_id && String(a.event_id).match(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        )
        ? a.event_id
        : crypto.randomUUID();
      const payload = {
        question_id: a.question_id,
        assessment_id: assessmentId,
        user_id: user.id,
        answer: a.answer ?? { text: a.text ?? "" },
        duration_seconds: a.duration_seconds ?? null,
        hints_used: Number(a.hints_used || 0),
        event_id: rowEventId,
        submitted_at: new Date().toISOString(),
      };
      let attempt = null;
      const { data: upserted, error } = await supabaseClient
        .from("assessment_attempts")
        .upsert(payload, { onConflict: "user_id,event_id" })
        .select()
        .maybeSingle();
      if (error) {
        console.warn("[submit] attempt upsert", error.message);
        const { data: inserted, error: insErr } = await supabaseClient
          .from("assessment_attempts")
          .insert(payload)
          .select()
          .maybeSingle();
        if (insErr) {
          console.warn("[submit] attempt insert", insErr.message);
          continue;
        }
        attempt = inserted;
      } else {
        attempt = upserted;
      }
      if (attempt) attemptRows.push(attempt);
    }

    await supabaseClient
      .from("tutorial_assessments")
      .update({ status: "submitted", updated_at: new Date().toISOString() })
      .eq("id", assessmentId);

    await supabaseClient.from("learning_events").upsert(
      {
        user_id: user.id,
        event_id: eventId,
        event_type: "assessment_submitted",
        occurred_at: new Date().toISOString(),
        context: { path_id: assessment.path_id, assessment_id: assessmentId },
        payload: { answer_count: attemptRows.length },
        source: "submit-assessment",
        schema_version: 1,
      },
      { onConflict: "user_id,event_id", ignoreDuplicates: true },
    );

    let evaluation = null;
    if (runEvaluate) {
      evaluation = await invokeEvaluate(req, assessmentId);
    }

    return new Response(
      JSON.stringify({
        ok: true,
        attempts: attemptRows,
        evaluation,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[submit-assessment]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

async function invokeEvaluate(req: Request, assessmentId: string) {
  const base = Deno.env.get("SUPABASE_URL") || "";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const auth = req.headers.get("Authorization") || `Bearer ${key}`;
  const topc = req.headers.get("X-Topc-Token") || "";
  try {
    const res = await fetch(`${base}/functions/v1/evaluate-assessment`, {
      method: "POST",
      headers: {
        Authorization: auth,
        "Content-Type": "application/json",
        apikey: key,
        ...(topc ? { "X-Topc-Token": topc } : {}),
      },
      body: JSON.stringify({ assessment_id: assessmentId }),
    });
    return await res.json();
  } catch (e) {
    console.warn("[submit] evaluate chain failed", e);
    return { error: String(e?.message || e) };
  }
}
