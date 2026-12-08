-- Personal forks: content-only copy (no owner progress / community state).
-- Deleting a community source must not cascade-delete personal copies.

ALTER TABLE public.learning_paths
  DROP CONSTRAINT IF EXISTS learning_paths_forked_from_id_fkey;

ALTER TABLE public.learning_paths
  ADD CONSTRAINT learning_paths_forked_from_id_fkey
  FOREIGN KEY (forked_from_id)
  REFERENCES public.learning_paths(id)
  ON DELETE SET NULL;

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

  -- Reuse existing personal copy of this community path.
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
    topic,
    title,
    user_id,
    forked_from_id,
    is_public,
    is_approved,
    is_completed,
    is_featured,
    featured_at,
    published_at,
    content_style,
    content_length,
    content_complexity,
    preferred_examples,
    learning_approach,
    difficulty_level,
    category,
    tags,
    code_language,
    like_count,
    view_count,
    fork_count,
    audio_script,
    audio_url,
    podcast_script,
    mental_model_images,
    estimated_hours
  )
  VALUES (
    src.topic,
    COALESCE(NULLIF(TRIM(src.title), ''), src.topic) || ' (副本)',
    new_owner_id,
    source_path_id,
    false,
    true,
    false,
    false,
    NULL,
    NULL,
    src.content_style,
    src.content_length,
    src.content_complexity,
    src.preferred_examples,
    src.learning_approach,
    src.difficulty_level,
    src.category,
    src.tags,
    src.code_language,
    0,
    0,
    0,
    NULL,
    NULL,
    NULL,
    NULL,
    src.estimated_hours
  )
  RETURNING id INTO new_id;

  -- Tutorial content only; never copy step completion / owner progress.
  INSERT INTO public.learning_steps (
    path_id,
    title,
    content,
    detailed_content,
    order_index,
    completed,
    difficulty_level,
    cognitive_level,
    assessment_type,
    expected_duration_minutes,
    prerequisite_knowledge
  )
  SELECT
    new_id,
    s.title,
    s.content,
    s.detailed_content,
    s.order_index,
    false,
    s.difficulty_level,
    s.cognitive_level,
    s.assessment_type,
    s.expected_duration_minutes,
    s.prerequisite_knowledge
  FROM public.learning_steps s
  WHERE s.path_id = source_path_id
  ORDER BY s.order_index;

  INSERT INTO public.learning_path_book_context (
    path_id, bookgraph_book_id, selected_entity_ids, pack_snapshot_meta, updated_at
  )
  SELECT
    new_id,
    b.bookgraph_book_id,
    b.selected_entity_ids,
    COALESCE(b.pack_snapshot_meta, '{}'::jsonb),
    now()
  FROM public.learning_path_book_context b
  WHERE b.path_id = source_path_id
  ON CONFLICT (path_id) DO NOTHING;

  -- Path-level assessment templates only. Never copy per-user assessments / attempts / evidence.
  IF to_regclass('public.tutorial_assessment_blueprints') IS NOT NULL THEN
    INSERT INTO public.tutorial_assessment_blueprints (
      path_id,
      trigger_step_index,
      trigger_ratio,
      assessment_config,
      status,
      created_at,
      updated_at
    )
    SELECT
      new_id,
      b.trigger_step_index,
      b.trigger_ratio,
      COALESCE(b.assessment_config, '{}'::jsonb),
      COALESCE(b.status, 'active'),
      now(),
      now()
    FROM public.tutorial_assessment_blueprints b
    WHERE b.path_id = source_path_id;
  END IF;

  INSERT INTO public.path_interactions (user_id, path_id, interaction_type)
  SELECT new_owner_id, source_path_id, 'fork'
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.path_interactions pi
    WHERE pi.user_id = new_owner_id
      AND pi.path_id = source_path_id
      AND pi.interaction_type = 'fork'
  );

  UPDATE public.learning_paths
  SET fork_count = COALESCE(fork_count, 0) + 1, updated_at = now()
  WHERE id = source_path_id;

  RETURN new_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fork_learning_path(uuid, uuid) TO anon, authenticated, service_role;
