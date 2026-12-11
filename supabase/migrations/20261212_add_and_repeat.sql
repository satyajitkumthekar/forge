-- ============================================
-- ADD, REPEAT, PROGRAM
-- ============================================
-- The owner's model (11 Dec 2026): workouts and habits are building blocks
-- owned by the library or by one client; adding one to a client's day can
-- carry a repeat (coach only); a program is a saved stack of repeats; and
-- everything is additive.
--
--   * habits            library habits (a name), like library workouts
--   * client_habits     a client's habits added by hand, one day or a repeat
--   * habit_logs        a tick belongs to a program habit or a hand-added one
--   * adding a workout  gains a repeat; the coach's additions become the
--                       client's own workouts and stand apart from programs
--   * a new program     no longer ends the programs it overlaps
--
-- Forward only: no existing row is changed.


-- Library habits: a habit is just its name. Same rules as library workouts.
CREATE TABLE public.habits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A client's habits added by hand, outside any program: one day (start =
-- end) or a repeat on weekdays until end_date. Written only through the
-- functions below.
CREATE TABLE public.client_habits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 60),
  days smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  start_date date NOT NULL,
  end_date date NOT NULL,
  origin text NOT NULL CHECK (origin IN ('coach', 'client')),
  source_habit_id uuid REFERENCES public.habits(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_habits_dates CHECK (end_date >= start_date),
  CONSTRAINT client_habits_id_user UNIQUE (id, user_id)
);

CREATE INDEX client_habits_user_idx ON public.client_habits (user_id, end_date);

-- A tick belongs to a program's habit (program + key) or to a hand-added
-- habit, never both.
ALTER TABLE public.habit_logs
  ALTER COLUMN client_program_id DROP NOT NULL,
  ALTER COLUMN habit_key DROP NOT NULL,
  ADD COLUMN client_habit_id uuid,
  ADD CONSTRAINT habit_logs_client_habit_fkey FOREIGN KEY (client_habit_id, user_id)
    REFERENCES public.client_habits (id, user_id) ON DELETE CASCADE,
  ADD CONSTRAINT habit_logs_one_owner CHECK (
    (client_habit_id IS NULL AND client_program_id IS NOT NULL AND habit_key IS NOT NULL)
    OR (client_habit_id IS NOT NULL AND client_program_id IS NULL AND habit_key IS NULL)),
  ADD CONSTRAINT habit_logs_one_habit_tick UNIQUE (client_habit_id, log_date);

