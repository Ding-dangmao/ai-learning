-- Full-tutorial share links (entire learning path + sharer's reading style).
CREATE TABLE IF NOT EXISTS public.tutorial_shares (
  token text PRIMARY KEY,
  path_id uuid NOT NULL REFERENCES public.learning_paths(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  reading_style jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_tutorial_shares_path
  ON public.tutorial_shares (path_id)
  WHERE revoked_at IS NULL;

ALTER TABLE public.tutorial_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_tutorial_shares ON public.tutorial_shares;
CREATE POLICY demo_all_tutorial_shares ON public.tutorial_shares
  FOR ALL USING (true) WITH CHECK (true);
