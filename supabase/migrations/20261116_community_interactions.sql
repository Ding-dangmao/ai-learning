-- Community interactions: like / view / fork RPCs

CREATE UNIQUE INDEX IF NOT EXISTS idx_path_interactions_like_unique
  ON public.path_interactions (user_id, path_id)
  WHERE interaction_type = 'like';

CREATE UNIQUE INDEX IF NOT EXISTS idx_path_interactions_view_unique
  ON public.path_interactions (user_id, path_id)
  WHERE interaction_type = 'view';

CREATE OR REPLACE FUNCTION public.toggle_like(
  path_id_param uuid,
  user_id_param uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  existing_id uuid;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> user_id_param THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT id INTO existing_id
  FROM public.path_interactions
  WHERE user_id = user_id_param
    AND path_id = path_id_param
    AND interaction_type = 'like'
  LIMIT 1;

  IF existing_id IS NOT NULL THEN
    DELETE FROM public.path_interactions WHERE id = existing_id;
    UPDATE public.learning_paths
    SET like_count = GREATEST(COALESCE(like_count, 0) - 1, 0),
        updated_at = now()
    WHERE id = path_id_param;
    RETURN false;
  END IF;

  INSERT INTO public.path_interactions (user_id, path_id, interaction_type)
  VALUES (user_id_param, path_id_param, 'like');

  UPDATE public.learning_paths
  SET like_count = COALESCE(like_count, 0) + 1,
      updated_at = now()
  WHERE id = path_id_param;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.increment_view_count(
  path_id_param uuid,
  viewer_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() <> viewer_id THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  BEGIN
    INSERT INTO public.path_interactions (user_id, path_id, interaction_type)
    VALUES (viewer_id, path_id_param, 'view');
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  UPDATE public.learning_paths
  SET view_count = COALESCE(view_count, 0) + 1,
      updated_at = now()
  WHERE id = path_id_param;
END;
$$;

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

  SELECT * INTO src
  FROM public.learning_paths
  WHERE id = source_path_id
    AND COALESCE(is_public, false) = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Source path not found or not public';
  END IF;

  INSERT INTO public.learning_paths (
    topic,
    title,
    user_id,
    forked_from_id,
    is_public,
    is_approved,
    is_completed,
    content_style,
    content_length,
    content_complexity,
    preferred_examples,
    learning_approach,
    difficulty_level,
    category,
    tags,
    like_count,
    view_count,
    fork_count
  )
  VALUES (
    src.topic,
    COALESCE(src.title, src.topic) || ' (副本)',
    new_owner_id,
    source_path_id,
    false,
    true,
    false,
    src.content_style,
    src.content_length,
    src.content_complexity,
    src.preferred_examples,
    src.learning_approach,
    src.difficulty_level,
    src.category,
    src.tags,
    0,
    0,
    0
  )
  RETURNING id INTO new_id;

  INSERT INTO public.learning_steps (
    path_id, title, content, detailed_content, order_index, completed
  )
  SELECT
    new_id,
    s.title,
    s.content,
    s.detailed_content,
    s.order_index,
    false
  FROM public.learning_steps s
  WHERE s.path_id = source_path_id
  ORDER BY s.order_index;

  INSERT INTO public.path_interactions (user_id, path_id, interaction_type)
  VALUES (new_owner_id, source_path_id, 'fork');

  UPDATE public.learning_paths
  SET fork_count = COALESCE(fork_count, 0) + 1,
      updated_at = now()
  WHERE id = source_path_id;

  RETURN new_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.toggle_like(uuid, uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.increment_view_count(uuid, uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fork_learning_path(uuid, uuid) TO anon, authenticated, service_role;