-- A repeat as the app sends it: { days: [1..7], weeks }. Returns the weekdays
-- (sorted) and the weeks.
CREATE FUNCTION public.training__read_repeat(p_repeat jsonb, p_max_weeks int, OUT days smallint[], OUT weeks int)
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
BEGIN
  IF jsonb_typeof(p_repeat) IS DISTINCT FROM 'object' OR jsonb_typeof(p_repeat->'days') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_repeat->'weeks') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'The repeat is not in the right format.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_repeat->'days') d
             WHERE jsonb_typeof(d.value) <> 'number' OR (d.value #>> '{}') !~ '^[1-7]$') THEN
    RAISE EXCEPTION 'The repeat is not in the right format.';
  END IF;
  SELECT array_agg(DISTINCT (d.value #>> '{}')::smallint ORDER BY (d.value #>> '{}')::smallint) INTO days
  FROM jsonb_array_elements(p_repeat->'days') d;
  IF days IS NULL THEN
    RAISE EXCEPTION 'Pick at least one day to repeat on.';
  END IF;
  IF (p_repeat->>'weeks') !~ '^[0-9]{1,3}$' OR (p_repeat->>'weeks')::int NOT BETWEEN 1 AND p_max_weeks THEN
    RAISE EXCEPTION 'Repeat for 1 to % weeks.', p_max_weeks;
  END IF;
  weeks := (p_repeat->>'weeks')::int;
END $$;

-- Add a habit to a client's days, outside any program.
--   p_source  { name } or { habit_id } (a library habit, staff only); "as":
--             "coach" lets staff act as the coach on their own account.
--   Coach     from today to 2 months ahead, one day or a repeat
--             ({ days, weeks }, up to 52 weeks).
--   Client    for themself, one day, from 6 days ago to 6 days ahead. No repeat.
CREATE FUNCTION public.training_add_habit(p_user_id uuid, p_source jsonb, p_date date, p_repeat jsonb, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_self boolean;
  v_staff boolean;
  v_coach boolean;
  v_repeat boolean := p_repeat IS NOT NULL AND jsonb_typeof(p_repeat) <> 'null';
  v_name text;
  v_source uuid;
  v_days smallint[];
  v_weeks int;
  v_end date;
  v_row client_habits%ROWTYPE;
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
    RAISE EXCEPTION 'Pick a habit to add.';
  END IF;
  v_coach := v_staff AND (NOT v_self OR coalesce(p_source->>'as', '') = 'coach');

  IF p_source ? 'habit_id' THEN
    IF NOT v_coach THEN
      RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(p_source->'habit_id') IS DISTINCT FROM 'string' OR (p_source->>'habit_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Pick a habit to add.';
    END IF;
    SELECT h.id, h.name INTO v_source, v_name FROM habits h
    WHERE h.id = (p_source->>'habit_id')::uuid AND h.archived_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That habit is no longer in the library.';
    END IF;
  ELSE
    IF jsonb_typeof(p_source->'name') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Give the habit a name of up to 60 characters.';
    END IF;
    v_name := btrim(regexp_replace(p_source->>'name', '\s+', ' ', 'g'));
    IF length(v_name) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'Give the habit a name of up to 60 characters.';
    END IF;
  END IF;

  IF v_coach THEN
    IF p_date IS NULL OR p_date < p_today OR p_date > p_today + 62 THEN
      RAISE EXCEPTION 'Pick a day from today to 2 months ahead.';
    END IF;
  ELSE
    IF v_repeat THEN
      RAISE EXCEPTION 'Only your coach can set up a repeat.';
    END IF;
    IF p_date IS NULL OR p_date < p_today - 6 OR p_date > p_today + 6 THEN
      RAISE EXCEPTION 'Pick a day within a week of today.';
    END IF;
  END IF;

  IF v_repeat THEN
    SELECT r.days, r.weeks INTO v_days, v_weeks FROM training__read_repeat(p_repeat, 52) r;
    v_end := p_date + v_weeks * 7 - 1;
  ELSE
    v_days := ARRAY[extract(isodow FROM p_date)::smallint];
    v_end := p_date;
  END IF;

  PERFORM training__lock(p_user_id);
  IF (SELECT count(*) FROM client_habits ch WHERE ch.user_id = p_user_id AND ch.end_date >= p_today - 6) >= 60 THEN
    RAISE EXCEPTION 'That is a lot of habits. Stop or remove one first.';
  END IF;
  INSERT INTO client_habits (user_id, name, days, start_date, end_date, origin, source_habit_id, created_by)
  VALUES (p_user_id, v_name, v_days, p_date, v_end, CASE WHEN v_coach THEN 'coach' ELSE 'client' END, v_source, auth.uid())
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row);
END $$;

-- Stop a hand-added habit. The client removes one they added (its ticks go
-- with it). Staff: one with no ticks is deleted; otherwise it ends yesterday
-- (or on its last ticked day), so what was ticked stays.
CREATE FUNCTION public.training_stop_habit(p_habit_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_h client_habits%ROWTYPE;
  v_mine boolean;
  v_last date;
  v_end date;
BEGIN
  SELECT * INTO v_h FROM client_habits WHERE id = p_habit_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That habit is no longer there. Refresh to see the latest.';
  END IF;
  v_mine := v_h.user_id = auth.uid() AND v_h.origin = 'client';
  IF auth.uid() IS NULL OR NOT (v_mine OR is_staff_for(v_h.user_id)) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  PERFORM training__lock(v_h.user_id);
  SELECT max(hl.log_date) INTO v_last FROM habit_logs hl WHERE hl.client_habit_id = v_h.id;
  IF v_mine OR v_last IS NULL THEN
    DELETE FROM client_habits WHERE id = v_h.id;
    RETURN jsonb_build_object('deleted', true);
  END IF;
  v_end := least(v_h.end_date, greatest(v_last, p_today - 1));
  UPDATE client_habits SET end_date = v_end WHERE id = v_h.id;
  RETURN jsonb_build_object('deleted', false, 'end_date', v_end);
END $$;

-- The client ticks a hand-added habit: today and the 6 days before, on a day
-- it is due.
CREATE FUNCTION public.training_tick_client_habit(p_habit_id uuid, p_date date, p_done boolean, p_today date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_h client_habits%ROWTYPE;
BEGIN
  SELECT * INTO v_h FROM client_habits WHERE id = p_habit_id;
  IF NOT FOUND OR auth.uid() IS NULL OR v_h.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  IF p_done IS NULL THEN
    RAISE EXCEPTION 'Pick a habit to tick.';
  END IF;
  IF p_date IS NULL OR p_date > p_today OR p_date < p_today - 6 THEN
    RAISE EXCEPTION 'You can tick habits for today and the 6 days before.';
  END IF;
  PERFORM training__lock(v_h.user_id);
  SELECT * INTO v_h FROM client_habits WHERE id = p_habit_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This habit is no longer there. Refresh to see the latest.';
  END IF;
  IF p_date < v_h.start_date OR p_date > v_h.end_date
     OR NOT (extract(isodow FROM p_date)::smallint = ANY (v_h.days)) THEN
    RAISE EXCEPTION 'This habit isn''t due on that day.';
  END IF;
  IF p_done THEN
    INSERT INTO habit_logs (user_id, client_habit_id, log_date)
    VALUES (v_h.user_id, v_h.id, p_date)
    ON CONFLICT (client_habit_id, log_date) DO NOTHING;
  ELSE
    DELETE FROM habit_logs WHERE client_habit_id = v_h.id AND log_date = p_date;
  END IF;
END $$;

-- What repeats for a client outside their programs, from today on: workouts
-- a coach added with a repeat (worked out from the days still to come) and
-- hand-added habits that run for more than a day.
CREATE FUNCTION public.training_repeats(p_user_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT training__can_view(p_user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'workouts', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'client_workout_id', g.id, 'name', g.name, 'exercises', g.exercises,
               'days', g.days, 'until', g.until, 'count', g.n, 'next_session_id', g.next_id)
             ORDER BY g.first, lower(g.name))
      FROM (
        SELECT cw.id, cw.name, jsonb_array_length(cw.blocks) AS exercises,
               (SELECT jsonb_agg(DISTINCT extract(isodow FROM s2.session_date)::int)
                FROM training_sessions s2
                WHERE s2.client_workout_id = cw.id AND s2.client_program_id IS NULL AND s2.origin = 'coach'
                  AND s2.session_date >= p_today AND s2.status = 'planned') AS days,
               max(ts.session_date) AS until, min(ts.session_date) AS first, count(*)::int AS n,
               (array_agg(ts.id ORDER BY ts.session_date, ts.created_at))[1] AS next_id
        FROM client_workouts cw
        JOIN training_sessions ts ON ts.client_workout_id = cw.id
        WHERE cw.user_id = p_user_id AND cw.client_program_id IS NULL
          AND ts.client_program_id IS NULL AND ts.origin = 'coach'
          AND ts.session_date >= p_today AND ts.status = 'planned'
        GROUP BY cw.id, cw.name, cw.blocks
        HAVING count(*) >= 2
      ) g
    ), '[]'::jsonb),
    'habits', coalesce((
      SELECT jsonb_agg(to_jsonb(ch) ORDER BY ch.start_date, ch.created_at)
      FROM client_habits ch
      WHERE ch.user_id = p_user_id AND ch.end_date >= p_today AND ch.end_date > ch.start_date
    ), '[]'::jsonb));
END $$;

-- Stop a hand-added workout's repeat: its days from today on that have no
-- sets come off the calendar. Returns how many.
CREATE FUNCTION public.training_stop_workout_repeat(p_client_workout_id uuid, p_today date)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cw client_workouts%ROWTYPE;
  v_n int;
BEGIN
  SELECT * INTO v_cw FROM client_workouts WHERE id = p_client_workout_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That workout is no longer there. Refresh to see the latest.';
  END IF;
  IF auth.uid() IS NULL OR NOT is_staff_for(v_cw.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  IF v_cw.client_program_id IS NOT NULL THEN
    RAISE EXCEPTION 'This workout belongs to a program. Change the program instead.';
  END IF;
  PERFORM training__check_today(p_today);
  PERFORM training__lock(v_cw.user_id);
  DELETE FROM training_sessions ts
  WHERE ts.client_workout_id = v_cw.id AND ts.client_program_id IS NULL AND ts.origin = 'coach'
    AND ts.session_date >= p_today AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- A new program is additive: it no longer ends the programs it overlaps.
CREATE OR REPLACE FUNCTION public.training__create_program(
  p_user_id uuid, p_template_id uuid, p_name text, p_notes text, p_start date,
  p_content jsonb, p_workouts jsonb, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_content jsonb;
  v_room jsonb;
  v_id uuid;
  v_weeks int;
  v_end date;
  v_count int;
  v_first date;
  v_last date;
  v_updated timestamptz;
BEGIN
  IF length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the program a name of up to 80 characters.';
  END IF;
  IF length(coalesce(v_notes, '')) > 2000 THEN
    RAISE EXCEPTION 'Notes can be up to 2,000 characters.';
  END IF;
  IF p_content IS NULL OR jsonb_typeof(p_content) <> 'object' THEN
    RAISE EXCEPTION 'The program is not in the right format.';
  END IF;
  v_content := jsonb_build_object(
    'phases', p_content->'phases',
    'cardio', p_content->'cardio',
    'habits', training__merge_habits('[]'::jsonb, training__habits_from_editor(p_content->'habits'), p_start, p_today));

  -- Additive: nothing the client already has is ended or removed.
  v_room := jsonb_build_object('replaces', '[]'::jsonb, 'removes', 0, 'unlinks', 0);

  INSERT INTO client_programs (user_id, program_id, name, notes, content, start_date, end_date, assigned_by)
  VALUES (p_user_id, p_template_id, v_name, v_notes, v_content, p_start, p_start, auth.uid())
  RETURNING id INTO v_id;

  PERFORM training__save_workouts(v_id, p_workouts);
  PERFORM training__check_client_content(v_content, v_id);

  SELECT coalesce(sum((x.value->>'weeks')::int), 0)::int INTO v_weeks
  FROM jsonb_array_elements(v_content->'phases') x;
  v_end := p_start + v_weeks * 7 - 1;
  UPDATE client_programs SET end_date = v_end WHERE id = v_id RETURNING updated_at INTO v_updated;

  v_count := training__create_sessions(v_id);
  SELECT min(ts.session_date), max(ts.session_date) INTO v_first, v_last
  FROM training_sessions ts WHERE ts.client_program_id = v_id;

  RETURN jsonb_build_object(
    'client_program_id', v_id, 'sessions', v_count, 'first_date', v_first, 'last_date', v_last,
    'end_date', v_end, 'weeks', v_weeks, 'replaces', v_room->'replaces',
    'removed', (v_room->>'removes')::int, 'unlinked', (v_room->>'unlinks')::int, 'updated_at', v_updated);
END $$;

-- Programs may overlap, so changing one no longer stops at the next one.
CREATE OR REPLACE FUNCTION public.training__rebuild_schedule(
  p_program_id uuid, p_old_content jsonb, p_old_start date, p_old_end date, p_today date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_old_weeks int;
  v_new_weeks int;
  v_end date;
  v_other client_programs%ROWTYPE;
  ph record;
  v_new_phase jsonb;
  v_phase_start date;
  v_phase_end date;
  v_needed int;
BEGIN
  SELECT * INTO v_cp FROM client_programs WHERE id = p_program_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This program is no longer there. Reload to see the latest.';
  END IF;

  SELECT coalesce(sum((x.value->>'weeks')::int), 0)::int INTO v_old_weeks
  FROM jsonb_array_elements(p_old_content->'phases') x;
  SELECT coalesce(sum((x.value->>'weeks')::int), 0)::int INTO v_new_weeks
  FROM jsonb_array_elements(v_cp.content->'phases') x;

  IF p_old_start <= p_today THEN
    FOR ph IN
      SELECT (x.ord - 1)::int AS idx, x.value AS phase,
             (coalesce(sum((x.value->>'weeks')::int) OVER (ORDER BY x.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0))::int AS weeks_before
      FROM jsonb_array_elements(p_old_content->'phases') WITH ORDINALITY AS x(value, ord)
      ORDER BY x.ord
    LOOP
      v_phase_start := p_old_start + ph.weeks_before * 7;
      EXIT WHEN v_phase_start > p_today;
      v_phase_end := v_phase_start + (ph.phase->>'weeks')::int * 7 - 1;
      v_new_phase := v_cp.content->'phases'->ph.idx;
      IF v_phase_end < p_today THEN
        IF v_new_phase IS NULL
           OR (v_new_phase->'weeks') IS DISTINCT FROM (ph.phase->'weeks')
           OR (v_new_phase->'days') IS DISTINCT FROM (ph.phase->'days')
           OR coalesce(v_new_phase->>'name', '') IS DISTINCT FROM coalesce(ph.phase->>'name', '') THEN
          RAISE EXCEPTION 'Finished phases stay as they were. Undo the changes to them and try again.';
        END IF;
      ELSE
        v_needed := (p_today - v_phase_start) / 7 + 1;
        IF v_new_phase IS NULL THEN
          RAISE EXCEPTION 'The current phase can''t be removed.';
        END IF;
        IF (v_new_phase->>'weeks')::int < v_needed THEN
          RAISE EXCEPTION 'The current phase is already in week %, so it needs at least % weeks.', v_needed, v_needed;
        END IF;
      END IF;
    END LOOP;
  END IF;

  IF p_old_end <> p_old_start + v_old_weeks * 7 - 1 THEN
    v_end := least(p_old_end, v_cp.start_date + v_new_weeks * 7 - 1);
  ELSE
    v_end := v_cp.start_date + v_new_weeks * 7 - 1;
  END IF;
  IF v_end < p_today THEN
    RAISE EXCEPTION 'The program can''t end before today.';
  END IF;
  UPDATE client_programs SET end_date = v_end WHERE id = v_cp.id;

  -- Days no longer in the schedule.
  DELETE FROM training_sessions ts
  WHERE ts.client_program_id = v_cp.id AND ts.origin = 'schedule' AND ts.planned_date >= p_today
    AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id)
    AND NOT EXISTS (SELECT 1 FROM training__schedule(v_cp.content, v_cp.start_date) sc
                    WHERE sc.session_date = ts.planned_date AND sc.session_date <= v_end);

  -- A different workout on a day not started: replaced in place.
  UPDATE training_sessions ts
  SET client_workout_id = cw.id, workout_id = cw.source_workout_id, name = cw.name,
      instructions = cw.instructions, blocks = cw.blocks || training__client_blocks(ts.blocks),
      week_number = sc.week_number, phase_index = sc.phase_index, updated_at = now()
  FROM training__schedule(v_cp.content, v_cp.start_date) sc
  JOIN client_workouts cw ON cw.id = sc.workout_id
  WHERE ts.client_program_id = v_cp.id AND ts.origin = 'schedule' AND ts.planned_date >= p_today
    AND sc.session_date = ts.planned_date AND sc.session_date <= v_end
    AND ts.client_workout_id IS DISTINCT FROM sc.workout_id
    AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);

  -- Week and phase numbers follow the new layout.
  UPDATE training_sessions ts
  SET week_number = sc.week_number, phase_index = sc.phase_index
  FROM training__schedule(v_cp.content, v_cp.start_date) sc
  WHERE ts.client_program_id = v_cp.id AND ts.origin = 'schedule' AND ts.planned_date >= p_today
    AND sc.session_date = ts.planned_date
    AND (ts.week_number IS DISTINCT FROM sc.week_number OR ts.phase_index IS DISTINCT FROM sc.phase_index);

  -- New days.
  INSERT INTO training_sessions (user_id, client_program_id, client_workout_id, workout_id, origin, name,
                                 instructions, blocks, planned_date, session_date, week_number, phase_index)
  SELECT v_cp.user_id, v_cp.id, cw.id, cw.source_workout_id, 'schedule', cw.name, cw.instructions, cw.blocks,
         sc.session_date, sc.session_date, sc.week_number, sc.phase_index
  FROM training__schedule(v_cp.content, v_cp.start_date) sc
  JOIN client_workouts cw ON cw.id = sc.workout_id
  WHERE sc.session_date >= p_today AND sc.session_date <= v_end
    AND NOT EXISTS (SELECT 1 FROM training_sessions x
                    WHERE x.client_program_id = v_cp.id AND x.origin = 'schedule'
                      AND x.planned_date = sc.session_date)
    AND NOT EXISTS (SELECT 1 FROM training_sessions x
                    WHERE x.user_id = v_cp.user_id AND x.session_date = sc.session_date
                      AND (x.status = 'done' OR EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = x.id)))
    AND NOT EXISTS (SELECT 1 FROM training__schedule(p_old_content, p_old_start) os
                    WHERE os.session_date = sc.session_date AND os.workout_id = sc.workout_id
                      AND os.session_date >= p_today AND os.session_date <= p_old_end);

  -- Outside the program's dates.
  UPDATE training_sessions ts
  SET client_program_id = NULL, week_number = NULL, updated_at = now()
  WHERE ts.client_program_id = v_cp.id AND ts.origin = 'client'
    AND (ts.session_date > v_end OR ts.session_date < v_cp.start_date)
    AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
  DELETE FROM training_sessions ts
  WHERE ts.client_program_id = v_cp.id AND ts.origin = 'coach' AND ts.session_date >= p_today
    AND (ts.session_date > v_end OR ts.session_date < v_cp.start_date)
    AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);

  IF v_cp.start_date <> p_old_start THEN
    UPDATE training_sessions ts SET week_number = (ts.session_date - v_cp.start_date) / 7 + 1
    WHERE ts.client_program_id = v_cp.id AND ts.origin <> 'schedule';
  END IF;
END $$;

-- Adding a workout to a day gains a repeat for the coach.
DROP FUNCTION public.training_add_workout_to_day(uuid, date, jsonb, date);

-- Add a workout to a client's day (see 20261211 for the sources). New here:
--   "as": "coach" in p_source lets staff act as the coach on their own account.
--   p_repeat { days, weeks } (coach only, up to 26 weeks): one workout on each
--   of those weekdays from p_date on.
--   A workout the coach adds is the client's own: it is kept as a client
--   workout with no program, never tied to a program, so ending or changing a
--   program leaves it alone. Returns the first day's workout, plus repeat_count.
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

  -- A workout the coach adds becomes the client's own (no program): the
  -- same library workout added twice reuses the copy while it still matches.
  IF v_origin = 'coach' AND jsonb_array_length(v_blocks) > 0
     AND (v_cw_id IS NULL OR v_cw.client_program_id IS NOT NULL) THEN
    SELECT cw.id INTO v_cw_id FROM client_workouts cw
    WHERE cw.user_id = p_user_id AND cw.client_program_id IS NULL
      AND cw.name = v_name AND cw.instructions IS NOT DISTINCT FROM v_instructions
      AND cw.blocks = training__coach_blocks(v_blocks)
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

-- "This and the following days" also works for a workout the coach added by
-- hand with a repeat (a client workout with no program).
CREATE OR REPLACE FUNCTION public.training_update_session(
  p_session_id uuid, p_name text, p_instructions text, p_blocks jsonb, p_scope text, p_today date)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_cw client_workouts%ROWTYPE;
  v_name text;
  v_instructions text;
  v_blocks jsonb;
  v_n int := 0;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF auth.uid() IS NULL OR NOT is_staff_for(v_s.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the workout a name.';
  END IF;
  IF length(coalesce(p_instructions, '')) > 2000 THEN
    RAISE EXCEPTION 'Instructions can be up to 2,000 characters.';
  END IF;
  PERFORM training__check_blocks(p_blocks);

  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;

  v_name := btrim(p_name);
  v_instructions := nullif(btrim(coalesce(p_instructions, '')), '');
  SELECT jsonb_agg(CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(training__client_blocks(v_s.blocks)) c
                                     WHERE c.value->>'key' = b.value->>'key')
                        THEN (b.value - 'added_by_client') || '{"added_by_client": true}'::jsonb
                        ELSE b.value - 'added_by_client' END
                   ORDER BY b.ord)
  INTO v_blocks
  FROM jsonb_array_elements(p_blocks) WITH ORDINALITY AS b(value, ord);

  IF p_scope = 'one' THEN
    IF v_s.status <> 'planned' OR EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
      RAISE EXCEPTION 'This workout has logged sets, so it can no longer be changed.';
    END IF;
    UPDATE training_sessions
    SET name = v_name, instructions = v_instructions, blocks = v_blocks, updated_at = now()
    WHERE id = v_s.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  ELSIF p_scope = 'upcoming' THEN
    IF v_s.client_workout_id IS NOT NULL THEN
      SELECT * INTO v_cw FROM client_workouts WHERE id = v_s.client_workout_id FOR UPDATE;
    END IF;
    IF v_cw.id IS NULL
       OR NOT ((v_s.client_program_id IS NOT NULL AND v_cw.client_program_id IS NOT NULL)
               OR (v_cw.client_program_id IS NULL AND v_s.origin = 'coach')) THEN
      RAISE EXCEPTION 'This workout does not repeat, so there is nothing upcoming to change.';
    END IF;
    IF v_s.status = 'planned' AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
      UPDATE training_sessions
      SET name = v_name, instructions = v_instructions, blocks = v_blocks, updated_at = now()
      WHERE id = v_s.id;
      v_n := 1;
    END IF;
    UPDATE client_workouts
    SET name = v_name, instructions = v_instructions, blocks = training__coach_blocks(v_blocks), updated_at = now()
    WHERE id = v_cw.id;
    v_n := v_n + training__refresh_sessions(v_cw.id, v_cw.name, v_cw.instructions, v_cw.blocks, p_today);
  ELSE
    RAISE EXCEPTION 'Unknown scope.';
  END IF;
  RETURN v_n;
END $$;

-- A range also carries the hand-added habits and their ticks.
CREATE OR REPLACE FUNCTION public.training_get_range(p_user_id uuid, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT training__can_view(p_user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_to - p_from > 62 THEN
    RAISE EXCEPTION 'Pick a range of up to 62 days.';
  END IF;
  RETURN jsonb_build_object(
    'programs', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', cp.id, 'program_id', cp.program_id, 'name', cp.name, 'notes', cp.notes,
               'content', cp.content, 'start_date', cp.start_date, 'end_date', cp.end_date,
               'updated_at', cp.updated_at)
             ORDER BY cp.start_date, cp.created_at)
      FROM client_programs cp WHERE cp.user_id = p_user_id
    ), '[]'::jsonb),
    'sessions', coalesce((
      SELECT jsonb_agg(training__session_json(ts) ORDER BY ts.session_date, ts.created_at, ts.planned_date, ts.id)
      FROM training_sessions ts
      WHERE ts.user_id = p_user_id AND ts.session_date BETWEEN p_from AND p_to
    ), '[]'::jsonb),
    'cardio', coalesce((
      SELECT jsonb_agg(jsonb_build_object('log_date', cl.log_date, 'minutes', cl.minutes) ORDER BY cl.log_date)
      FROM cardio_logs cl
      WHERE cl.user_id = p_user_id AND cl.log_date BETWEEN p_from AND p_to
    ), '[]'::jsonb),
    'habits', jsonb_build_object(
      'items', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'client_program_id', cp.id, 'key', h.value->>'key', 'name', h.value->>'name',
                 'days', h.value->'days', 'from', h.value->>'from', 'until', h.value->>'until')
               ORDER BY cp.start_date, cp.created_at, h.ord)
        FROM client_programs cp
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(cp.content->'habits') = 'array'
                                                     THEN cp.content->'habits' ELSE '[]'::jsonb END)
             WITH ORDINALITY AS h(value, ord)
        WHERE cp.user_id = p_user_id AND cp.end_date >= cp.start_date
          AND cp.start_date <= p_to AND cp.end_date >= p_from
      ), '[]'::jsonb) || coalesce((
        -- Hand-added habits: "until" is the day after the last one, as for a program's
        SELECT jsonb_agg(jsonb_build_object(
                 'client_habit_id', ch.id, 'client_program_id', NULL, 'key', NULL, 'name', ch.name,
                 'days', to_jsonb(ch.days), 'from', ch.start_date, 'until', ch.end_date + 1, 'origin', ch.origin)
               ORDER BY ch.created_at, ch.id)
        FROM client_habits ch
        WHERE ch.user_id = p_user_id AND ch.start_date <= p_to AND ch.end_date >= p_from
      ), '[]'::jsonb),
      'ticks', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'client_program_id', hl.client_program_id, 'habit_key', hl.habit_key,
                 'client_habit_id', hl.client_habit_id, 'log_date', hl.log_date)
               ORDER BY hl.log_date, hl.created_at)
        FROM habit_logs hl
        WHERE hl.user_id = p_user_id AND hl.log_date BETWEEN p_from AND p_to
      ), '[]'::jsonb))
  );
