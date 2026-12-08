-- Fork copies code_language + book context; TOPC auth.uid() may be null.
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

  INSERT INTO public.learning_paths (
    topic, title, user_id, forked_from_id, is_public, is_approved, is_completed,
    content_style, content_length, content_complexity, preferred_examples,
    learning_approach, difficulty_level, category, tags, code_language,
    like_count, view_count, fork_count
  )
  VALUES (
    src.topic,
    COALESCE(src.title, src.topic) || ' (副本)',
    new_owner_id,
    source_path_id,
    false, true, false,
    src.content_style, src.content_length, src.content_complexity,
    src.preferred_examples, src.learning_approach, src.difficulty_level,
    src.category, src.tags, src.code_language,
    0, 0, 0
  )
  RETURNING id INTO new_id;

  INSERT INTO public.learning_steps (
    path_id, title, content, detailed_content, order_index, completed
  )
  SELECT new_id, s.title, s.content, s.detailed_content, s.order_index, false
  FROM public.learning_steps s
  WHERE s.path_id = source_path_id
  ORDER BY s.order_index;

  INSERT INTO public.learning_path_book_context (
    path_id, bookgraph_book_id, selected_entity_ids, pack_snapshot_meta, updated_at
  )
  SELECT new_id, b.bookgraph_book_id, b.selected_entity_ids, b.pack_snapshot_meta, now()
  FROM public.learning_path_book_context b
  WHERE b.path_id = source_path_id
  ON CONFLICT (path_id) DO NOTHING;

  INSERT INTO public.path_interactions (user_id, path_id, interaction_type)
  VALUES (new_owner_id, source_path_id, 'fork');

  UPDATE public.learning_paths
  SET fork_count = COALESCE(fork_count, 0) + 1, updated_at = now()
  WHERE id = source_path_id;

  RETURN new_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fork_learning_path(uuid, uuid) TO anon, authenticated, service_role;
