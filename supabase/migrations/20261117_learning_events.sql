-- Learner DNA Iteration A: unified learning events + session active time + profile counters

CREATE TABLE IF NOT EXISTS public.learning_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL,
  user_id uuid NOT NULL,
  event_type text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  context jsonb NOT NULL DEFAULT '{}'::jsonb,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  source text NOT NULL DEFAULT 'client',
  schema_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT learning_events_user_event_unique UNIQUE (user_id, event_id),
  CONSTRAINT learning_events_type_check CHECK (
    event_type IN (
      'learning_started',
      'content_viewed',
      'content_completed',
      'question_answered',
      'task_attempted',
      'task_completed',
      'task_failed',
      'hint_requested',
      'example_viewed',
      'knowledge_revisited',
      'project_submitted',
      'project_evaluated',
      'goal_updated',
      'recommendation_clicked',
      'recommendation_dismissed',
      'recommendation_impressed',
      'active_time_tick'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_learning_events_user_occurred
  ON public.learning_events (user_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_learning_events_user_type_occurred
  ON public.learning_events (user_id, event_type, occurred_at DESC);

ALTER TABLE public.learning_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_learning_events" ON public.learning_events;
CREATE POLICY "demo_all_learning_events" ON public.learning_events
  FOR ALL USING (true) WITH CHECK (true);

-- Active learning seconds (distinct from wall-clock duration_seconds)
ALTER TABLE public.learning_sessions
  ADD COLUMN IF NOT EXISTS active_seconds integer;

-- Declared foundation extensions on user_profiles
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS background jsonb,
  ADD COLUMN IF NOT EXISTS skill_self_assessment jsonb,
  ADD COLUMN IF NOT EXISTS target_level text;
