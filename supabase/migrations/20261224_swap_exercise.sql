-- Swap or delete any exercise in a day's workout, and keep that change in the
-- program if the client says so. Until now a client could remove only the
-- exercises they had added, and there was no swap.
--
-- Swapping and deleting change that one day only, and never an exercise with
-- ticked sets. A swapped exercise takes the old one's place: same spot, same
-- superset, same rest, same number of sets and rep targets; never the old
-- weight, and none of the old exercise's own words.
--
-- On Finish the app asks whether to keep what was changed.
-- training_keep_changes puts it into that workout in the program, and the days
-- still to come follow, as they do when the coach edits it. Otherwise nothing
-- more happens: only that day was different.

-- What was swapped or deleted from a day made from a program's (or a saved)
-- workout: [{ workout, from, name, exercise_id, to }], `to` null for a delete.
ALTER TABLE public.training_sessions ADD COLUMN client_changes jsonb;

-- Adds one swap or delete to a day's list. p_block is the exercise that was
-- changed, p_to the key of what took its place (null: deleted). An entry always
-- starts from the workout's own exercise and follows what happens to it.
CREATE FUNCTION public.training__note_change(p_changes jsonb, p_workout uuid, p_block jsonb, p_to text)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  v_list jsonb := coalesce(p_changes, '[]'::jsonb);
BEGIN
  IF p_workout IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_list) c WHERE c.value->>'to' = p_block->>'key') THEN
    SELECT jsonb_agg(
             CASE WHEN c.value->>'to' = p_block->>'key' THEN c.value || jsonb_build_object('to', p_to) ELSE c.value END
             ORDER BY c.ord)
    INTO v_list
    FROM jsonb_array_elements(v_list) WITH ORDINALITY AS c(value, ord);
  ELSIF p_block->'added_by_client' IS DISTINCT FROM 'true'::jsonb THEN
    v_list := v_list || jsonb_build_array(jsonb_build_object(
      'workout', p_workout, 'from', p_block->>'key', 'name', p_block->>'name',
      'exercise_id', p_block->>'exercise_id', 'to', p_to));
  END IF;
  RETURN nullif(v_list, '[]'::jsonb);
END $$;

-- The changes there is something to ask about: made to the workout the day is
-- now, to an exercise that workout still has, and the day still differs from it
-- (deleted and still gone, or another exercise in its place; a coach may have
-- rewritten either since). Null when there are none.
CREATE FUNCTION public.training__live_changes(s public.training_sessions)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_agg(c.value ORDER BY c.ord)
  FROM jsonb_array_elements(coalesce(s.client_changes, '[]'::jsonb)) WITH ORDINALITY AS c(value, ord)
  WHERE c.value->>'workout' = s.client_workout_id::text
    AND EXISTS (SELECT 1 FROM client_workouts cw, jsonb_array_elements(cw.blocks) p
                WHERE cw.id = s.client_workout_id AND p.value->>'key' = c.value->>'from')
    AND CASE WHEN c.value->>'to' IS NULL
          THEN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s.blocks) b WHERE b.value->>'key' = c.value->>'from')
          ELSE EXISTS (SELECT 1 FROM jsonb_array_elements(s.blocks) b
                       WHERE b.value->>'key' = c.value->>'to'
                         AND b.value->>'exercise_id' IS DISTINCT FROM c.value->>'exercise_id')
        END
$$;

-- As before, plus 'changes'.
CREATE OR REPLACE FUNCTION public.training__session_json(s public.training_sessions)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', s.id,
    'user_id', s.user_id,
    'client_program_id', s.client_program_id,
    'client_workout_id', s.client_workout_id,
    'workout_id', s.workout_id,
    'origin', s.origin,
    'name', s.name,
    'instructions', s.instructions,
    'blocks', s.blocks,
    'planned_date', s.planned_date,
    'session_date', s.session_date,
    'week_number', s.week_number,
    'phase_index', s.phase_index,
    'status', s.status,
    'removed_by_client', (s.status = 'removed' AND s.removed_by = s.user_id),
    'started_at', s.started_at,
    'completed_at', s.completed_at,
    'changes', training__live_changes(s),
    'sets', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'block_key', t.block_key, 'set_index', t.set_index, 'exercise_id', t.exercise_id,
               'reps', t.reps, 'weight_kg', t.weight_kg, 'seconds', t.seconds)
             ORDER BY t.block_key, t.set_index)
      FROM training_sets t WHERE t.session_id = s.id
    ), '[]'::jsonb),
    'history', coalesce((
      SELECT jsonb_object_agg(ex.exercise_id::text, jsonb_build_object(
        'last', (
          SELECT jsonb_build_object(
                   'date', lp.performed_date,
                   'session_id', lp.session_id,
                   'sets', (SELECT jsonb_agg(jsonb_build_object(
                                     'set_index', t2.set_index, 'reps', t2.reps,
                                     'weight_kg', t2.weight_kg, 'seconds', t2.seconds)
                                   ORDER BY t2.set_index, t2.logged_at)
                            FROM training_sets t2
                            WHERE t2.session_id = lp.session_id AND t2.exercise_id = ex.exercise_id))
          FROM (
            SELECT t1.session_id, t1.performed_date
            FROM training_sets t1
            JOIN training_sessions ps ON ps.id = t1.session_id AND ps.status <> 'removed'
            WHERE t1.user_id = s.user_id AND t1.exercise_id = ex.exercise_id AND t1.session_id <> s.id
              AND (t1.performed_date < s.session_date
                   OR (t1.performed_date = s.session_date AND t1.logged_at < coalesce(s.started_at, now())))
            ORDER BY t1.performed_date DESC, t1.logged_at DESC
            LIMIT 1
          ) lp
        ),
        'best', (
          SELECT jsonb_build_object('reps', b.reps, 'weight_kg', b.weight_kg, 'seconds', b.seconds, 'date', b.performed_date)
          FROM training_sets b
          JOIN training_sessions bs ON bs.id = b.session_id AND bs.status <> 'removed'
          WHERE b.user_id = s.user_id AND b.exercise_id = ex.exercise_id AND b.session_id <> s.id
            AND (b.performed_date < s.session_date
                 OR (b.performed_date = s.session_date AND b.logged_at < coalesce(s.started_at, now())))
          ORDER BY training__score(ex.kind, b.reps, b.weight_kg, b.seconds) DESC, b.performed_date DESC
          LIMIT 1
        )
      ))
      FROM (
        SELECT DISTINCT (blk.value->>'exercise_id')::uuid AS exercise_id, blk.value->>'kind' AS kind
        FROM jsonb_array_elements(s.blocks) blk
      ) ex
    ), '{}'::jsonb)
  )
