-- Weigh-ins and cookbook PDFs (10 Dec 2026)
--
-- Additive only: two new tables, one private storage bucket with its
-- policies, and three small functions. Nothing existing is altered.
--
-- 1. weight_logs: one weigh-in per client per day, in kg. Clients write their
--    own; staff (admin, or the client's coach) read.
-- 2. cookbook_pdfs + the 'cookbook-pdfs' bucket: the one cookbook PDF a coach
--    uploads for a client, shown to the client exactly as it is. Staff write;
--    the client reads and can only stamp when they first opened it.

-- ============================================
-- WEIGH-INS
-- ============================================

CREATE TABLE public.weight_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date date NOT NULL,
  weight_kg numeric(5,1) NOT NULL CHECK (weight_kg BETWEEN 20 AND 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, log_date)
);

CREATE TRIGGER weight_logs_updated_at BEFORE UPDATE ON public.weight_logs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.weight_logs ENABLE ROW LEVEL SECURITY;

-- Same rules as cardio_logs: the client owns their rows (dates within the
-- app's reach, with a day of slack for time zones ahead of UTC); staff read.
CREATE POLICY "Users read own weigh-ins" ON public.weight_logs
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' weigh-ins" ON public.weight_logs
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));
CREATE POLICY "Users add own weigh-ins" ON public.weight_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()) AND log_date BETWEEN current_date - 400 AND current_date + 1);
CREATE POLICY "Users change own weigh-ins" ON public.weight_logs
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()) AND log_date BETWEEN current_date - 400 AND current_date + 1);
CREATE POLICY "Users remove own weigh-ins" ON public.weight_logs
  FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

REVOKE ALL ON public.weight_logs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.weight_logs TO authenticated;

-- The admin grid in one call: for each requested client the caller may see,
-- their weigh-ins since p_from (oldest first) and their latest one ever.
-- SECURITY INVOKER, so the policies above decide whose rows come back.
CREATE FUNCTION public.weight_trends(p_user_ids uuid[], p_from date)
RETURNS TABLE (user_id uuid, points jsonb, latest jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT t.user_id, t.points, t.latest
  FROM (
    SELECT u.id AS user_id,
      (SELECT jsonb_agg(jsonb_build_object('date', w.log_date, 'kg', w.weight_kg) ORDER BY w.log_date)
         FROM public.weight_logs w
        WHERE w.user_id = u.id AND w.log_date >= p_from) AS points,
      (SELECT jsonb_build_object('date', w.log_date, 'kg', w.weight_kg)
         FROM public.weight_logs w
        WHERE w.user_id = u.id
        ORDER BY w.log_date DESC
        LIMIT 1) AS latest
    FROM unnest(p_user_ids) AS u(id)
  ) t
  WHERE t.latest IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.weight_trends(uuid[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.weight_trends(uuid[], date) TO authenticated;

-- ============================================
-- COOKBOOK PDFS
-- ============================================

-- Private bucket: PDFs only, 20 MB each. Path: <client user id>/<random>.pdf
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('cookbook-pdfs', 'cookbook-pdfs', false, 20971520, ARRAY['application/pdf'])
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Clients read own cookbook PDF files" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'cookbook-pdfs' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY "Staff read client cookbook PDF files" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'cookbook-pdfs' AND public.is_staff_for(((storage.foldername(name))[1])::uuid));
CREATE POLICY "Staff upload client cookbook PDF files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'cookbook-pdfs' AND public.is_staff_for(((storage.foldername(name))[1])::uuid));
CREATE POLICY "Staff remove client cookbook PDF files" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'cookbook-pdfs' AND public.is_staff_for(((storage.foldername(name))[1])::uuid));

-- One row per client: their current cookbook PDF.
CREATE TABLE public.cookbook_pdfs (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  path text NOT NULL,
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  page_count int NOT NULL CHECK (page_count BETWEEN 1 AND 1000),
  size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz,
  CHECK (path LIKE user_id::text || '/%')
);

-- Who uploaded and when come from the server, not the app. A new file means
-- a new cookbook: the client gets the "new cookbook" card again.
CREATE FUNCTION public.cookbook_pdfs__stamp()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.path IS DISTINCT FROM OLD.path THEN
    NEW.uploaded_by := auth.uid();
    NEW.uploaded_at := now();
    NEW.seen_at := NULL;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER cookbook_pdfs_stamp BEFORE INSERT OR UPDATE ON public.cookbook_pdfs
  FOR EACH ROW EXECUTE FUNCTION public.cookbook_pdfs__stamp();

ALTER TABLE public.cookbook_pdfs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Clients read own cookbook PDF" ON public.cookbook_pdfs
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' cookbook PDFs" ON public.cookbook_pdfs
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));
CREATE POLICY "Staff add cookbook PDFs" ON public.cookbook_pdfs
  FOR INSERT TO authenticated WITH CHECK (is_staff_for(user_id));
CREATE POLICY "Staff replace cookbook PDFs" ON public.cookbook_pdfs
  FOR UPDATE TO authenticated USING (is_staff_for(user_id)) WITH CHECK (is_staff_for(user_id));
CREATE POLICY "Staff remove cookbook PDFs" ON public.cookbook_pdfs
  FOR DELETE TO authenticated USING (is_staff_for(user_id));

REVOKE ALL ON public.cookbook_pdfs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cookbook_pdfs TO authenticated;

-- The client stamps the first time they open their cookbook (staff see
-- "Opened Thu 10 Dec"). Only their own row, only once.
CREATE FUNCTION public.cookbook_pdf_mark_seen()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.cookbook_pdfs SET seen_at = now()
  WHERE user_id = auth.uid() AND seen_at IS NULL
$$;

REVOKE ALL ON FUNCTION public.cookbook_pdfs__stamp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cookbook_pdf_mark_seen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cookbook_pdf_mark_seen() TO authenticated;
