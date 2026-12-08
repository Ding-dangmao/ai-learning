import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { topcFunctionHeaders } from "@/utils/learning/dailyArticleQuota";
import { useAuth } from "@/hooks/auth";

export type SubscriptionPlan = {
  id: string;
  code: string;
  name: string;
  name_zh: string;
  description?: string | null;
  price_monthly_cents: number;
  price_yearly_cents: number;
  currency: string;
  billing_period: string;
  is_default?: boolean;
  features?: string[];
  limits?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  sort_order?: number;
};

export type UserSubscription = {
  id: string;
  user_id: string;
  plan_code: string;
  status: string;
  payment_status: string;
  billing_interval: string;
  current_period_end?: string | null;
  metadata?: Record<string, unknown>;
};

export function formatCnyFromCents(cents: number) {
  if (!cents) return "¥0";
  return `¥${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

export function useSubscription() {
  const { user } = useAuth();
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const [plan, setPlan] = useState<SubscriptionPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paymentGatewayEnabled, setPaymentGatewayEnabled] = useState(false);

  const loadPublicPlansFallback = useCallback(async (): Promise<SubscriptionPlan[]> => {
    // Table exists in topc_learn; not yet in generated Database types.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error: qErr } = await (supabase as any)
      .from("subscription_plans")
      .select("*")
      .eq("is_public", true)
      .order("sort_order", { ascending: true });
    if (qErr) throw qErr;
    return (data || []) as SubscriptionPlan[];
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Logged-out: still show public plans (page must not look empty/broken).
      if (!user) {
        setSubscription(null);
        setPlan(null);
        setPaymentGatewayEnabled(false);
        setPlans(await loadPublicPlansFallback());
        return;
      }

      const { data, error: fnErr } = await supabase.functions.invoke("get-subscription", {
        headers: topcFunctionHeaders(),
        body: {},
      });
      if (fnErr) throw fnErr;
      if (data?.error) throw new Error(data.error);

      let nextPlans = (data?.plans || []) as SubscriptionPlan[];
      if (!nextPlans.length) {
        // Guard against stub/empty bridge responses so pricing UI never blanks out.
        nextPlans = await loadPublicPlansFallback();
      }
      setPlans(nextPlans);
      setSubscription(data?.subscription || null);
      setPlan(
        data?.plan ||
          nextPlans.find((p) => p.code === data?.subscription?.plan_code) ||
          nextPlans.find((p) => p.is_default) ||
          null,
      );
      setPaymentGatewayEnabled(Boolean(data?.payment_gateway_enabled));
    } catch (e: any) {
      setError(e?.message || "加载订阅失败");
      try {
        setPlans(await loadPublicPlansFallback());
      } catch {
        /* keep prior plans if any */
      }
    } finally {
      setLoading(false);
    }
  }, [user, loadPublicPlansFallback]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const subscribe = useCallback(
    async (planCode: string, billingInterval: "monthly" | "yearly" = "monthly") => {
      const { data, error: fnErr } = await supabase.functions.invoke("set-subscription", {
        headers: topcFunctionHeaders(),
        body: { plan_code: planCode, billing_interval: billingInterval },
      });
      if (fnErr) throw fnErr;
      if (data?.error) throw new Error(data.error);
      setSubscription(data?.subscription || null);
      setPlan(data?.plan || null);
      setPaymentGatewayEnabled(Boolean(data?.payment_gateway_enabled));
      await refresh();
      return data;
    },
    [refresh],
  );

  return {
    plans,
    subscription,
    plan,
    loading,
    error,
    paymentGatewayEnabled,
    refresh,
    subscribe,
  };
}
