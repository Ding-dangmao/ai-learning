-- Restore FKs lost when dumping into topc_learn (PostgREST embeds need them).
-- Without learning_paths_user_id_fkey, community/featured queries return PGRST200.

INSERT INTO profiles (id, created_at, updated_at)
SELECT DISTINCT lp.user_id, now(), now()
FROM learning_paths lp
LEFT JOIN profiles p ON p.id = lp.user_id
WHERE lp.user_id IS NOT NULL AND p.id IS NULL
ON CONFLICT (id) DO NOTHING;

ALTER TABLE learning_paths
  DROP CONSTRAINT IF EXISTS learning_paths_user_id_fkey;
ALTER TABLE learning_paths
  ADD CONSTRAINT learning_paths_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

INSERT INTO profiles (id, created_at, updated_at)
SELECT DISTINCT t.user_id, now(), now()
FROM path_interactions t
LEFT JOIN profiles p ON p.id = t.user_id
WHERE t.user_id IS NOT NULL AND p.id IS NULL
ON CONFLICT (id) DO NOTHING;

ALTER TABLE path_interactions
  DROP CONSTRAINT IF EXISTS path_interactions_user_id_fkey;
ALTER TABLE path_interactions
  ADD CONSTRAINT path_interactions_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

INSERT INTO profiles (id, created_at, updated_at)
SELECT DISTINCT t.user_id, now(), now()
FROM learning_sessions t
LEFT JOIN profiles p ON p.id = t.user_id
WHERE t.user_id IS NOT NULL AND p.id IS NULL
ON CONFLICT (id) DO NOTHING;

ALTER TABLE learning_sessions
  DROP CONSTRAINT IF EXISTS learning_sessions_user_id_fkey;
ALTER TABLE learning_sessions
  ADD CONSTRAINT learning_sessions_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

INSERT INTO profiles (id, created_at, updated_at)
SELECT DISTINCT t.user_id, now(), now()
FROM content_text_selections t
LEFT JOIN profiles p ON p.id = t.user_id
WHERE t.user_id IS NOT NULL AND p.id IS NULL
ON CONFLICT (id) DO NOTHING;

ALTER TABLE content_text_selections
  DROP CONSTRAINT IF EXISTS content_text_selections_user_id_fkey;
ALTER TABLE content_text_selections
  ADD CONSTRAINT content_text_selections_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

NOTIFY pgrst, 'reload schema';
