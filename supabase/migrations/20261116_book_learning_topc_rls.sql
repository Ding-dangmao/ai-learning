-- TOPC unified login does not mint Supabase JWTs, so auth.uid() is null.
-- Allow book-learning plan writes keyed by client-side TOPC user UUID.
-- (Same demo posture as learning_paths / book_learning_catalog.)

ALTER TABLE public.book_learning_plans
  DROP CONSTRAINT IF EXISTS book_learning_plans_user_id_fkey;

DROP POLICY IF EXISTS users_own_book_learning_plans ON public.book_learning_plans;
CREATE POLICY demo_all_book_learning_plans ON public.book_learning_plans
  FOR ALL USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS users_own_book_learning_modules ON public.book_learning_modules;
CREATE POLICY demo_all_book_learning_modules ON public.book_learning_modules
  FOR ALL USING (true) WITH CHECK (true);
