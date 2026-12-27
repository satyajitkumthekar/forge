-- A client changes the sets of an exercise on a day: adds one, deletes one,
-- marks one as a drop set (or not), and puts warm-up sets in front. Until now
-- a set could only be added on the screen and none could be deleted.
--
-- Only that day changes, never the program. Nothing already stored changes.
--
-- Warm-ups are a number on the exercise, `warm_ups` (1 or 2), not sets of it:
-- the app works out their weights (60% of the first set, or 30% and then 60%)
-- and nothing is logged for them. The coach's saves can carry it already,
-- because training__check_blocks lets fields it doesn't know through.

-- p_change is one of
--   add             one more set at the end, planned like the last one
--   delete          that set and what was logged for it; later ones move up
--   drop_on/off     that set is a drop set, or a normal one again
--   warm_up_add     one more warm-up set (two at most)
--   warm_up_delete  one warm-up set fewer
-- p_index is the set's place from 0. changeSets in utils/training-workout.ts
-- does the same on the screen: keep the two in step.
CREATE FUNCTION public.training_change_sets(p_session_id uuid, p_block_key text, p_change text, p_index int DEFAULT 0)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_block jsonb;
  v_sets jsonb;
  v_like jsonb;
  v_drops int[];
  v_planned int;
  v_count int;
  v_warm int;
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
  IF v_s.status = 'removed' THEN
    RAISE EXCEPTION 'This workout was removed. Restore it first.';
  END IF;
  SELECT b.value INTO v_block
  FROM jsonb_array_elements(v_s.blocks) b
  WHERE b.value->>'key' = p_block_key
  LIMIT 1;
  IF v_block IS NULL THEN
    RAISE EXCEPTION 'Your coach just changed this workout. Close it and open it again.';
  END IF;
  IF p_change IS NULL OR p_change NOT IN ('add', 'delete', 'drop_on', 'drop_off', 'warm_up_add', 'warm_up_delete') THEN
    RAISE EXCEPTION 'That change isn''t one this workout can take.';
  END IF;
  IF p_change NOT IN ('add', 'delete') AND v_block->>'kind' IS DISTINCT FROM 'weight_reps' THEN
    RAISE EXCEPTION 'Only exercises with a weight have warm-ups and drop sets.';
  END IF;

  IF p_change IN ('warm_up_add', 'warm_up_delete') THEN
    v_warm := CASE WHEN jsonb_typeof(v_block->'warm_ups') = 'number' THEN (v_block->>'warm_ups')::numeric::int ELSE 0 END;
    v_warm := CASE p_change WHEN 'warm_up_add' THEN least(2, greatest(0, v_warm) + 1) ELSE greatest(0, least(2, v_warm) - 1) END;
    v_block := (v_block - 'warm_ups') || CASE WHEN v_warm > 0 THEN jsonb_build_object('warm_ups', v_warm) ELSE '{}'::jsonb END;
  ELSE
    v_sets := CASE WHEN jsonb_typeof(v_block->'sets') = 'array' THEN v_block->'sets' ELSE '[]'::jsonb END;
    v_planned := jsonb_array_length(v_sets);
    v_like := coalesce(v_sets->-1, '{}'::jsonb) || '{"added": true}'::jsonb;
    -- The drop sets as numbers from 1; an older workout marks only its last set
    IF jsonb_typeof(v_block->'drop_sets') = 'array' THEN
      SELECT array_agg(DISTINCT n ORDER BY n) INTO v_drops
      FROM (SELECT (d.value #>> '{}')::numeric::int AS n
            FROM jsonb_array_elements(v_block->'drop_sets') d
            WHERE jsonb_typeof(d.value) = 'number') x
      WHERE n BETWEEN 1 AND v_planned;
    ELSIF v_block->'drop_set' = 'true'::jsonb AND v_planned > 0 THEN
      v_drops := ARRAY[v_planned];
    END IF;
    v_drops := coalesce(v_drops, '{}');
    -- Sets once added on the screen alone may have been logged past the plan: they count too
    SELECT greatest(v_planned, coalesce(max(t.set_index) + 1, 0)) INTO v_count
    FROM training_sets t WHERE t.session_id = v_s.id AND t.block_key = p_block_key;
    FOR i IN v_planned + 1 .. v_count LOOP
      v_sets := v_sets || jsonb_build_array(v_like);
    END LOOP;

    IF p_change = 'add' THEN
      IF v_count >= 20 THEN
        RAISE EXCEPTION 'An exercise can have up to 20 sets.';
      END IF;
      v_sets := v_sets || jsonb_build_array(v_like);
    ELSE
      IF p_index IS NULL OR p_index < 0 OR p_index >= v_count THEN
        RAISE EXCEPTION 'That set is no longer there. Close the workout and open it again.';
      END IF;
      v_drops := array_remove(v_drops, p_index + 1);
      IF p_change = 'drop_on' THEN
        v_drops := v_drops || (p_index + 1);
      ELSIF p_change = 'delete' THEN
        IF v_count = 1 THEN
          RAISE EXCEPTION 'An exercise needs at least one set.';
        END IF;
        v_sets := v_sets - p_index;
        SELECT coalesce(array_agg(CASE WHEN n > p_index + 1 THEN n - 1 ELSE n END), '{}') INTO v_drops FROM unnest(v_drops) n;
        DELETE FROM training_sets t
        WHERE t.session_id = v_s.id AND t.block_key = p_block_key AND t.set_index = p_index;
        -- One at a time from the lowest, so no two ever share a number
        FOR i IN p_index + 1 .. v_count - 1 LOOP
          UPDATE training_sets t SET set_index = i - 1
          WHERE t.session_id = v_s.id AND t.block_key = p_block_key AND t.set_index = i;
        END LOOP;
      END IF;
    END IF;
    v_block := (v_block - 'drop_set' - 'drop_sets') || jsonb_build_object('sets', v_sets);
    IF cardinality(v_drops) > 0 THEN
      SELECT v_block || jsonb_build_object('drop_sets', jsonb_agg(n ORDER BY n)) INTO v_block FROM unnest(v_drops) n;
    END IF;
  END IF;

  UPDATE training_sessions
  SET blocks = (SELECT jsonb_agg(CASE WHEN b.value->>'key' = p_block_key THEN v_block ELSE b.value END ORDER BY b.ord)
                FROM jsonb_array_elements(v_s.blocks) WITH ORDINALITY AS b(value, ord)),
      updated_at = now()
  WHERE id = v_s.id;

  -- Its last logged set gone: the workout is back to not started, as in training_clear_set
  IF p_change = 'delete' AND v_s.started_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    UPDATE training_sessions
    SET status = CASE WHEN status = 'done' THEN 'planned' ELSE status END,
        started_at = NULL, completed_at = NULL
    WHERE id = v_s.id;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.training_change_sets(uuid, text, text, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.training_change_sets(uuid, text, text, int) TO authenticated;

-- As before (20261224_swap_exercise.sql), and the warm-ups stay when one
-- weighted exercise is swapped for another.
CREATE OR REPLACE FUNCTION public.training_swap_exercise(p_session_id uuid, p_block_key text, p_exercise_id uuid, p_today date)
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
    v_keep := v_keep || ARRAY['auto_target', 'warm_ups'];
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

NOTIFY pgrst, 'reload schema';