END $$;

-- Progress counts hand-added habits that repeat, with the programs' habits.
CREATE OR REPLACE FUNCTION public.training_progress(p_user_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_has_cp boolean;
  v_ids jsonb := '[]'::jsonb;
  v_exercises jsonb;
  v_done_total int;
  v_first date;
  v_month int;
  v_plan_done int;
  v_plan_total int;
  v_weeks date[];
  v_week date;
  v_streak int := 0;
  v_habits jsonb;
BEGIN
  IF NOT training__can_view(p_user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  -- The program the "This program" filter uses: the one running today, else
  -- the next one to start, else the one that ended most recently. Programs
  -- cancelled before they began (end before start) never count.
  SELECT * INTO v_cp FROM client_programs cp
  WHERE cp.user_id = p_user_id AND cp.end_date >= cp.start_date
  ORDER BY CASE WHEN cp.start_date <= p_today AND cp.end_date >= p_today THEN 0
                WHEN cp.start_date > p_today THEN 1
                ELSE 2 END,
           CASE WHEN cp.start_date > p_today THEN cp.start_date END ASC NULLS LAST,
           cp.end_date DESC, cp.created_at DESC
  LIMIT 1;
  v_has_cp := FOUND;

  -- Its own workouts' exercises, plus any trained in its planned workouts (so
  -- an exercise swapped out midway keeps its history under "This program").
  IF v_has_cp THEN
    SELECT coalesce(jsonb_agg(DISTINCT x.id), '[]'::jsonb) INTO v_ids
    FROM (
      SELECT blk.value->>'exercise_id' AS id
      FROM client_workouts cw
      CROSS JOIN LATERAL jsonb_array_elements(cw.blocks) blk
      WHERE cw.client_program_id = v_cp.id
      UNION
      SELECT t.exercise_id::text
      FROM training_sets t
      JOIN training_sessions ts ON ts.id = t.session_id
      WHERE ts.client_program_id = v_cp.id AND ts.origin <> 'client' AND ts.status <> 'removed'
    ) x;
  END IF;

  WITH logged AS (
    SELECT t.exercise_id, t.session_id, ts.name AS workout_name, t.performed_date,
           t.set_index, t.reps, t.weight_kg, t.seconds, t.logged_at
    FROM training_sets t
    JOIN training_sessions ts ON ts.id = t.session_id AND ts.status <> 'removed'
    WHERE t.user_id = p_user_id
  ),
  per_session AS (
    SELECT l.exercise_id, l.session_id, l.workout_name, min(l.performed_date) AS d,
           jsonb_agg(jsonb_build_object('set_index', l.set_index, 'reps', l.reps,
                                        'weight_kg', l.weight_kg, 'seconds', l.seconds)
                     ORDER BY l.set_index, l.logged_at) AS sets
    FROM logged l
    GROUP BY l.exercise_id, l.session_id, l.workout_name
  ),
  per_exercise AS (
    SELECT ps.exercise_id, max(ps.d) AS last_date,
           jsonb_agg(jsonb_build_object('session_id', ps.session_id, 'date', ps.d,
                                        'workout', ps.workout_name, 'sets', ps.sets)
                     ORDER BY ps.d, ps.session_id) AS sessions
    FROM per_session ps
    GROUP BY ps.exercise_id
  ),
  ids AS (
    SELECT pe.exercise_id FROM per_exercise pe
    UNION
    SELECT x.id::uuid FROM jsonb_array_elements_text(v_ids) AS x(id)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'exercise_id', e.id, 'name', e.name, 'kind', e.kind, 'body_part', e.body_part,
           'last_date', pe.last_date, 'sessions', coalesce(pe.sessions, '[]'::jsonb))
         ORDER BY pe.last_date DESC NULLS LAST, e.name), '[]'::jsonb)
  INTO v_exercises
  FROM ids
  JOIN exercises e ON e.id = ids.exercise_id
  LEFT JOIN per_exercise pe ON pe.exercise_id = ids.exercise_id;

  WITH s AS (
    SELECT ts.session_date, ts.planned_date, ts.status, ts.origin, ts.removed_by,
           (ts.status = 'done'
            OR (ts.status = 'planned' AND ts.session_date < p_today
                AND EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id))) AS is_done
    FROM training_sessions ts
    WHERE ts.user_id = p_user_id
  )
  SELECT (count(*) FILTER (WHERE s.is_done))::int,
         min(s.session_date) FILTER (WHERE s.is_done),
         (count(*) FILTER (WHERE s.is_done
                             AND s.session_date >= p_today - (extract(day FROM p_today)::int - 1)
                             AND s.session_date <= p_today))::int,
         (count(*) FILTER (WHERE s.origin <> 'client' AND s.planned_date BETWEEN p_today - 27 AND p_today
                             AND s.is_done))::int,
         (count(*) FILTER (WHERE s.origin <> 'client' AND s.planned_date BETWEEN p_today - 27 AND p_today
                             AND (s.is_done
                                  OR (s.status = 'removed' AND s.removed_by = p_user_id)
                                  OR (s.status = 'planned' AND s.session_date < p_today))))::int,
         array_agg(DISTINCT s.session_date - (extract(isodow FROM s.session_date)::int - 1))
           FILTER (WHERE s.is_done)
  INTO v_done_total, v_first, v_month, v_plan_done, v_plan_total, v_weeks
  FROM s;

  v_week := p_today - (extract(isodow FROM p_today)::int - 1);
  IF v_weeks IS NULL OR NOT (v_week = ANY (v_weeks)) THEN
    v_week := v_week - 7;
  END IF;
  WHILE v_weeks IS NOT NULL AND v_week = ANY (v_weeks) LOOP
    v_streak := v_streak + 1;
    v_week := v_week - 7;
  END LOOP;

  SELECT coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'done', g.done, 'due', g.due)
                            ORDER BY lower(g.name), g.name), '[]'::jsonb)
  INTO v_habits
  FROM (
    SELECT x.name, (count(*) FILTER (WHERE x.ticked))::int AS done, count(*)::int AS due
    FROM (
      SELECT h.value->>'name' AS name, r.lo + i AS day,
             EXISTS (SELECT 1 FROM habit_logs hl
                     WHERE hl.client_program_id = cp.id AND hl.habit_key = (h.value->>'key')::uuid
                       AND hl.log_date = r.lo + i) AS ticked
      FROM client_programs cp
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(cp.content->'habits') = 'array'
                                                   THEN cp.content->'habits' ELSE '[]'::jsonb END) AS h(value)
      CROSS JOIN LATERAL (
        SELECT greatest(p_today - 27, cp.start_date, coalesce((h.value->>'from')::date, cp.start_date)) AS lo,
               least(p_today, cp.end_date, coalesce((h.value->>'until')::date - 1, cp.end_date)) AS hi
      ) r
      CROSS JOIN LATERAL generate_series(0, r.hi - r.lo) AS i
      WHERE cp.user_id = p_user_id AND cp.end_date >= cp.start_date
        AND h.value->'days' @> to_jsonb(extract(isodow FROM r.lo + i)::int)
      UNION ALL
      SELECT ch.name, d::date AS day,
             EXISTS (SELECT 1 FROM habit_logs hl WHERE hl.client_habit_id = ch.id AND hl.log_date = d::date) AS ticked
      FROM client_habits ch
      CROSS JOIN LATERAL generate_series(greatest(p_today - 27, ch.start_date)::timestamp,
                                         least(p_today, ch.end_date)::timestamp, interval '1 day') d
      WHERE ch.user_id = p_user_id AND ch.end_date > ch.start_date
        AND extract(isodow FROM d)::smallint = ANY (ch.days)
    ) x
    WHERE x.day < p_today OR x.ticked
    GROUP BY x.name
  ) g;

  RETURN jsonb_build_object(
    'current_program', CASE WHEN v_has_cp THEN jsonb_build_object(
      'id', v_cp.id, 'name', v_cp.name, 'start_date', v_cp.start_date, 'end_date', v_cp.end_date,
      'state', CASE WHEN v_cp.start_date > p_today THEN 'upcoming'
                    WHEN v_cp.end_date < p_today THEN 'ended'
                    ELSE 'current' END) END,
    'program_exercise_ids', v_ids,
    'exercises', v_exercises,
    'stats', jsonb_build_object(
      'done_total', v_done_total, 'first_date', v_first, 'this_month', v_month,
      'on_plan', jsonb_build_object('done', v_plan_done, 'planned', v_plan_total),
      'streak_weeks', v_streak, 'habits', v_habits)
  );
