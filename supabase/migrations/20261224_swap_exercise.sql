-- Swap or delete any exercise in a day's workout. Until now a client could
-- remove only the exercises they had added, and there was no swap.
--
-- Both change that one day's workout only, never the program, and neither
-- touches an exercise with ticked sets. A swapped exercise takes the old one's
-- place: same spot, same superset, same rest, same number of sets and rep
-- targets; never the old weight, and none of the old exercise's own words.
-- Because the day no longer matches the coach's copy, a later edit of the
-- program's workout leaves that day as the client made it.

CREATE FUNCTION public.training_swap_exercise(p_session_id uuid, p_block_key text, p_exercise_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_e exercises%ROWTYPE;
  v_old jsonb;
  v_new jsonb;
  v_keep text[];
  v_reps boolean;
  v_time boolean;
  v_walk boolean;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF auth.uid() IS NULL OR v_s.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF v_s.status = 'removed' THEN
    RAISE EXCEPTION 'This workout was removed. Restore it first.';
  END IF;
  SELECT b.value INTO v_old
  FROM jsonb_array_elements(v_s.blocks) b
  WHERE b.value->>'key' = p_block_key
  LIMIT 1;
  IF v_old IS NULL THEN
    RAISE EXCEPTION 'That exercise is no longer in this workout. Refresh to see the latest.';
  END IF;
  IF EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id AND t.block_key = p_block_key) THEN
    RAISE EXCEPTION 'This exercise has ticked sets, so it stays.';
  END IF;
  SELECT * INTO v_e FROM exercises WHERE id = p_exercise_id AND archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That exercise is no longer in the library.';
  END IF;

  -- A walk is a line of words with nothing to carry over
  v_walk := v_old ? 'text' AND coalesce(v_old->>'text', '') <> '';
  v_reps := v_old->>'kind' IN ('weight_reps', 'reps') AND v_e.kind IN ('weight_reps', 'reps');
  v_time := v_old->>'kind' = 'time' AND v_e.kind = 'time' AND NOT v_walk;
  v_keep := ARRAY['superset', 'rest_seconds', 'added_by_client'];
  IF v_reps THEN
    v_keep := v_keep || ARRAY['drop_sets', 'drop_set'];
  END IF;
  IF v_old->>'kind' = 'weight_reps' AND v_e.kind = 'weight_reps' THEN
    v_keep := v_keep || ARRAY['auto_target'];
  END IF;

  v_new := jsonb_build_object(
    'key', gen_random_uuid()::text, 'exercise_id', v_e.id, 'name', v_e.name, 'kind', v_e.kind,
    'notes', NULL, 'tempo', NULL,
    'sets', CASE
      WHEN v_walk OR jsonb_typeof(v_old->'sets') IS DISTINCT FROM 'array' THEN '[{}, {}, {}]'::jsonb
      WHEN jsonb_array_length(v_old->'sets') = 0 THEN '[{}, {}, {}]'::jsonb
      ELSE (
        SELECT jsonb_agg(
                 CASE
                   WHEN v_reps THEN jsonb_strip_nulls(jsonb_build_object('reps_min', s.value->'reps_min', 'reps_max', s.value->'reps_max'))
                   WHEN v_time THEN jsonb_strip_nulls(jsonb_build_object('seconds', s.value->'seconds'))
                   ELSE '{}'::jsonb
                 END ORDER BY s.ord)
        FROM jsonb_array_elements(v_old->'sets') WITH ORDINALITY AS s(value, ord))
      END);
  SELECT v_new || coalesce(jsonb_object_agg(k, v_old->k), '{}'::jsonb) INTO v_new
  FROM unnest(v_keep) k
  WHERE v_old ? k;

  UPDATE training_sessions
  SET blocks = (SELECT jsonb_agg(CASE WHEN b.value->>'key' = p_block_key THEN v_new ELSE b.value END ORDER BY b.ord)
                FROM jsonb_array_elements(v_s.blocks) WITH ORDINALITY AS b(value, ord)),
      updated_at = now()
  WHERE id = v_s.id
  RETURNING * INTO v_s;
  RETURN training__session_json(v_s);
END $$;

-- Remove any exercise with no ticked sets from a day's workout, the coach's
-- included (it used to be only the ones the client added).
CREATE OR REPLACE FUNCTION public.training_remove_exercise(p_session_id uuid, p_block_key text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF auth.uid() IS NULL OR v_s.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_s.blocks) b WHERE b.value->>'key' = p_block_key) THEN
    RAISE EXCEPTION 'That exercise is no longer in this workout. Refresh to see the latest.';
  END IF;
  IF EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id AND t.block_key = p_block_key) THEN
    RAISE EXCEPTION 'This exercise has ticked sets, so it stays.';
  END IF;
  UPDATE training_sessions
  SET blocks = (SELECT coalesce(jsonb_agg(b.value ORDER BY b.ord), '[]'::jsonb)
                FROM jsonb_array_elements(v_s.blocks) WITH ORDINALITY AS b(value, ord)
                WHERE b.value->>'key' IS DISTINCT FROM p_block_key),
      updated_at = now()
  WHERE id = v_s.id
  RETURNING * INTO v_s;
  RETURN training__session_json(v_s);
END $$;

REVOKE ALL ON FUNCTION public.training_swap_exercise(uuid, text, uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.training_swap_exercise(uuid, text, uuid, date) TO authenticated;
