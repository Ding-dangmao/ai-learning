-- Auto-generated bootstrap schema from types.ts for local demo
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS public.profiles (
  created_at timestamptz DEFAULT now() NOT NULL,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  username text,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.user_profiles (
  avatar_url text,
  bio text,
  business_context text,
  content_complexity text,
  created_at timestamptz DEFAULT now() NOT NULL,
  current_tools jsonb,
  daily_learning_time_minutes integer,
  content_style_setup_version integer DEFAULT 0 NOT NULL,
  product_guide_version integer DEFAULT 0 NOT NULL,
  default_code_language text,
  default_content_complexity text,
  default_content_length text,
  default_content_style text,
  default_learning_approach text,
  default_preferred_examples text,
  display_name text,
  experience_level text,
  "function" text,
  goals_long_term text,
  goals_short_term text,
  immediate_challenge text,
  industry text,
  last_learning_date timestamptz,
  learning_goals jsonb,
  learning_streak_days integer,
  learning_style text,
  longest_streak_days integer,
  notification_preferences jsonb,
  onboarding_completed boolean,
  onboarding_completed_at timestamptz,
  preferred_formats jsonb,
  preferred_learning_times jsonb,
  preferred_pace text,
  role text,
  skill_ai_reasoning integer,
  skill_apps integer,
  skill_automation integer,
  skill_data integer,
  time_horizon text,
  timezone text,
  total_learning_time_minutes integer,
  total_paths_completed numeric,
  total_steps_completed numeric,
  updated_at timestamptz DEFAULT now() NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (user_id)
);

CREATE TABLE IF NOT EXISTS public.learning_paths (
  audio_script text,
  audio_url text,
  category text,
  content_complexity text,
  content_length text,
  content_style text,
  created_at timestamptz DEFAULT now() NOT NULL,
  difficulty_level text,
  estimated_hours integer,
  featured_at timestamptz,
  fork_count integer,
  forked_from_id uuid,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  is_approved boolean,
  is_completed boolean,
  is_featured boolean,
  is_public boolean,
  learning_approach text,
  like_count integer,
  mental_model_images jsonb,
  podcast_script text,
  preferred_examples text,
  published_at timestamptz,
  tags jsonb,
  title text,
  topic text NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  user_id uuid NOT NULL,
  view_count integer,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.learning_steps (
  completed boolean,
  content text,
  created_at timestamptz DEFAULT now() NOT NULL,
  detailed_content text,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  order_index integer NOT NULL,
  path_id uuid NOT NULL,
  title text NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.learning_sessions (
  audio_completed boolean,
  audio_played boolean,
  content_mode text,
  content_scrolled_percent numeric,
  created_at timestamptz DEFAULT now() NOT NULL,
  device_type text,
  duration_seconds integer,
  ended_at timestamptz,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  interactions_count integer,
  path_id uuid,
  referrer_source text,
  started_at timestamptz NOT NULL,
  step_id uuid,
  user_id uuid NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.progress_tracking (
  attempts_count integer,
  completed_at timestamptz,
  completion_time numeric,
  created_at timestamptz DEFAULT now() NOT NULL,
  difficulty_rating integer,
  examples_viewed numeric,
  hints_requested numeric,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  metadata jsonb,
  module_id uuid,
  remediation_needed boolean,
  skipped boolean,
  step_id uuid,
  success_rate numeric,
  system_difficulty_rating integer,
  user_id uuid NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.behavior_logs (
  action_type text NOT NULL,
  attempts integer,
  content_id uuid,
  content_type text,
  created_at timestamptz DEFAULT now() NOT NULL,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  metadata jsonb,
  path_id uuid,
  step_id uuid,
  task_failure_count integer,
  task_success_count integer,
  time_on_content integer,
  timestamp timestamptz DEFAULT now() NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.path_interactions (
  created_at timestamptz DEFAULT now() NOT NULL,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  interaction_type text NOT NULL,
  path_id uuid NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.mental_model_images (
  created_at timestamptz DEFAULT now(),
  display_order integer NOT NULL,
  error text,
  generated_at timestamptz,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  image_url text,
  path_id uuid NOT NULL,
  prompt text NOT NULL,
  status text NOT NULL,
  updated_at timestamptz DEFAULT now(),
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.prompt_logs (
  category text,
  context_used text,
  created_at timestamptz DEFAULT now() NOT NULL,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  metadata jsonb,
  path_id uuid,
  prompt_text text NOT NULL,
  response_length integer,
  session_id uuid,
  step_id uuid,
  timestamp timestamptz DEFAULT now() NOT NULL,
  user_id uuid NOT NULL,
  user_rating integer,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.user_activity_events (
  created_at timestamptz DEFAULT now() NOT NULL,
  event_data jsonb,
  event_type text NOT NULL,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  path_id uuid,
  step_id uuid,
  user_id uuid NOT NULL,
  PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.work_outputs (
  assessment_status text,
  auto_score numeric,
  created_at timestamptz DEFAULT now() NOT NULL,
  description text,
  difficulty_rating integer,
  feedback_summary text,
  file_reference text,
  file_url text,
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  manual_score numeric,
  metadata jsonb,
  path_id uuid,
  project_type text NOT NULL,
  skill_tags_used jsonb,
  step_id uuid,
  time_to_complete integer,
  title text NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  user_id uuid NOT NULL,
  PRIMARY KEY (id)
);

CREATE INDEX IF NOT EXISTS idx_learning_paths_user ON public.learning_paths(user_id);
CREATE INDEX IF NOT EXISTS idx_learning_steps_path ON public.learning_steps(path_id);

-- Permissive RLS for local demo
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_profiles" ON public.profiles;
CREATE POLICY "demo_all_profiles" ON public.profiles FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_user_profiles" ON public.user_profiles;
CREATE POLICY "demo_all_user_profiles" ON public.user_profiles FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.learning_paths ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_learning_paths" ON public.learning_paths;
CREATE POLICY "demo_all_learning_paths" ON public.learning_paths FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.learning_steps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_learning_steps" ON public.learning_steps;
CREATE POLICY "demo_all_learning_steps" ON public.learning_steps FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.learning_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_learning_sessions" ON public.learning_sessions;
CREATE POLICY "demo_all_learning_sessions" ON public.learning_sessions FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.progress_tracking ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_progress_tracking" ON public.progress_tracking;
CREATE POLICY "demo_all_progress_tracking" ON public.progress_tracking FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.behavior_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_behavior_logs" ON public.behavior_logs;
CREATE POLICY "demo_all_behavior_logs" ON public.behavior_logs FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.path_interactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_path_interactions" ON public.path_interactions;
CREATE POLICY "demo_all_path_interactions" ON public.path_interactions FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.mental_model_images ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_mental_model_images" ON public.mental_model_images;
CREATE POLICY "demo_all_mental_model_images" ON public.mental_model_images FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.prompt_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_prompt_logs" ON public.prompt_logs;
CREATE POLICY "demo_all_prompt_logs" ON public.prompt_logs FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.user_activity_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_user_activity_events" ON public.user_activity_events;
CREATE POLICY "demo_all_user_activity_events" ON public.user_activity_events FOR ALL USING (true) WITH CHECK (true);
ALTER TABLE public.work_outputs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "demo_all_work_outputs" ON public.work_outputs;
CREATE POLICY "demo_all_work_outputs" ON public.work_outputs FOR ALL USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    INSERT INTO public.profiles (id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  BEGIN
    INSERT INTO public.user_profiles (user_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

