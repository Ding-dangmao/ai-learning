-- Per-question answer + grade retention (never overwrite history rows; append on re-eval)

CREATE TABLE IF NOT EXISTS public.assessment_question_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL,
  evaluation_id uuid,
  question_id uuid NOT NULL,
  attempt_id uuid,
  user_id uuid NOT NULL,
  -- snapshot of learner answer at grading time (retained even if attempt row changes)
  answer_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  knowledge_key text,
  result text NOT NULL,
  score double precision,
  dimensions jsonb NOT NULL DEFAULT '{}'::jsonb,
  misconceptions jsonb,
  missing jsonb,
  grading_mode text,
  grader_notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT aqr_result_check CHECK (
    result IN ('demonstrated','partially_demonstrated','failed','uncertain')
  )
);

CREATE INDEX IF NOT EXISTS idx_aqr_assessment_user
  ON public.assessment_question_results (assessment_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_aqr_question
  ON public.assessment_question_results (question_id);
CREATE INDEX IF NOT EXISTS idx_aqr_evaluation
  ON public.assessment_question_results (evaluation_id);

-- Link evidence back to question/attempt when available
ALTER TABLE public.assessment_evidence
  ADD COLUMN IF NOT EXISTS question_id uuid,
  ADD COLUMN IF NOT EXISTS attempt_id uuid,
  ADD COLUMN IF NOT EXISTS answer_snapshot jsonb;

ALTER TABLE public.assessment_question_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS demo_all_assessment_question_results ON public.assessment_question_results;
CREATE POLICY demo_all_assessment_question_results ON public.assessment_question_results
  FOR ALL USING (true) WITH CHECK (true);
