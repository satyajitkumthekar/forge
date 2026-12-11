-- Each workout a coach adds by hand stands alone.
--
-- Before: adding the same workout twice shared one copy, so the Plan showed
-- one "Repeating" line for both and Stop or Edit acted on both. Now a second
-- add gets its own copy while the first still has days on the calendar.
-- Only this one function changes. No table, row or permission changes.

CREATE OR REPLACE FUNCTION public.training_add_workout_to_day(
  p_user_id uuid, p_date date, p_source jsonb, p_today date, p_repeat jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_self boolean;
  v_staff boolean;
  v_origin text;
  v_cw client_workouts%ROWTYPE;
  v_w workouts%ROWTYPE;
  v_cp client_programs%ROWTYPE;
  v_draft jsonb;
  v_name text;
  v_instructions text;
  v_blocks jsonb;
  v_cw_id uuid;
  v_workout_id uuid;
  v_s training_sessions%ROWTYPE;
  v_first training_sessions%ROWTYPE;
  v_repeat boolean := p_repeat IS NOT NULL AND jsonb_typeof(p_repeat) <> 'null';
  v_days smallint[];
  v_weeks int;
  v_last date;
  v_day date;
  v_n int := 0;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  v_self := p_user_id = auth.uid();
  v_staff := is_staff_for(p_user_id);
  IF NOT v_self AND NOT v_staff THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  IF p_source IS NULL OR jsonb_typeof(p_source) <> 'object' THEN
    RAISE EXCEPTION 'Pick a workout to add.';
  END IF;

  IF p_source ? 'workout_id' OR p_source ? 'draft' THEN
    IF NOT v_staff THEN
      RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
    END IF;
    v_origin := 'coach';
  ELSIF p_source ? 'client_workout_id' OR p_source ? 'blank' THEN
    v_origin := CASE WHEN v_staff AND (NOT v_self OR coalesce(p_source->>'as', '') = 'coach') THEN 'coach' ELSE 'client' END;
  ELSE
    RAISE EXCEPTION 'Pick a workout to add.';
  END IF;

  IF v_origin = 'client' THEN
    IF p_date IS NULL OR p_date < p_today - 6 OR p_date > p_today + 62 THEN
      RAISE EXCEPTION 'Pick a day from 6 days ago to 2 months ahead.';
    END IF;
  ELSIF p_date IS NULL OR p_date < p_today OR p_date > p_today + 62 THEN
    RAISE EXCEPTION 'Pick a day from today to 2 months ahead.';
  END IF;

  IF v_repeat THEN
    IF v_origin <> 'coach' THEN
      RAISE EXCEPTION 'Only your coach can set up a repeat.';
    END IF;
    SELECT r.days, r.weeks INTO v_days, v_weeks FROM training__read_repeat(p_repeat, 26) r;
    v_last := p_date + v_weeks * 7 - 1;
  ELSE
    v_last := p_date;
  END IF;

  PERFORM training__lock(p_user_id);

  IF p_source ? 'client_workout_id' THEN
    IF jsonb_typeof(p_source->'client_workout_id') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Pick a workout to add.';
    END IF;
    IF (p_source->>'client_workout_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Pick a workout to add.';
    END IF;
    SELECT * INTO v_cw FROM client_workouts WHERE id = (p_source->>'client_workout_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That workout is no longer there. Refresh and try again.';
    END IF;
    IF v_cw.user_id <> p_user_id THEN
      RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
    END IF;
    v_name := v_cw.name;
    v_instructions := v_cw.instructions;
    v_blocks := v_cw.blocks;
    v_cw_id := v_cw.id;
    v_workout_id := v_cw.source_workout_id;
  ELSIF p_source ? 'workout_id' THEN
    IF jsonb_typeof(p_source->'workout_id') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Pick a workout to add.';
    END IF;
    IF (p_source->>'workout_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Pick a workout to add.';
    END IF;
    SELECT * INTO v_w FROM workouts WHERE id = (p_source->>'workout_id')::uuid AND archived_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That workout is no longer in the library.';
    END IF;
    v_name := v_w.name;
    v_instructions := v_w.instructions;
    v_blocks := v_w.blocks;
    v_workout_id := v_w.id;
  ELSIF p_source ? 'draft' THEN
    v_draft := p_source->'draft';
    IF jsonb_typeof(v_draft) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Pick a workout to add.';
    END IF;
    IF jsonb_typeof(v_draft->'name') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Give the workout a name of up to 80 characters.';
    END IF;
    v_name := btrim(regexp_replace(v_draft->>'name', '\s+', ' ', 'g'));
    IF length(v_name) NOT BETWEEN 1 AND 80 THEN
      RAISE EXCEPTION 'Give the workout a name of up to 80 characters.';
    END IF;
    IF v_draft ? 'instructions' AND jsonb_typeof(v_draft->'instructions') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'Pick a workout to add.';
    END IF;
    v_instructions := nullif(btrim(coalesce(v_draft->>'instructions', '')), '');
    IF length(coalesce(v_instructions, '')) > 2000 THEN
      RAISE EXCEPTION 'Instructions can be up to 2,000 characters.';
    END IF;
    PERFORM training__check_blocks(v_draft->'blocks');
    SELECT jsonb_agg(b.value - 'added_by_client' ORDER BY b.ord) INTO v_blocks
    FROM jsonb_array_elements(v_draft->'blocks') WITH ORDINALITY AS b(value, ord);
  ELSE
    v_name := 'Workout';
    v_blocks := '[]'::jsonb;
  END IF;

  -- A workout the coach adds becomes the client's own (no program). Each add
  -- stands alone: a copy that still has a coach-added day from today on is
  -- left to that earlier add, so stopping or editing one never touches the
  -- other. A matching copy with nothing left on the calendar is reused.
  IF v_origin = 'coach' AND jsonb_array_length(v_blocks) > 0
     AND (v_cw_id IS NULL OR v_cw.client_program_id IS NOT NULL
          OR EXISTS (SELECT 1 FROM training_sessions ts
                     WHERE ts.client_workout_id = v_cw_id AND ts.client_program_id IS NULL
                       AND ts.origin = 'coach' AND ts.session_date >= p_today)) THEN
    SELECT cw.id INTO v_cw_id FROM client_workouts cw
    WHERE cw.user_id = p_user_id AND cw.client_program_id IS NULL
      AND cw.name = v_name AND cw.instructions IS NOT DISTINCT FROM v_instructions
      AND cw.blocks = training__coach_blocks(v_blocks)
      AND NOT EXISTS (SELECT 1 FROM training_sessions ts
                      WHERE ts.client_workout_id = cw.id AND ts.client_program_id IS NULL
                        AND ts.origin = 'coach' AND ts.session_date >= p_today)
    ORDER BY cw.created_at
    LIMIT 1;
    IF NOT FOUND THEN
      IF (SELECT count(*) FROM client_workouts cw
          WHERE cw.user_id = p_user_id AND cw.client_program_id IS NULL) >= 100 THEN
        RAISE EXCEPTION 'This client already has 100 workouts of their own outside programs.';
      END IF;
      INSERT INTO client_workouts (user_id, client_program_id, name, instructions, blocks, source_workout_id, created_by)
      VALUES (p_user_id, NULL, v_name, v_instructions, training__coach_blocks(v_blocks), v_workout_id, auth.uid())
      RETURNING id INTO v_cw_id;
    END IF;
  END IF;

  FOR v_day IN
    SELECT d::date FROM generate_series(p_date::timestamp, v_last::timestamp, interval '1 day') d
    WHERE NOT v_repeat OR extract(isodow FROM d)::smallint = ANY (v_days)
  LOOP
    -- The client's own additions sit in the program running that day; the coach's stand alone
    v_cp := NULL;
    IF v_origin = 'client' THEN
      SELECT * INTO v_cp FROM client_programs
      WHERE user_id = p_user_id AND end_date >= start_date AND start_date <= v_day AND end_date >= v_day
      ORDER BY start_date DESC, created_at DESC
      LIMIT 1;
    END IF;
    INSERT INTO training_sessions (user_id, client_program_id, client_workout_id, workout_id, origin, name,
                                   instructions, blocks, planned_date, session_date, week_number)
    VALUES (p_user_id, v_cp.id, v_cw_id, v_workout_id, v_origin, v_name, v_instructions, v_blocks,
            v_day, v_day, CASE WHEN v_cp.id IS NOT NULL THEN (v_day - v_cp.start_date) / 7 + 1 END)
    RETURNING * INTO v_s;
    v_n := v_n + 1;
    IF v_n = 1 THEN
      v_first := v_s;
    END IF;
  END LOOP;
  RETURN training__session_json(v_first) || jsonb_build_object('repeat_count', v_n);
END $$;
