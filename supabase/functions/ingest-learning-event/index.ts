// @ts-nocheck
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { corsHeaders } from "../_shared/utils.ts";
import { getAuthContext } from "../_shared/auth.ts";
import {
  LEARNING_EVENT_SCHEMA_VERSION,
  sanitizeClientPayload,
  validateLearningEventInput,
} from "../_shared/learning-events.ts";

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

    const body = await req.json();
    const validated = validateLearningEventInput(body);
    if (!validated.ok) {
      return new Response(JSON.stringify({ ok: false, error: validated.error }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const event = validated.event;
    const source = event.source || "client";
    const payload = sanitizeClientPayload(
      event.event_type,
      event.payload || {},
      source,
    );

    const row = {
      event_id: event.event_id,
      user_id: user.id,
      event_type: event.event_type,
      occurred_at: event.occurred_at || new Date().toISOString(),
      context: event.context || {},
      payload,
      source,
      schema_version: event.schema_version || LEARNING_EVENT_SCHEMA_VERSION,
    };

    const { data, error } = await supabaseClient
      .from("learning_events")
      .insert(row)
      .select("id, event_id")
      .maybeSingle();

    if (error) {
      // Unique violation → idempotent success
      if (String(error.code) === "23505" || /duplicate|unique/i.test(error.message || "")) {
        return new Response(
          JSON.stringify({ ok: true, deduped: true, event_id: event.event_id }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      console.error("[ingest-learning-event] insert error", error);
      return new Response(JSON.stringify({ ok: false, error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Optional light aggregate trigger (fire-and-forget style within request)
    if (body?.trigger_aggregate) {
      try {
        await supabaseClient.functions.invoke("aggregate-learner-profile", {
          body: { user_id: user.id, since_hours: 168 },
        });
      } catch (aggErr) {
        console.warn("[ingest-learning-event] aggregate trigger failed", aggErr);
      }
    }

    return new Response(
      JSON.stringify({
        ok: true,
        deduped: false,
        id: data?.id,
        event_id: event.event_id,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error("[ingest-learning-event]", error);
    return new Response(
      JSON.stringify({ ok: false, error: (error as Error)?.message || "Unexpected error" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      },
    );
  }
});
