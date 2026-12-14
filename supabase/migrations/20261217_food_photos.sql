-- Food photos: the photo a client sends with a food log is kept with that
-- log, so the client and their coach can look at the plate afterwards.
-- It is the same picture the food analyser was sent (already shrunk on the
-- device), stored once the numbers are back.
--
-- Files live in the private `food-photos` bucket at {user_id}/{uuid}.jpg.
-- Each food logged from that photo points at it through
-- food_entries.photo_path. Photos are kept 30 days: the daily
-- purge-meal-photos edge function removes older files, and the app never
-- shows a photo past that age, so a late purge never shows a stale one.
--
-- Who sees them: the client (their own, and they can remove it), their
-- coach and admins (read only), the same gate as food logs. Nothing here
-- changes or fills in existing rows.

-- Never queue behind a busy table: give up after 3 seconds instead
SET LOCAL lock_timeout = '3s';

-- ============================================
-- WHERE A FOOD POINTS AT ITS PHOTO
-- ============================================

ALTER TABLE public.food_entries
  ADD COLUMN IF NOT EXISTS photo_path text;

COMMENT ON COLUMN public.food_entries.photo_path IS
  'The photo this food was logged from, as a path in the private food-photos bucket ({user_id}/{uuid}.jpg). NULL for typed logs, shortcuts and older rows. The file is deleted after 30 days; the path may outlive it.';

-- A food can only point at a file in its own owner's folder. NOT VALID
-- skips the scan under the table lock; every existing row is NULL, so the
-- check that follows passes without blocking anyone.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'food_entries_photo_path_own' AND conrelid = 'public.food_entries'::regclass
  ) THEN
    ALTER TABLE public.food_entries
      ADD CONSTRAINT food_entries_photo_path_own
      CHECK (photo_path IS NULL OR photo_path LIKE user_id::text || '/%') NOT VALID;
  END IF;
END $$;

ALTER TABLE public.food_entries VALIDATE CONSTRAINT food_entries_photo_path_own;

-- ============================================
-- STORAGE BUCKET + POLICIES
-- ============================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('food-photos', 'food-photos', false, 2097152, ARRAY['image/jpeg'])
ON CONFLICT (id) DO NOTHING;

-- Owner: add, look at and remove files in their own folder. No replacing:
-- every photo gets a new name.
CREATE POLICY "Users read own food photo files" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'food-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text);

CREATE POLICY "Users upload own food photo files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'food-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text);

CREATE POLICY "Users remove own food photo files" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'food-photos' AND (storage.foldername(name))[1] = (select auth.uid())::text);

-- Staff: read only (admin = everyone, coach = own clients)
CREATE POLICY "Staff read client food photo files" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'food-photos' AND public.is_staff_for(((storage.foldername(name))[1])::uuid));

-- Let the API layer see the new column straight away
NOTIFY pgrst, 'reload schema';
