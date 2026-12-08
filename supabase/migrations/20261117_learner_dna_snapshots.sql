-- Learner DNA Iteration B: profile snapshots, mastery, skills, goals, evidence, reco feedback

CREATE TABLE IF NOT EXISTS public.user_learning_profiles (
  user_id uuid PRIMARY KEY,
  profile_version integer NOT NULL DEFAULT 1,
  foundation jsonb NOT NULL DEFAULT '{}'::jsonb,
  behavior jsonb NOT NULL DEFAULT '{}'::jsonb,
  capability jsonb NOT NULL DEFAULT '{}'::jsonb,
  preference jsonb NOT NULL DEFAULT '{}'::jsonb,
  goals jsonb NOT NULL DEFAULT '{}'::jsonb,
  mastery_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  learning_dna jsonb NOT NULL DEFAULT '{}'::jsonb,
  confidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  data_window jsonb NOT NULL DEFAULT '{}'::jsonb,
  legacy_flat jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_aggregated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_learning_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_user_learning_profiles" ON public.user_learning_profiles;
CREATE POLICY "demo_all_user_learning_profiles" ON public.user_learning_profiles
  FOR ALL USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.user_knowledge_mastery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  knowledge_key text NOT NULL,
  knowledge_id uuid,
  mastery_score double precision NOT NULL DEFAULT 0,
  understanding double precision NOT NULL DEFAULT 0,
  application double precision NOT NULL DEFAULT 0,
  transfer double precision NOT NULL DEFAULT 0,
  retention double precision NOT NULL DEFAULT 0,
  confidence double precision NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  correct_attempts integer NOT NULL DEFAULT 0,
  independent_successes integer NOT NULL DEFAULT 0,
  assisted_successes integer NOT NULL DEFAULT 0,
  last_practiced_at timestamptz,
  last_verified_at timestamptz,
  forgetting_risk double precision NOT NULL DEFAULT 0,
  evidence_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_knowledge_mastery_user_key_unique UNIQUE (user_id, knowledge_key)
);

CREATE INDEX IF NOT EXISTS idx_user_knowledge_mastery_user
  ON public.user_knowledge_mastery (user_id, mastery_score DESC);

ALTER TABLE public.user_knowledge_mastery ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_user_knowledge_mastery" ON public.user_knowledge_mastery;
CREATE POLICY "demo_all_user_knowledge_mastery" ON public.user_knowledge_mastery
  FOR ALL USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.user_skill_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  skill_key text NOT NULL,
  declared_level double precision,
  observed_level double precision,
  verified_level double precision,
  confidence double precision NOT NULL DEFAULT 0,
  evidence_count integer NOT NULL DEFAULT 0,
  last_assessed_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_skill_profiles_user_skill_unique UNIQUE (user_id, skill_key)
);

ALTER TABLE public.user_skill_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_user_skill_profiles" ON public.user_skill_profiles;
CREATE POLICY "demo_all_user_skill_profiles" ON public.user_skill_profiles
  FOR ALL USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.user_learning_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  goal_type text,
  goal text NOT NULL,
  target_skills jsonb NOT NULL DEFAULT '[]'::jsonb,
  target_level text,
  deadline date,
  priority integer NOT NULL DEFAULT 3,
  status text NOT NULL DEFAULT 'active',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_learning_goals_status_check CHECK (
    status IN ('active', 'paused', 'completed', 'abandoned', 'adjusted')
  )
);

CREATE INDEX IF NOT EXISTS idx_user_learning_goals_user_status
  ON public.user_learning_goals (user_id, status);

ALTER TABLE public.user_learning_goals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_user_learning_goals" ON public.user_learning_goals;
CREATE POLICY "demo_all_user_learning_goals" ON public.user_learning_goals
  FOR ALL USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.profile_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  dimension text NOT NULL,
  claim_key text NOT NULL,
  claim_value jsonb,
  event_id uuid,
  work_output_id uuid,
  learning_event_row_id uuid,
  summary text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profile_evidence_user_dim
  ON public.profile_evidence (user_id, dimension, created_at DESC);

ALTER TABLE public.profile_evidence ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_profile_evidence" ON public.profile_evidence;
CREATE POLICY "demo_all_profile_evidence" ON public.profile_evidence
  FOR ALL USING (true) WITH CHECK (true);

CREATE TABLE IF NOT EXISTS public.recommendation_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  recommendation_id text,
  topic text NOT NULL,
  action text NOT NULL,
  signals jsonb NOT NULL DEFAULT '[]'::jsonb,
  scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  profile_version integer,
  path_id uuid,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recommendation_feedback_action_check CHECK (
    action IN (
      'impressed',
      'clicked',
      'dismissed',
      'started',
      'completed',
      'quiz_after',
      'retest_after'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_recommendation_feedback_user
  ON public.recommendation_feedback (user_id, created_at DESC);

ALTER TABLE public.recommendation_feedback ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_recommendation_feedback" ON public.recommendation_feedback;
CREATE POLICY "demo_all_recommendation_feedback" ON public.recommendation_feedback
  FOR ALL USING (true) WITH CHECK (true);

-- Task metadata on learning_steps for adaptive difficulty (Iteration C/D)
ALTER TABLE public.learning_steps
  ADD COLUMN IF NOT EXISTS difficulty_level integer,
  ADD COLUMN IF NOT EXISTS cognitive_level text,
  ADD COLUMN IF NOT EXISTS assessment_type text,
  ADD COLUMN IF NOT EXISTS expected_duration_minutes integer,
  ADD COLUMN IF NOT EXISTS prerequisite_knowledge jsonb DEFAULT '[]'::jsonb;
