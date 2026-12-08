-- TOPC subscription plans (no payment gateway yet)
-- Default plan for every user: free

CREATE TABLE IF NOT EXISTS public.subscription_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  name_zh text NOT NULL,
  description text,
  price_monthly_cents integer NOT NULL DEFAULT 0,
  price_yearly_cents integer NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'CNY',
  billing_period text NOT NULL DEFAULT 'monthly',
  is_public boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  limits jsonb NOT NULL DEFAULT '{}'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subscription_plans_billing_check CHECK (
    billing_period IN ('monthly', 'yearly', 'lifetime', 'none')
  )
);

CREATE TABLE IF NOT EXISTS public.user_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan_code text NOT NULL REFERENCES public.subscription_plans(code),
  status text NOT NULL DEFAULT 'active',
  -- none=free; unpaid=subscribed without payment channel; paid=future; waived=preview/admin
  payment_status text NOT NULL DEFAULT 'none',
  billing_interval text NOT NULL DEFAULT 'monthly',
  started_at timestamptz NOT NULL DEFAULT now(),
  current_period_end timestamptz,
  canceled_at timestamptz,
  source text NOT NULL DEFAULT 'app',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_subscriptions_status_check CHECK (
    status IN ('active', 'canceled', 'expired', 'pending')
  ),
  CONSTRAINT user_subscriptions_payment_check CHECK (
    payment_status IN ('none', 'unpaid', 'paid', 'waived')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_subscriptions_one_active
  ON public.user_subscriptions (user_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_user_subscriptions_user
  ON public.user_subscriptions (user_id, updated_at DESC);

ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_subscription_plans ON public.subscription_plans;
CREATE POLICY demo_all_subscription_plans ON public.subscription_plans
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS demo_all_user_subscriptions ON public.user_subscriptions;
CREATE POLICY demo_all_user_subscriptions ON public.user_subscriptions
  FOR ALL USING (true) WITH CHECK (true);

-- Seed plans (prices in fen / cents of CNY)
INSERT INTO public.subscription_plans (
  code, name, name_zh, description,
  price_monthly_cents, price_yearly_cents, currency, billing_period,
  is_public, is_default, sort_order, features, limits, metadata
) VALUES
(
  'free', 'Free', '免费版',
  '体验完整学习闭环，限制高成本生成与解析',
  0, 0, 'CNY', 'none', true, true, 10,
  '["每日 3 次 AI 教程生成","每月 60 次选区询问","进度追踪","基础测评与能力地图","社区浏览与 Fork","有限 AI 额度"]'::jsonb,
  '{
    "daily_tutorial_generations": 3,
    "monthly_selection_asks": 60,
    "daily_tutor_chats": 10,
    "monthly_learning_paths": 1,
    "monthly_book_parses": 1,
    "learner_dna_full": false,
    "capability_map_full": true,
    "deep_dive": false,
    "tts": false,
    "priority_queue": false
  }'::jsonb,
  '{"badge": null, "cta": "当前方案"}'::jsonb
),
(
  'plus', 'Plus', '个人进阶版',
  '面向长期学习、大学生和技术从业者',
  2900, 24900, 'CNY', 'monthly', true, false, 20,
  '["每日 3 次 AI 教程生成","每月 300 次选区询问","完整 Learner DNA","完整测评与能力地图","个性化推荐与薄弱点","Deep Dive / AI 洞察","TTS 额度","BookGraph 个人知识库"]'::jsonb,
  '{
    "daily_tutorial_generations": 3,
    "monthly_selection_asks": 300,
    "daily_tutor_chats": 100,
    "monthly_learning_paths": 10,
    "monthly_book_parses": 10,
    "learner_dna_full": true,
    "capability_map_full": true,
    "deep_dive": true,
    "tts": true,
    "priority_queue": false
  }'::jsonb,
  '{"badge": "推荐", "cta": "订阅 Plus"}'::jsonb
),
(
  'pro', 'Pro', '专业版',
  '面向开发者、研究人员和深度学习者',
  6900, 59900, 'CNY', 'monthly', true, false, 30,
  '["每日 3 次 AI 教程生成","每月 1000 次选区询问","代码/设计深度测评","能力趋势与证据追踪","多书知识图谱","高级模型与优先队列","学习报告导出"]'::jsonb,
  '{
    "daily_tutorial_generations": 3,
    "monthly_selection_asks": 1000,
    "daily_tutor_chats": 300,
    "monthly_learning_paths": 30,
    "monthly_book_parses": 40,
    "learner_dna_full": true,
    "capability_map_full": true,
    "deep_dive": true,
    "tts": true,
    "priority_queue": true,
    "report_export": true
  }'::jsonb,
  '{"badge": "专业", "cta": "订阅 Pro"}'::jsonb
),
(
  'early_supporter', 'Early Supporter', '早期支持者',
  '限量内测支持者计划（一次性）',
  0, 39900, 'CNY', 'lifetime', true, false, 40,
  '["每日 3 次 AI 教程生成","每月 300 次选区询问","Plus 核心能力","早期用户标识","新功能优先体验"]'::jsonb,
  '{
    "daily_tutorial_generations": 3,
    "monthly_selection_asks": 300,
    "daily_tutor_chats": 100,
    "monthly_learning_paths": 10,
    "monthly_book_parses": 10,
    "learner_dna_full": true,
    "capability_map_full": true,
    "deep_dive": true,
    "tts": true,
    "early_badge": true
  }'::jsonb,
  '{"badge": "限量", "cta": "成为支持者", "limited": true}'::jsonb
)
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  name_zh = EXCLUDED.name_zh,
  description = EXCLUDED.description,
  price_monthly_cents = EXCLUDED.price_monthly_cents,
  price_yearly_cents = EXCLUDED.price_yearly_cents,
  features = EXCLUDED.features,
  limits = EXCLUDED.limits,
  metadata = EXCLUDED.metadata,
  updated_at = now();
