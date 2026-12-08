// @ts-nocheck
/**
 * Switch / register subscription plan WITHOUT payment gateway.
 * Paid plans → status=active, payment_status=unpaid (preview until checkout lands).
 * Free → payment_status=none.
 * Historical learning data is never deleted.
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
    const planCode = String(body?.plan_code || "").trim();
    const billingInterval = String(body?.billing_interval || "monthly");

    if (!planCode) {
      return new Response(JSON.stringify({ error: "plan_code required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: plan, error: planErr } = await supabaseClient
      .from("subscription_plans")
      .select("*")
      .eq("code", planCode)
      .eq("is_public", true)
      .maybeSingle();
    if (planErr) throw planErr;
    if (!plan) {
      return new Response(JSON.stringify({ error: "plan_not_found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const interval =
      plan.billing_period === "lifetime" || plan.billing_period === "none"
        ? plan.billing_period
        : billingInterval === "yearly"
        ? "yearly"
        : "monthly";

    const paymentStatus = planCode === "free" ? "none" : "unpaid";
    const periodEnd =
      plan.billing_period === "lifetime" || planCode === "free"
        ? null
        : new Date(
            Date.now() +
              (interval === "yearly" ? 365 : 30) * 24 * 3600 * 1000,
          ).toISOString();

    // Cancel previous active rows
    await supabaseClient
      .from("user_subscriptions")
      .update({
        status: "canceled",
        canceled_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", user.id)
      .eq("status", "active");

    const { data: sub, error: insErr } = await supabaseClient
      .from("user_subscriptions")
      .insert({
        user_id: user.id,
        plan_code: planCode,
        status: "active",
        payment_status: paymentStatus,
        billing_interval: interval,
        started_at: new Date().toISOString(),
        current_period_end: periodEnd,
        source: "pricing_page",
        metadata: {
          payment_gateway_enabled: false,
          note:
            paymentStatus === "unpaid"
              ? "preview_subscribe_without_checkout"
              : "switched_to_free",
          requested_at: new Date().toISOString(),
        },
      })
      .select()
      .single();
    if (insErr) throw insErr;

    return new Response(
      JSON.stringify({
        ok: true,
        subscription: sub,
        plan,
        payment_gateway_enabled: false,
        message:
          paymentStatus === "unpaid"
            ? "已切换到预览订阅（支付渠道尚未接入，学习数据完整保留）"
            : "已切换到免费版（历史学习与测评数据完整保留）",
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    console.error("[set-subscription]", err);
    return new Response(JSON.stringify({ error: String(err?.message || err) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
