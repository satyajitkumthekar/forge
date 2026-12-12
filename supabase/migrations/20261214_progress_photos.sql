-- Progress pictures: a client's front, side and back photos by day, so they
-- and their coach can see the change over time. Display only: never sent to
-- an AI.
--
-- Files live in the private `progress-photos` bucket at
-- {user_id}/{taken_on}-{view}.jpg (shrunk on the device). One picture per
-- view per day: adding again replaces it. They are kept until the client
-- removes them.
--
-- Who sees them: the client (their own), their coach and admins (read only),
-- the same gate as food logs and weigh-ins. Nothing here touches existing
-- data.

-- ============================================
-- TABLE
-- ============================================

CREATE TABLE IF NOT EXISTS public.progress_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  taken_on date NOT NULL,
  view text NOT NULL CHECK (view IN ('front', 'side', 'back')),
  path text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, taken_on, view)
);

ALTER TABLE public.progress_photos ENABLE ROW LEVEL SECURITY;

-- The path must be the owner's own file for that day and view, so a row can
-- never point at someone else's picture.
CREATE POLICY "Users read own progress photos" ON public.progress_photos
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);

CREATE POLICY "Staff read client progress photos" ON public.progress_photos
  FOR SELECT TO authenticated
  USING (public.is_staff_for(user_id));

CREATE POLICY "Users add own progress photos" ON public.progress_photos
  FOR INSERT TO authenticated
  WITH CHECK (
    (select auth.uid()) = user_id
    AND path = (select auth.uid())::text || '/' || taken_on::text || '-' || view || '.jpg'
  );

CREATE POLICY "Users replace own progress photos" ON public.progress_photos
  FOR UPDATE TO authenticated
  USING ((select auth.uid()) = user_id)
  WITH CHECK (
    (select auth.uid()) = user_id
    AND path = (select auth.uid())::text || '/' || taken_on::text || '-' || view || '.jpg'
  );

CREATE POLICY "Users remove own progress photos" ON public.progress_photos
  FOR DELETE TO authenticated
  USING ((select auth.uid()) = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.progress_photos TO authenticated;

-- ============================================
-- STORAGE BUCKET + POLICIES
-- ============================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('progress-photos', 'progress-photos', false, 3145728, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;

-- Owner: full control of their own folder
CREATE POLICY "Users read own progress photo files" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'progress-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text);

CREATE POLICY "Users upload own progress photo files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'progress-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text);

CREATE POLICY "Users replace own progress photo files" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'progress-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text)
  WITH CHECK (bucket_id = 'progress-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text);

CREATE POLICY "Users remove own progress photo files" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'progress-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text);

-- Staff: read only (admin = everyone, coach = own clients)
CREATE POLICY "Staff read client progress photo files" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'progress-photos' AND public.is_staff_for(((storage.foldername(name))[1])::uuid));
