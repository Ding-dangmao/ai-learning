-- Force every user (new + existing) through content-style setup once.
-- Bump CONTENT_STYLE_SETUP_VERSION in the frontend when re-prompting again.

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS content_style_setup_version integer NOT NULL DEFAULT 0;

-- Existing users must see the setup again.
UPDATE public.user_profiles
SET content_style_setup_version = 0
WHERE content_style_setup_version IS DISTINCT FROM 0;
