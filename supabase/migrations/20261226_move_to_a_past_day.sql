-- A workout can be moved to a day that has passed.
--
-- * Not started: any day, back a year and ahead as before.
-- * Finished, or with sets logged: to today or a past day, by the client only.
--   Its sets take the new date with it, so last time's numbers, personal bests
--   and Progress go by the day it was done.
-- Nothing already stored changes.

CREATE OR REPLACE FUNCTION public.training_move_session(p_session_id uuid, p_new_date date, p_today date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF NOT training__can_view(v_s.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF v_s.status = 'removed' THEN
    RAISE EXCEPTION 'This workout was removed. Restore it first.';
  END IF;
  IF p_new_date IS NULL OR p_new_date < p_today - 366 OR p_new_date > p_today + 62 THEN
    RAISE EXCEPTION 'Pick a day closer to today.';
  END IF;
  IF v_s.status = 'done' OR EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    IF v_s.user_id IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'This workout has logged sets, so it stays on its day.';
    END IF;
    IF p_new_date > p_today THEN
      RAISE EXCEPTION 'This workout has logged sets, so it can''t go to a later day.';
    END IF;
    UPDATE training_sets SET performed_date = p_new_date WHERE session_id = v_s.id;
  END IF;
  UPDATE training_sessions SET session_date = p_new_date, updated_at = now() WHERE id = v_s.id;
END $$;
