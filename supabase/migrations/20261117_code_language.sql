-- Preferred programming language for code-focused examples
ALTER TABLE public.learning_paths
  ADD COLUMN IF NOT EXISTS code_language text;

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS default_code_language text;
