-- Pedagogy lives on the track row so publishing a style track needs no frontend change.
ALTER TABLE public.curriculum_tracks
  ADD COLUMN IF NOT EXISTS pedagogy text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'curriculum_tracks_pedagogy_check'
  ) THEN
    ALTER TABLE public.curriculum_tracks
      ADD CONSTRAINT curriculum_tracks_pedagogy_check
      CHECK (
        pedagogy IS NULL
        OR pedagogy IN ('theory', 'pseudocode', 'practice')
      );
  END IF;
END $$;

COMMENT ON COLUMN public.curriculum_tracks.pedagogy IS
  'Optional teaching morphology: theory | pseudocode | practice. Null = generic track.';

UPDATE public.curriculum_tracks
SET pedagogy = 'theory'
WHERE slug = 'redis-byor-theory' AND pedagogy IS NULL;

UPDATE public.curriculum_tracks
SET pedagogy = 'pseudocode'
WHERE slug = 'redis-byor-pseudocode' AND pedagogy IS NULL;

UPDATE public.curriculum_tracks
SET pedagogy = 'practice'
WHERE slug = 'redis-byor-practice' AND pedagogy IS NULL;
