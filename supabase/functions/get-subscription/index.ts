// @ts-nocheck
/**
 * Return public plans + current user subscription.
 * Ensures default Free subscription exists (no payment).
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

    const { data: plans, error: plansErr } = await supabaseClient
      .from("subscription_plans")
      .select("*")
      .eq("is_public", true)
      .order("sort_order", { ascending: true });
    if (plansErr) throw plansErr;

    let { data: sub } = await supabaseClient
      .from("user_subscriptions")
      .select("*")
      .eq("user_id", user.id)
      .eq("status", "active")
      .maybeSingle();

    if (!sub) {
      const { data: created, error } = await supabaseClient
        .from("user_subscriptions")
        .insert({
          user_id: user.id,
          plan_code: "free",
          status: "active",
          payment_status: "none",
          billing_interval: "none",
          source: "default",
          metadata: { note: "auto_default_free" },
        })
        .select()
        .single();
      if (error) {
        // race: another request created it
        const { data: again } = await supabaseClient
          .from("user_subscriptions")
          .select("*")
          .eq("user_id", user.id)
          .eq("status", "active")
          .maybeSingle();
        sub = again;
      } else {
        sub = created;
      }
    }

    const plan = (plans || []).find((p) => p.code === sub?.plan_code) ||
      (plans || []).find((p) => p.is_default) ||
      null;

    return new Response(
      JSON.stringify({
        ok: true,
        plans: plans || [],
        subscription: sub,
        plan,
        payment_gateway_enabled: false,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[get-subscription]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
