-- Per-user book learning plan + modules (auto-split projects)

CREATE TABLE IF NOT EXISTS public.book_learning_plans (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  bookgraph_book_id uuid NOT NULL,
  title text NOT NULL,
  status text DEFAULT 'ready' NOT NULL,
  split_meta jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  UNIQUE (user_id, bookgraph_book_id)
);

CREATE INDEX IF NOT EXISTS idx_book_learning_plans_user
  ON public.book_learning_plans (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_book_learning_plans_book
  ON public.book_learning_plans (bookgraph_book_id);

CREATE TABLE IF NOT EXISTS public.book_learning_modules (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  plan_id uuid NOT NULL REFERENCES public.book_learning_plans(id) ON DELETE CASCADE,
  order_index integer DEFAULT 0 NOT NULL,
  title text NOT NULL,
  chapter_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
  chapter_titles jsonb DEFAULT '[]'::jsonb NOT NULL,
  path_id uuid REFERENCES public.learning_paths(id) ON DELETE SET NULL,
  source text DEFAULT 'auto' NOT NULL CHECK (source IN ('auto', 'custom')),
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_book_learning_modules_plan
  ON public.book_learning_modules (plan_id, order_index);

CREATE INDEX IF NOT EXISTS idx_book_learning_modules_path
  ON public.book_learning_modules (path_id);

ALTER TABLE public.book_learning_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.book_learning_modules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "users_own_book_learning_plans" ON public.book_learning_plans;
CREATE POLICY "users_own_book_learning_plans"
  ON public.book_learning_plans FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "users_own_book_learning_modules" ON public.book_learning_modules;
CREATE POLICY "users_own_book_learning_modules"
  ON public.book_learning_modules FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.book_learning_plans p
      WHERE p.id = plan_id AND p.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.book_learning_plans p
      WHERE p.id = plan_id AND p.user_id = auth.uid()
    )
  );
