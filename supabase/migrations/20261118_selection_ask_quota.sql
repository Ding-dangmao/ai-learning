-- Monthly selection-ask (选区询问 AI) quota per subscription plan.
-- Limits live in subscription_plans.limits.monthly_selection_asks.

CREATE TABLE IF NOT EXISTS public.user_monthly_selection_quota (
  user_id uuid NOT NULL,
  month text NOT NULL, -- YYYY-MM Asia/Shanghai
  count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, month)
);

CREATE INDEX IF NOT EXISTS idx_user_monthly_selection_quota_month
  ON public.user_monthly_selection_quota (month);

ALTER TABLE public.user_monthly_selection_quota ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_user_monthly_selection_quota ON public.user_monthly_selection_quota;
CREATE POLICY demo_all_user_monthly_selection_quota
  ON public.user_monthly_selection_quota
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.user_monthly_selection_quota IS
  'Counts selection-ask AI calls (new ask + follow-up) per user per calendar month (Asia/Shanghai).';

-- Update plan limits + feature bullets
UPDATE public.subscription_plans
SET
  limits = coalesce(limits, '{}'::jsonb) || '{"monthly_selection_asks": 60}'::jsonb,
  features = '["每日 3 次 AI 教程生成","每月 60 次选区询问","进度追踪","基础测评与能力地图","社区浏览与 Fork","有限 AI 额度"]'::jsonb,
  updated_at = now()
WHERE code = 'free';

UPDATE public.subscription_plans
SET
  limits = coalesce(limits, '{}'::jsonb) || '{"monthly_selection_asks": 300}'::jsonb,
  features = '["每日 3 次 AI 教程生成","每月 300 次选区询问","完整 Learner DNA","完整测评与能力地图","个性化推荐与薄弱点","Deep Dive / AI 洞察","TTS 额度","BookGraph 个人知识库"]'::jsonb,
  updated_at = now()
WHERE code = 'plus';

UPDATE public.subscription_plans
SET
  limits = coalesce(limits, '{}'::jsonb) || '{"monthly_selection_asks": 1000}'::jsonb,
  features = '["每日 3 次 AI 教程生成","每月 1000 次选区询问","代码/设计深度测评","能力趋势与证据追踪","多书知识图谱","高级模型与优先队列","学习报告导出"]'::jsonb,
  updated_at = now()
WHERE code = 'pro';

UPDATE public.subscription_plans
SET
  limits = coalesce(limits, '{}'::jsonb) || '{"monthly_selection_asks": 300}'::jsonb,
  features = '["每日 3 次 AI 教程生成","每月 300 次选区询问","Plus 核心能力","早期用户标识","新功能优先体验"]'::jsonb,
  updated_at = now()
WHERE code = 'early_supporter';
