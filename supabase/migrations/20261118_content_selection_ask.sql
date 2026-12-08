-- Per-user, per-article text selection Ask-AI dialogues.
-- Community author's dialogues stay on the source path; fork copies once then diverges.

CREATE TABLE IF NOT EXISTS public.content_text_selections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  path_id uuid NOT NULL REFERENCES public.learning_paths(id) ON DELETE CASCADE,
  step_id uuid NOT NULL,
  selected_text text NOT NULL,
  quote_prefix text,
  quote_suffix text,
  start_offset integer,
  end_offset integer,
  mark_style text NOT NULL DEFAULT 'underline',
  forked_from_selection_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cts_user_path_step
  ON public.content_text_selections (user_id, path_id, step_id);

CREATE INDEX IF NOT EXISTS idx_cts_path
  ON public.content_text_selections (path_id);

CREATE TABLE IF NOT EXISTS public.content_selection_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  selection_id uuid NOT NULL REFERENCES public.content_text_selections(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_csm_selection_created
  ON public.content_selection_messages (selection_id, created_at);

ALTER TABLE public.content_text_selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_selection_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS demo_all_content_text_selections ON public.content_text_selections;
CREATE POLICY demo_all_content_text_selections ON public.content_text_selections
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS demo_all_content_selection_messages ON public.content_selection_messages;
CREATE POLICY demo_all_content_selection_messages ON public.content_selection_messages
  FOR ALL USING (true) WITH CHECK (true);

-- Extend fork: one-time copy of author's selection dialogues into personal copy (no later sync).
CREATE OR REPLACE FUNCTION public.fork_learning_path(
  source_path_id uuid,
  new_owner_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  src public.learning_paths%ROWTYPE;
  new_id uuid;
  existing_id uuid;
  src_owner uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> new_owner_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF new_owner_id IS NULL THEN
    RAISE EXCEPTION 'new_owner_id required';
  END IF;

  SELECT * INTO src
  FROM public.learning_paths
  WHERE id = source_path_id
    AND COALESCE(is_public, false) = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source path not found or not public';
  END IF;

  src_owner := src.user_id;

  SELECT id INTO existing_id
  FROM public.learning_paths
  WHERE user_id = new_owner_id
    AND forked_from_id = source_path_id
  ORDER BY created_at DESC NULLS LAST
  LIMIT 1;

  IF existing_id IS NOT NULL THEN
    RETURN existing_id;
  END IF;

  INSERT INTO public.learning_paths (
    topic, title, user_id, forked_from_id,
    is_public, is_approved, is_completed, is_featured, featured_at, published_at,
    content_style, content_length, content_complexity, preferred_examples,
    learning_approach, difficulty_level, category, tags, code_language,
    like_count, view_count, fork_count,
    audio_script, audio_url, podcast_script, mental_model_images, estimated_hours
  )
  VALUES (
    src.topic,
    COALESCE(NULLIF(TRIM(src.title), ''), src.topic) || ' (副本)',
    new_owner_id,
    source_path_id,
    false, true, false, false, NULL, NULL,
    src.content_style, src.content_length, src.content_complexity, src.preferred_examples,
    src.learning_approach, src.difficulty_level, src.category, src.tags, src.code_language,
    0, 0, 0,
    NULL, NULL, NULL, NULL, src.estimated_hours
  )
  RETURNING id INTO new_id;

  INSERT INTO public.learning_steps (
    path_id, title, content, detailed_content, order_index, completed,
    difficulty_level, cognitive_level, assessment_type,
    expected_duration_minutes, prerequisite_knowledge
  )
  SELECT
    new_id, s.title, s.content, s.detailed_content, s.order_index, false,
    s.difficulty_level, s.cognitive_level, s.assessment_type,
    s.expected_duration_minutes, s.prerequisite_knowledge
  FROM public.learning_steps s
  WHERE s.path_id = source_path_id
  ORDER BY s.order_index;

  INSERT INTO public.learning_path_book_context (
    path_id, bookgraph_book_id, selected_entity_ids, pack_snapshot_meta, updated_at
  )
  SELECT
    new_id, b.bookgraph_book_id, b.selected_entity_ids,
    COALESCE(b.pack_snapshot_meta, '{}'::jsonb), now()
  FROM public.learning_path_book_context b
  WHERE b.path_id = source_path_id
  ON CONFLICT (path_id) DO NOTHING;

  IF to_regclass('public.tutorial_assessment_blueprints') IS NOT NULL THEN
    INSERT INTO public.tutorial_assessment_blueprints (
      path_id, trigger_step_index, trigger_ratio, assessment_config, status, created_at, updated_at
    )
    SELECT
      new_id, b.trigger_step_index, b.trigger_ratio,
      COALESCE(b.assessment_config, '{}'::jsonb), COALESCE(b.status, 'active'), now(), now()
    FROM public.tutorial_assessment_blueprints b
    WHERE b.path_id = source_path_id;
  END IF;

  -- One-time copy of community author's selection Ask-AI threads (then diverge).
  IF to_regclass('public.content_text_selections') IS NOT NULL THEN
    WITH step_map AS (
      SELECT s_old.id AS old_step_id, s_new.id AS new_step_id
      FROM public.learning_steps s_old
      JOIN public.learning_steps s_new
        ON s_new.path_id = new_id
       AND s_new.order_index = s_old.order_index
      WHERE s_old.path_id = source_path_id
    ),
    copied AS (
      INSERT INTO public.content_text_selections (
        user_id, path_id, step_id, selected_text, quote_prefix, quote_suffix,
        start_offset, end_offset, mark_style, forked_from_selection_id, created_at, updated_at
      )
      SELECT
        new_owner_id,
        new_id,
        sm.new_step_id,
        sel.selected_text,
        sel.quote_prefix,
        sel.quote_suffix,
        sel.start_offset,
        sel.end_offset,
        sel.mark_style,
        sel.id,
        now(),
        now()
      FROM public.content_text_selections sel
      JOIN step_map sm ON sm.old_step_id = sel.step_id
      WHERE sel.path_id = source_path_id
        AND sel.user_id = src_owner
      RETURNING id, forked_from_selection_id
    )
    INSERT INTO public.content_selection_messages (
      selection_id, user_id, role, content, created_at
    )
    SELECT
      c.id,
      new_owner_id,
      m.role,
      m.content,
      m.created_at
    FROM copied c
    JOIN public.content_selection_messages m
      ON m.selection_id = c.forked_from_selection_id
    ORDER BY m.created_at;
  END IF;

  INSERT INTO public.path_interactions (user_id, path_id, interaction_type)
  SELECT new_owner_id, source_path_id, 'fork'
  WHERE NOT EXISTS (
    SELECT 1 FROM public.path_interactions pi
    WHERE pi.user_id = new_owner_id
      AND pi.path_id = source_path_id
      AND pi.interaction_type = 'fork'
  );

  UPDATE public.learning_paths
  SET fork_count = COALESCE(fork_count, 0) + 1, updated_at = now()
  WHERE id = source_path_id;

  RETURN new_id;
EXCEPTION
  WHEN unique_violation THEN
    SELECT id INTO existing_id
    FROM public.learning_paths
    WHERE user_id = new_owner_id
      AND forked_from_id = source_path_id
    LIMIT 1;
    IF existing_id IS NULL THEN
      RAISE;
    END IF;
    RETURN existing_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fork_learning_path(uuid, uuid) TO anon, authenticated, service_role;
