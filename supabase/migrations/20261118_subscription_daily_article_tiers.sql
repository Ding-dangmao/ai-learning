-- Differentiate daily tutorial (篇) quotas by plan; tighten pricing copy.
-- Runtime source of truth: subscription_plans.limits / features / description.

UPDATE public.subscription_plans
SET
  description = '完整学习闭环，每日 3 篇 AI 教程',
  limits = coalesce(limits, '{}'::jsonb) || '{"daily_tutorial_generations": 3}'::jsonb,
  features = '["每日 3 篇 AI 教程","每月 60 次选区询问","进度追踪与基础测评","能力地图","社区浏览与 Fork"]'::jsonb,
  updated_at = now()
WHERE code = 'free';

UPDATE public.subscription_plans
SET
  description = '适合长期自学与进阶练习',
  limits = coalesce(limits, '{}'::jsonb) || '{"daily_tutorial_generations": 10}'::jsonb,
  features = '["每日 10 篇 AI 教程","每月 300 次选区询问","完整 Learner DNA","测评与能力地图","个性化推荐","Deep Dive / TTS","BookGraph 知识库"]'::jsonb,
  updated_at = now()
WHERE code = 'plus';

UPDATE public.subscription_plans
SET
  description = '面向深度学习者与研究者',
  limits = coalesce(limits, '{}'::jsonb) || '{"daily_tutorial_generations": 20}'::jsonb,
  features = '["每日 20 篇 AI 教程","每月 1000 次选区询问","深度测评与证据追踪","多书知识图谱","优先队列","学习报告导出"]'::jsonb,
  updated_at = now()
WHERE code = 'pro';

UPDATE public.subscription_plans
SET
  description = '限量一次性支持，享进阶能力',
  limits = coalesce(limits, '{}'::jsonb) || '{"daily_tutorial_generations": 10}'::jsonb,
  features = '["每日 10 篇 AI 教程","每月 300 次选区询问","Plus 核心能力","早期用户标识","新功能优先体验"]'::jsonb,
  updated_at = now()
WHERE code = 'early_supporter';
