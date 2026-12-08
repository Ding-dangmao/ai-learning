-- Force every user through the product usage guide once (after content-style setup).
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS product_guide_version integer NOT NULL DEFAULT 0;

UPDATE public.user_profiles
SET product_guide_version = 0
WHERE product_guide_version IS DISTINCT FROM 0;
