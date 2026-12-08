-- Path-level tutorial quota: one learning path (~10 outline steps) = 1 slot.
-- Idempotent per path_id so regenerating plan/content for the same tutorial does not re-consume.

CREATE TABLE IF NOT EXISTS public.user_tutorial_quota_paths (
  path_id uuid PRIMARY KEY REFERENCES public.learning_paths(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  day date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_tutorial_quota_paths_user_day
  ON public.user_tutorial_quota_paths (user_id, day);

ALTER TABLE public.user_tutorial_quota_paths ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_user_tutorial_quota_paths ON public.user_tutorial_quota_paths;
CREATE POLICY demo_all_user_tutorial_quota_paths
  ON public.user_tutorial_quota_paths
  FOR ALL
  USING (true)
  WITH CHECK (true);

COMMENT ON TABLE public.user_tutorial_quota_paths IS
  'Maps each learning_paths tutorial that already consumed one daily tutorial quota slot.';

COMMENT ON TABLE public.user_daily_article_quota IS
  'Counts new full tutorials (learning paths with ~10 outline steps) per user per calendar day (Asia/Shanghai). Step detailed_content does not increment this.';
