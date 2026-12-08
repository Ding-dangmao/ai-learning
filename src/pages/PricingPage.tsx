import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Sparkles } from "lucide-react";
import { MainNav } from "@/components/navigation";
import { Button } from "@/components/ui/button";
import { CharityPayDialog } from "@/components/subscription/CharityPayDialog";
import { useAuth } from "@/hooks/auth";
import { useToast } from "@/hooks/ui/use-toast";
import {
  formatCnyFromCents,
  useSubscription,
  type SubscriptionPlan,
} from "@/hooks/subscription/useSubscription";

export default function PricingPage() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const {
    plans,
    subscription,
    plan,
    loading,
    error,
    subscribe,
    paymentGatewayEnabled,
    refresh,
  } = useSubscription();
  const [yearly, setYearly] = useState(true);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<SubscriptionPlan | null>(null);

  const visiblePlans = useMemo(
    () =>
      (plans || []).filter((p) =>
        ["free", "plus", "pro", "early_supporter"].includes(p.code),
      ),
    [plans],
  );

  const applySubscribe = async (target: SubscriptionPlan) => {
    setBusyCode(target.code);
    try {
      const interval =
        target.billing_period === "lifetime" || target.code === "free"
          ? "monthly"
          : yearly
          ? "yearly"
          : "monthly";
      const res = await subscribe(target.code, interval as "monthly" | "yearly");
      toast({
        title: target.code === "free" ? "已切换到免费版" : `已订阅 ${target.name_zh}`,
        description:
          res?.message ||
          (paymentGatewayEnabled
            ? "订阅已生效"
            : "支付渠道尚未接入：当前为预览订阅，学习与测评数据完整保留"),
      });
      setPendingPlan(null);
    } catch (e: any) {
      toast({
        title: "订阅失败",
        description: e?.message || "请稍后重试",
        variant: "destructive",
      });
    } finally {
      setBusyCode(null);
    }
  };

  const handleSubscribe = (target: SubscriptionPlan) => {
    if (!user) {
      navigate("/sign-in?returnTo=/pricing");
      return;
    }
    if (subscription?.plan_code === target.code && subscription.status === "active") {
      toast({ title: "已是当前方案", description: target.name_zh });
      return;
    }
    // Free: switch directly. Paid preview: show charity QR first.
    if (target.code === "free" || paymentGatewayEnabled) {
      void applySubscribe(target);
      return;
    }
    setPendingPlan(target);
  };

  const priceLabel = (p: SubscriptionPlan) => {
    if (p.code === "free") return { main: "¥0", sub: "永久免费" };
    if (p.billing_period === "lifetime") {
      return { main: formatCnyFromCents(p.price_yearly_cents), sub: "一次性" };
    }
    if (yearly) {
      return {
        main: formatCnyFromCents(p.price_yearly_cents),
        sub: `年付 · 约 ${formatCnyFromCents(Math.round(p.price_yearly_cents / 12))}/月`,
      };
    }
    return {
      main: formatCnyFromCents(p.price_monthly_cents),
      sub: "按月",
    };
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-sky-50">
      <MainNav />
      <main className="max-w-6xl mx-auto px-4 py-10 sm:py-14">
        <div className="text-center max-w-2xl mx-auto mb-10">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-800 bg-sky-100 px-2.5 py-1 rounded-full mb-3">
            <Sparkles className="w-3.5 h-3.5" />
            AI Learning Intelligence Platform
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">
            Learn smarter. Grow with evidence.
          </h1>
          <p className="mt-3 text-slate-600 text-sm sm:text-base">
            从学习路径到理解测评，再到可追溯的能力地图。订阅解锁更高 AI
            额度；已有学习进度、测评与能力证据始终保留。
          </p>
          {!paymentGatewayEnabled && (
            <p className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-100 inline-block px-2 py-1 rounded">
              支付渠道尚未接入：订阅付费档会弹出公益收款码（可跳过），预览开通不扣款
            </p>
          )}
        </div>

        <div className="flex justify-center mb-8">
          <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 text-sm">
            <button
              type="button"
              onClick={() => setYearly(false)}
              className={`px-3 py-1.5 rounded-md ${
                !yearly ? "bg-slate-900 text-white" : "text-slate-600"
              }`}
            >
              按月
            </button>
            <button
              type="button"
              onClick={() => setYearly(true)}
              className={`px-3 py-1.5 rounded-md ${
                yearly ? "bg-slate-900 text-white" : "text-slate-600"
              }`}
            >
              年付更优惠
            </button>
          </div>
        </div>

        {authLoading || loading ? (
          <p className="text-center text-sm text-slate-500">加载套餐中…</p>
        ) : error && visiblePlans.length === 0 ? (
          <div className="text-center space-y-3">
            <p className="text-sm text-rose-600">套餐加载失败：{error}</p>
            <Button type="button" variant="outline" onClick={() => void refresh()}>
              重试
            </Button>
          </div>
        ) : visiblePlans.length === 0 ? (
          <p className="text-center text-sm text-slate-500">暂无公开套餐</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {visiblePlans.map((p) => {
              const price = priceLabel(p);
              const current = subscription?.plan_code === p.code;
              const recommended = p.metadata?.badge === "推荐" || p.code === "plus";
              return (
                <div
                  key={p.code}
                  className={`relative rounded-2xl border bg-white p-5 flex flex-col ${
                    recommended
                      ? "border-sky-500 shadow-md ring-1 ring-sky-200"
                      : "border-slate-200"
                  }`}
                >
                  {p.metadata?.badge ? (
                    <span className="absolute -top-2.5 right-4 text-[11px] px-2 py-0.5 rounded-full bg-sky-700 text-white">
                      {String(p.metadata.badge)}
                    </span>
                  ) : null}
                  <h2 className="text-lg font-semibold text-slate-900">{p.name_zh}</h2>
                  <p className="text-xs text-slate-500 mt-1 min-h-[2.5rem]">{p.description}</p>
                  <div className="mt-4 mb-4">
                    <div className="text-3xl font-bold text-slate-900">{price.main}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{price.sub}</div>
                  </div>
                  <ul className="space-y-2 text-sm text-slate-700 flex-1 mb-5">
                    {(p.features || []).slice(0, 7).map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                  <Button
                    className={
                      recommended
                        ? "w-full bg-sky-700 hover:bg-sky-800"
                        : "w-full"
                    }
                    variant={current ? "outline" : recommended ? "default" : "secondary"}
                    disabled={busyCode === p.code || current}
                    onClick={() => handleSubscribe(p)}
                  >
                    {current
                      ? "当前方案"
                      : busyCode === p.code
                      ? "处理中…"
                      : String(p.metadata?.cta || `订阅 ${p.name_zh}`)}
                  </Button>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-10 rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          <div className="font-medium text-slate-900 mb-2">当前订阅</div>
          {user ? (
            <p>
              {plan?.name_zh || subscription?.plan_code || "免费版"}
              {subscription?.payment_status === "unpaid" && (
                <span className="ml-2 text-amber-700">· 预览（未支付）</span>
              )}
              {subscription?.current_period_end && (
                <span className="ml-2 text-slate-400">
                  · 周期至 {new Date(subscription.current_period_end).toLocaleDateString()}
                </span>
              )}
            </p>
          ) : (
            <p>
              登录后可订阅。{" "}
              <button
                type="button"
                className="text-sky-700 underline"
                onClick={() => navigate("/sign-in?returnTo=/pricing")}
              >
                去登录
              </button>
            </p>
          )}
          <p className="text-xs text-slate-400 mt-3">
            订阅到期或降级后，仍可读取历史教程、测评、能力证据与书籍知识；仅限制继续生成与高级模型调用。
          </p>
        </div>
      </main>

      <CharityPayDialog
        open={!!pendingPlan}
        planName={pendingPlan?.name_zh || ""}
        busy={!!busyCode}
        onOpenChange={(open) => {
          if (!open && !busyCode) setPendingPlan(null);
        }}
        onSkip={() => {
          if (pendingPlan) void applySubscribe(pendingPlan);
        }}
        onSupported={() => {
          if (pendingPlan) void applySubscribe(pendingPlan);
        }}
      />
    </div>
  );
}
