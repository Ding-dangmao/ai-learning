-- Independent user activity trajectory for page opens / dwell / engagement.
-- Separate from learning_sessions / behavior_logs; intended for future learner profiles.

CREATE TABLE IF NOT EXISTS public.user_activity_trajectory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  -- Wall-clock open / close
  opened_at timestamptz NOT NULL,
  ended_at timestamptz,
  duration_seconds integer,
  -- Effective vs idle time (seconds)
  active_seconds integer NOT NULL DEFAULT 0,
  idle_seconds integer NOT NULL DEFAULT 0,
  hidden_seconds integer NOT NULL DEFAULT 0,
  -- Engagement classification
  engagement_label text NOT NULL DEFAULT 'unknown',
  is_effective boolean NOT NULL DEFAULT false,
  -- Where
  page_key text NOT NULL,
  route_path text NOT NULL,
  from_route text,
  -- Tutorial identity: learning_paths.id is the unique tutorial id in this product
  path_id uuid,
  step_id uuid,
  step_index integer,
  -- Groups consecutive /content/:pathId visits into one "opened this tutorial" span
  tutorial_visit_id uuid,
  -- How the user arrived
  nav_trigger text NOT NULL DEFAULT 'unknown',
  -- Interaction tallies for auditing / profile features
  interaction_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  device_type text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_activity_trajectory_engagement_check CHECK (
    engagement_label IN (
      'active',
      'reading',
      'idle_staring',
      'tab_hidden',
      'bounce',
      'afk',
      'passive',
      'unknown'
    )
  ),
  CONSTRAINT user_activity_trajectory_nav_check CHECK (
    nav_trigger IN (
      'user_click',
      'browser_history',
      'programmatic',
      'initial_load',
      'unknown'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_uat_user_opened
  ON public.user_activity_trajectory (user_id, opened_at DESC);

CREATE INDEX IF NOT EXISTS idx_uat_user_path_opened
  ON public.user_activity_trajectory (user_id, path_id, opened_at DESC)
  WHERE path_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_uat_tutorial_visit
  ON public.user_activity_trajectory (tutorial_visit_id)
  WHERE tutorial_visit_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_uat_user_effective
  ON public.user_activity_trajectory (user_id, is_effective, opened_at DESC);

COMMENT ON TABLE public.user_activity_trajectory IS
  'Independent page/tutorial open+dwell trajectory with engagement labels for learner profiling.';
COMMENT ON COLUMN public.user_activity_trajectory.path_id IS
  'Tutorial unique id = learning_paths.id when the visit is a tutorial/content page.';
COMMENT ON COLUMN public.user_activity_trajectory.engagement_label IS
  'active|reading|idle_staring(发呆)|tab_hidden|bounce|afk|passive|unknown';
COMMENT ON COLUMN public.user_activity_trajectory.is_effective IS
  'True when engagement suggests meaningful activity (active or reading).';

ALTER TABLE public.user_activity_trajectory ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_user_activity_trajectory" ON public.user_activity_trajectory;
CREATE POLICY "demo_all_user_activity_trajectory" ON public.user_activity_trajectory
  FOR ALL USING (true) WITH CHECK (true);

-- Optional FKs (nullable; keep soft if referenced rows deleted)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_activity_trajectory_user_id_fkey'
  ) THEN
    ALTER TABLE public.user_activity_trajectory
      ADD CONSTRAINT user_activity_trajectory_user_id_fkey
      FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
  END IF;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'skip user_id fk: %', SQLERRM;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_activity_trajectory_path_id_fkey'
  ) THEN
    ALTER TABLE public.user_activity_trajectory
      ADD CONSTRAINT user_activity_trajectory_path_id_fkey
      FOREIGN KEY (path_id) REFERENCES public.learning_paths(id) ON DELETE SET NULL;
  END IF;
EXCEPTION WHEN others THEN
  RAISE NOTICE 'skip path_id fk: %', SQLERRM;
END $$;
