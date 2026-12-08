-- Book learning catalog + path book context (TOPC ↔ BookGraph bridge)

CREATE TABLE IF NOT EXISTS public.book_learning_catalog (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  bookgraph_book_id uuid NOT NULL UNIQUE,
  title text NOT NULL,
  author text,
  category text,
  stats jsonb DEFAULT '{}'::jsonb NOT NULL,
  overview_json jsonb DEFAULT '{}'::jsonb NOT NULL,
  status text DEFAULT 'ready' NOT NULL,
  synced_at timestamptz DEFAULT now() NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_book_learning_catalog_synced
  ON public.book_learning_catalog (synced_at DESC);

CREATE TABLE IF NOT EXISTS public.learning_path_book_context (
  path_id uuid NOT NULL PRIMARY KEY REFERENCES public.learning_paths(id) ON DELETE CASCADE,
  bookgraph_book_id uuid NOT NULL,
  selected_entity_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
  pack_snapshot_meta jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_learning_path_book_context_book
  ON public.learning_path_book_context (bookgraph_book_id);

ALTER TABLE public.book_learning_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_path_book_context ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "demo_all_book_learning_catalog" ON public.book_learning_catalog;
CREATE POLICY "demo_all_book_learning_catalog"
  ON public.book_learning_catalog FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "demo_all_learning_path_book_context" ON public.learning_path_book_context;
CREATE POLICY "demo_all_learning_path_book_context"
  ON public.learning_path_book_context FOR ALL USING (true) WITH CHECK (true);