END $$;

ALTER TABLE public.habits ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.client_habits ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Staff read habits" ON public.habits
  FOR SELECT TO authenticated USING ((select is_staff()));

CREATE POLICY "Staff add habits" ON public.habits
  FOR INSERT TO authenticated WITH CHECK ((select is_staff()) AND created_by = (select auth.uid()));

CREATE POLICY "Admins and creators edit habits" ON public.habits
  FOR UPDATE TO authenticated
  USING ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())))
  WITH CHECK ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())));

CREATE POLICY "Users read own habits" ON public.client_habits
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

CREATE POLICY "Staff read their clients' habits" ON public.client_habits
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));

REVOKE ALL ON public.habits, public.client_habits FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.habits TO authenticated;

GRANT SELECT ON public.client_habits TO authenticated;

REVOKE ALL ON FUNCTION public.training__read_repeat(jsonb, int) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.training_add_habit(uuid, jsonb, date, jsonb, date) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.training_stop_habit(uuid, date) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.training_tick_client_habit(uuid, date, boolean, date) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.training_repeats(uuid, date) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.training_stop_workout_repeat(uuid, date) FROM PUBLIC, anon;

REVOKE ALL ON FUNCTION public.training_add_workout_to_day(uuid, date, jsonb, date, jsonb) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.training_add_habit(uuid, jsonb, date, jsonb, date) TO authenticated;

GRANT EXECUTE ON FUNCTION public.training_stop_habit(uuid, date) TO authenticated;

GRANT EXECUTE ON FUNCTION public.training_tick_client_habit(uuid, date, boolean, date) TO authenticated;

GRANT EXECUTE ON FUNCTION public.training_repeats(uuid, date) TO authenticated;

GRANT EXECUTE ON FUNCTION public.training_stop_workout_repeat(uuid, date) TO authenticated;

GRANT EXECUTE ON FUNCTION public.training_add_workout_to_day(uuid, date, jsonb, date, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
