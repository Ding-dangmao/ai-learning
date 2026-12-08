-- Per-user daily quota for full tutorials (one learning path ≈ 10 outline steps).
CREATE TABLE IF NOT EXISTS public.user_daily_article_quota (
  user_id uuid NOT NULL,
  day date NOT NULL,
  count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

CREATE INDEX IF NOT EXISTS idx_user_daily_article_quota_day
  ON public.user_daily_article_quota (day);

ALTER TABLE public.user_daily_article_quota ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_user_daily_article_quota ON public.user_daily_article_quota;
CREATE POLICY demo_all_user_daily_article_quota
  ON public.user_daily_article_quota
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.user_daily_article_quota IS
  'Counts new full tutorials (learning paths) per user per calendar day (Asia/Shanghai).';
