-- Persist step inline-quiz answers (restore across sessions / devices).

CREATE TABLE IF NOT EXISTS public.inline_quiz_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  path_id uuid,
  step_id uuid,
  quiz_id text NOT NULL,
  quiz_type text,
  prompt text,
  selected jsonb NOT NULL DEFAULT '[]'::jsonb,
  short_answer text,
  correct_answer jsonb,
  is_correct boolean,
  explanation_shown boolean NOT NULL DEFAULT false,
  submitted boolean NOT NULL DEFAULT true,
  event_id uuid,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT inline_quiz_attempts_user_quiz_unique
    UNIQUE NULLS NOT DISTINCT (user_id, path_id, step_id, quiz_id)
);

CREATE INDEX IF NOT EXISTS idx_iqa_user_path_step
  ON public.inline_quiz_attempts (user_id, path_id, step_id);

CREATE INDEX IF NOT EXISTS idx_iqa_user_quiz
  ON public.inline_quiz_attempts (user_id, quiz_id);

ALTER TABLE public.inline_quiz_attempts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_inline_quiz_attempts ON public.inline_quiz_attempts;
CREATE POLICY demo_all_inline_quiz_attempts ON public.inline_quiz_attempts
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS inline_quiz_attempts_own ON public.inline_quiz_attempts;
CREATE POLICY inline_quiz_attempts_own ON public.inline_quiz_attempts
  FOR ALL
  USING (auth.uid() IS NULL OR auth.uid() = user_id)
  WITH CHECK (auth.uid() IS NULL OR auth.uid() = user_id);
