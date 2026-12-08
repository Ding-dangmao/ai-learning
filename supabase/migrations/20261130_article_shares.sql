-- Public article share links (token → single learning step).
CREATE TABLE IF NOT EXISTS public.article_shares (
  token text PRIMARY KEY,
  step_id uuid NOT NULL REFERENCES public.learning_steps(id) ON DELETE CASCADE,
  path_id uuid NOT NULL REFERENCES public.learning_paths(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_article_shares_step
  ON public.article_shares (step_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_article_shares_path
  ON public.article_shares (path_id);

ALTER TABLE public.article_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_article_shares ON public.article_shares;
CREATE POLICY demo_all_article_shares ON public.article_shares
  FOR ALL USING (true) WITH CHECK (true);