$$;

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
      client_changes = training__note_change(v_s.client_changes, v_s.client_workout_id, v_old, v_new->>'key'),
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
  v_block jsonb;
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
  SELECT b.value INTO v_block
  FROM jsonb_array_elements(v_s.blocks) b
  WHERE b.value->>'key' = p_block_key
  LIMIT 1;
  IF v_block IS NULL THEN
    RAISE EXCEPTION 'That exercise is no longer in this workout. Refresh to see the latest.';
  END IF;
  IF EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id AND t.block_key = p_block_key) THEN
    RAISE EXCEPTION 'This exercise has ticked sets, so it stays.';
  END IF;
  UPDATE training_sessions
  SET blocks = (SELECT coalesce(jsonb_agg(b.value ORDER BY b.ord), '[]'::jsonb)
                FROM jsonb_array_elements(v_s.blocks) WITH ORDINALITY AS b(value, ord)
                WHERE b.value->>'key' IS DISTINCT FROM p_block_key),
      client_changes = training__note_change(v_s.client_changes, v_s.client_workout_id, v_block, NULL),
      updated_at = now()
  WHERE id = v_s.id
  RETURNING * INTO v_s;
  RETURN training__session_json(v_s);
END $$;

-- Keep what was swapped or deleted: it goes into the workout itself, and every
-- day still to come that matches the old version follows (never one with
-- ticked sets or changed by hand). Exercises added to the day are not part of
-- it.
CREATE FUNCTION public.training_keep_changes(p_session_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_cw client_workouts%ROWTYPE;
  v_changes jsonb;
  v_blocks jsonb;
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
  v_changes := training__live_changes(v_s);
  IF v_changes IS NULL THEN
    RETURN training__session_json(v_s);
  END IF;
  SELECT * INTO v_cw FROM client_workouts
  WHERE id = v_s.client_workout_id AND user_id = v_s.user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That workout is no longer there. Refresh and try again.';
  END IF;

  SELECT coalesce(jsonb_agg(coalesce(n.value - 'added_by_client', b.value) ORDER BY b.ord), '[]'::jsonb)
  INTO v_blocks
  FROM jsonb_array_elements(v_cw.blocks) WITH ORDINALITY AS b(value, ord)
  LEFT JOIN jsonb_array_elements(v_changes) AS c(value) ON c.value->>'from' = b.value->>'key'
  LEFT JOIN jsonb_array_elements(v_s.blocks) AS n(value) ON n.value->>'key' = c.value->>'to'
  WHERE c.value IS NULL OR n.value IS NOT NULL;

  IF v_blocks IS DISTINCT FROM v_cw.blocks THEN
    IF jsonb_array_length(v_blocks) = 0 THEN
      RAISE EXCEPTION 'A workout needs at least one exercise, so this one can''t be saved empty.';
    END IF;
    PERFORM training__check_blocks(v_blocks);
    UPDATE client_workouts SET blocks = v_blocks, updated_at = now() WHERE id = v_cw.id;
    PERFORM training__refresh_sessions(v_cw.id, v_cw.name, v_cw.instructions, v_cw.blocks, p_today);
    -- A coach with the program open is told to reload, not left to save over this
    UPDATE client_programs SET updated_at = now() WHERE id = v_cw.client_program_id;
  END IF;

  UPDATE training_sessions SET client_changes = NULL, updated_at = now()
  WHERE id = v_s.id
  RETURNING * INTO v_s;
  RETURN training__session_json(v_s);
END $$;

REVOKE ALL ON FUNCTION public.training__note_change(jsonb, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__live_changes(public.training_sessions) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training_swap_exercise(uuid, text, uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_keep_changes(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.training_swap_exercise(uuid, text, uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_keep_changes(uuid, date) TO authenticated;
