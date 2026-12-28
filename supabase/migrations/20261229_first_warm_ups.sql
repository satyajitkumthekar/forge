-- Two warm-ups (W1 and W2) on every workout in use today, asked for by the
-- owner on 28 Dec 2026. A one-off: it adds `warm_ups: 2` to some exercises and
-- changes nothing else about them.
--
-- Which exercises: where a workout starts with a superset, its first two
-- exercises; otherwise the first weighted exercise of each muscle group.
-- "Starts" goes by the first weighted exercise, so a walk or a stretch before
-- it doesn't count. An exercise with no weight has no warm-up, nor has one the
-- client added.
--
-- Which workouts: the library's, those of programs still running (or yet to
-- start) and the clients' own; and of their days, the ones not started. Days
-- that are done, and programs that are over, stay as they are.
--
-- A day and the program workout it came from get exactly the same change, so
-- a later edit by the coach still reaches the day (training__refresh_sessions
-- compares the two). The end of this checks that, and undoes it all if not.
CREATE FUNCTION pg_temp.first_warm_ups(p_blocks jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  WITH b AS (
    SELECT x.ord, x.value AS v, x.value->>'superset' AS ss,
           lag(x.value->>'superset') OVER (ORDER BY x.ord) AS prev,
           lead(x.value->>'superset') OVER (ORDER BY x.ord) AS next,
           coalesce(e.body_part, '') AS part,
           coalesce(x.value->>'kind' = 'weight_reps' AND x.value->'added_by_client' IS DISTINCT FROM 'true'::jsonb, false) AS weighted
    FROM jsonb_array_elements(p_blocks) WITH ORDINALITY AS x(value, ord)
    LEFT JOIN public.exercises e ON e.id::text = x.value->>'exercise_id'
  ), s AS (
    -- One left on its own isn't a superset
    SELECT b.*, coalesce(ss = prev OR ss = next, false) AS in_superset,
           row_number() OVER (PARTITION BY ss ORDER BY ord) AS place,
           min(ord) FILTER (WHERE weighted) OVER (PARTITION BY part) AS first_of_part
    FROM b
  ), f AS (
    SELECT ss, in_superset FROM s WHERE weighted ORDER BY ord LIMIT 1
  )
  SELECT coalesce(jsonb_agg(
           CASE WHEN s.weighted AND NOT s.v ? 'warm_ups'
                     AND (CASE WHEN f.in_superset THEN s.in_superset AND s.ss = f.ss AND s.place <= 2 ELSE s.ord = s.first_of_part END)
                THEN s.v || '{"warm_ups": 2}'::jsonb ELSE s.v END
           ORDER BY s.ord), p_blocks)
  FROM s LEFT JOIN f ON true
$$;

DO $$
DECLARE
  v_same_before int;
  v_same_after int;
  v_library int;
  v_client int;
  v_days int;
BEGIN
  -- Nothing may be saved in between
  LOCK TABLE workouts, client_workouts, training_sessions IN SHARE ROW EXCLUSIVE MODE;

  SELECT count(*) INTO v_same_before
  FROM training_sessions t JOIN client_workouts w ON w.id = t.client_workout_id
  WHERE t.status IN ('planned', 'removed') AND t.session_date >= current_date - 1 AND t.started_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM training_sets l WHERE l.session_id = t.id)
    AND training__coach_blocks(t.blocks) = w.blocks;

  UPDATE workouts w SET blocks = pg_temp.first_warm_ups(w.blocks)
  WHERE w.archived_at IS NULL AND pg_temp.first_warm_ups(w.blocks) <> w.blocks;
  GET DIAGNOSTICS v_library = ROW_COUNT;

  UPDATE client_workouts w SET blocks = pg_temp.first_warm_ups(w.blocks), updated_at = now()
  WHERE (w.client_program_id IS NULL
         OR EXISTS (SELECT 1 FROM client_programs p WHERE p.id = w.client_program_id AND p.end_date >= current_date - 1))
    AND pg_temp.first_warm_ups(w.blocks) <> w.blocks;
  GET DIAGNOSTICS v_client = ROW_COUNT;

  UPDATE training_sessions t SET blocks = pg_temp.first_warm_ups(t.blocks), updated_at = now()
  WHERE t.status IN ('planned', 'removed') AND t.started_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM training_sets l WHERE l.session_id = t.id)
    AND (t.client_program_id IS NULL
         OR EXISTS (SELECT 1 FROM client_programs p WHERE p.id = t.client_program_id AND p.end_date >= current_date - 1))
    AND pg_temp.first_warm_ups(t.blocks) <> t.blocks;
  GET DIAGNOSTICS v_days = ROW_COUNT;

  SELECT count(*) INTO v_same_after
  FROM training_sessions t JOIN client_workouts w ON w.id = t.client_workout_id
  WHERE t.status IN ('planned', 'removed') AND t.session_date >= current_date - 1 AND t.started_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM training_sets l WHERE l.session_id = t.id)
    AND training__coach_blocks(t.blocks) = w.blocks;
  IF v_same_after < v_same_before THEN
    RAISE EXCEPTION 'Days no longer match their program: % before, % after', v_same_before, v_same_after;
  END IF;
  RAISE NOTICE 'Warm-ups added: % library workouts, % client workouts, % days', v_library, v_client, v_days;
END $$;

DROP FUNCTION pg_temp.first_warm_ups(jsonb);
