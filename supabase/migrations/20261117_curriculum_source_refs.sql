-- Optional book / chapter anchors for curriculum prerequisites.
ALTER TABLE public.curriculum_prereqs
  ADD COLUMN IF NOT EXISTS source_refs jsonb DEFAULT '[]'::jsonb NOT NULL;

COMMENT ON COLUMN public.curriculum_prereqs.source_refs IS
  'BookGraph anchors: [{bookgraph_book_id,title,chapter_ids,chapter_titles,note}]';
