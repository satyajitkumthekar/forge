-- Client programs become each client's own copy, clients can add workouts and
-- exercises to their days, Progress gets its numbers, and programs carry
-- habits (a tick box with a name and the days it's due).
--
-- Additive: two new tables (client_workouts, habit_logs), two new columns on
-- training_sessions, a unique key on client_programs, new functions. The
-- changed functions keep their names, arguments and return keys, because an
-- older copy of the app still calls them. No table, column or function is
-- removed. Existing client programs are converted at the end (their days and
-- workouts point at their own copies; logged sets are untouched).
--
-- What changes underneath:
--   * Giving a library program to a client copies the program, every workout
--     in it and its habits. The copy's days point at the client's own
--     workouts (client_workouts), never at the library, so editing one never
--     changes the other.
--   * Every workout on a day remembers which client workout it came from
--     (client_workout_id) and how it got there (origin):
--       schedule  the program's schedule put it there
--       coach     a coach added it to that day
--       client    the client added it to that day
--     workout_id keeps pointing at the library workout it started from.
--   * Every function that writes a client's training takes that client's
--     lock first, so two writers take turns. This fixes a rare lost set: a
--     set ticked at the exact moment a coach ended the program could be
--     deleted along with its workout.
--
-- A day's workout (training_sessions.blocks) may hold exercises the client
-- added, marked { ..., added_by_client: true }. Editing the program's workout
-- updates every upcoming day that still matches the old version and keeps the
-- client's additions; a day changed by hand keeps its own version.
--
-- A client program's content:
--   { phases: [{ name, weeks, days: [7 x client_workouts.id | null] }],
--     cardio: { minutes, days } | null,
--     habits: [{ key, name, days: [ISO weekday 1-7], from, until }] }
-- Library programs carry the same habits without from and until.
--   from   the first day the habit is due: the later of the program's start
--          and the day it was added.
--   until  the first day it is no longer due. Set when the habit is removed,
--          or when its days change (that ends it today and starts a copy with
--          the new days), so earlier days keep what was due then.
-- The server sets from and until; the app never sends them.
--
-- A tick (habit_logs) is one habit done on one day. Clients tick today and the
-- 6 days before, on days the habit is due.

-- ============================================
-- TABLES AND COLUMNS
-- ============================================

-- Lets a client's own rows point at one of their programs by (id, user_id),
-- so a row can never point at another client's program.
ALTER TABLE public.client_programs
  ADD CONSTRAINT client_programs_id_user_key UNIQUE (id, user_id);

-- A client's own workouts: the workouts of each of their programs, and the
-- ones the client saved for themself (client_program_id NULL). The app may
-- pick the id of a new workout, so a program's days can point at it before
-- it is saved. Written only through the functions below.
CREATE TABLE public.client_workouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_program_id uuid,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  instructions text CHECK (instructions IS NULL OR char_length(instructions) <= 2000),
  blocks jsonb NOT NULL CHECK (jsonb_typeof(blocks) = 'array'),
  source_workout_id uuid REFERENCES public.workouts(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT client_workouts_program_fkey FOREIGN KEY (client_program_id, user_id)
    REFERENCES public.client_programs (id, user_id) ON DELETE CASCADE
);
CREATE INDEX client_workouts_program_idx ON public.client_workouts (client_program_id);
CREATE INDEX client_workouts_saved_idx ON public.client_workouts (user_id) WHERE client_program_id IS NULL;

-- origin is filled for existing rows by the conversion below, then required.
ALTER TABLE public.training_sessions
  ADD COLUMN client_workout_id uuid REFERENCES public.client_workouts(id) ON DELETE SET NULL,
  ADD COLUMN origin text CHECK (origin IN ('schedule', 'coach', 'client'));
CREATE INDEX training_sessions_client_workout_idx ON public.training_sessions (client_workout_id);

-- ============================================
-- HABITS: TICKS
-- ============================================

CREATE TABLE public.habit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_program_id uuid NOT NULL,
  habit_key uuid NOT NULL,
  log_date date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT habit_logs_program_fkey FOREIGN KEY (client_program_id, user_id)
    REFERENCES public.client_programs (id, user_id) ON DELETE CASCADE,
  CONSTRAINT habit_logs_one_tick UNIQUE (client_program_id, habit_key, log_date)
);
CREATE INDEX habit_logs_user_date_idx ON public.habit_logs (user_id, log_date);

-- ============================================
-- SMALL HELPERS (internal)
-- ============================================

-- One client's training lock, held to the end of the transaction. Every
-- function that writes a client's workouts, sets, ticks or programs takes it
-- before reading what it will change, so writers take turns.
CREATE FUNCTION public.training__lock(p_user_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('training:' || p_user_id::text, 0));
END $$;

-- A day's exercises without the ones the client added (the coach's version).
CREATE FUNCTION public.training__coach_blocks(p_blocks jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(b.value ORDER BY b.ord), '[]'::jsonb)
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_blocks) = 'array' THEN p_blocks ELSE '[]'::jsonb END)
       WITH ORDINALITY AS b(value, ord)
  WHERE b.value->'added_by_client' IS DISTINCT FROM 'true'::jsonb
$$;

-- Only the exercises the client added.
CREATE FUNCTION public.training__client_blocks(p_blocks jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(b.value ORDER BY b.ord), '[]'::jsonb)
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_blocks) = 'array' THEN p_blocks ELSE '[]'::jsonb END)
       WITH ORDINALITY AS b(value, ord)
  WHERE b.value->'added_by_client' = 'true'::jsonb
$$;

-- The key of the copy a habit gets when its days change on a given day. It is
-- worked out from the old key, so a tick from that day can follow the copy.
CREATE FUNCTION public.training__split_key(p_key uuid, p_day date)
RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT md5(p_key::text || ':' || p_day::text)::uuid
$$;

-- A program's content with each day's workout id swapped through a map
-- ({ old id: new id }). Callers build the map from the content itself, so
-- every day is in it.
CREATE FUNCTION public.training__remap_days(p_content jsonb, p_map jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT jsonb_set(p_content, '{phases}', coalesce((
    SELECT jsonb_agg(jsonb_set(ph.value, '{days}', (
             SELECT jsonb_agg(CASE WHEN jsonb_typeof(d.value) = 'string'
                                   THEN coalesce(p_map->lower(d.value #>> '{}'), 'null'::jsonb)
                                   ELSE 'null'::jsonb END
                              ORDER BY d.ord)
             FROM jsonb_array_elements(ph.value->'days') WITH ORDINALITY AS d(value, ord)))
           ORDER BY ph.ord)
    FROM jsonb_array_elements(p_content->'phases') WITH ORDINALITY AS ph(value, ord)
  ), '[]'::jsonb))
$$;

-- What a day's workout looks like to a client, in one string, to tell which
-- days a save changed.
CREATE FUNCTION public.training__session_hash(s public.training_sessions)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT md5(concat_ws('|', s.name, coalesce(s.instructions, ''), s.blocks::text, s.session_date::text, s.status))
$$;

-- ============================================
-- CHECKS (internal)
-- ============================================

-- A program's habits. Library programs carry no dates; a client's copy
-- carries the dates the server set. Returns how many are still running.
CREATE FUNCTION public.training__check_habits(p_habits jsonb, p_dated boolean)
RETURNS int LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  h jsonb;
  dd jsonb;
  v_keys text[] := '{}';
  v_active int := 0;
  v_n int;
BEGIN
  IF p_habits IS NULL OR jsonb_typeof(p_habits) = 'null' THEN
    RETURN 0;
  END IF;
  IF jsonb_typeof(p_habits) <> 'array' THEN
    RAISE EXCEPTION 'The habits are not in the right format.';
  END IF;
  IF jsonb_array_length(p_habits) > 100 THEN
    RAISE EXCEPTION 'The habits are not in the right format.';
  END IF;

  FOR h IN SELECT value FROM jsonb_array_elements(p_habits) LOOP
    IF jsonb_typeof(h) <> 'object' OR jsonb_typeof(h->'key') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'The habits are not in the right format.';
    END IF;
    IF (h->>'key') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR lower(h->>'key') = ANY (v_keys) THEN
      RAISE EXCEPTION 'The habits are not in the right format.';
    END IF;
    v_keys := array_append(v_keys, lower(h->>'key'));

    IF jsonb_typeof(h->'name') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Give each habit a name of up to 60 characters.';
    END IF;
    IF length(btrim(h->>'name')) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'Give each habit a name of up to 60 characters.';
    END IF;

    IF jsonb_typeof(h->'days') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Pick at least one day for each habit.';
    END IF;
    IF jsonb_array_length(h->'days') NOT BETWEEN 1 AND 7 THEN
      RAISE EXCEPTION 'Pick at least one day for each habit.';
    END IF;
    FOR dd IN SELECT value FROM jsonb_array_elements(h->'days') LOOP
      IF jsonb_typeof(dd) <> 'number' OR (dd #>> '{}') NOT IN ('1', '2', '3', '4', '5', '6', '7') THEN
        RAISE EXCEPTION 'The habit days are not in the right format.';
      END IF;
    END LOOP;
    SELECT count(DISTINCT value)::int INTO v_n FROM jsonb_array_elements(h->'days');
    IF v_n <> jsonb_array_length(h->'days') THEN
      RAISE EXCEPTION 'The habit days are not in the right format.';
    END IF;

    IF p_dated THEN
      IF jsonb_typeof(h->'from') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'The habits are not in the right format.';
      END IF;
      IF (h->>'from') !~ '^\d{4}-\d{2}-\d{2}$' THEN
        RAISE EXCEPTION 'The habits are not in the right format.';
      END IF;
      IF h ? 'until' AND jsonb_typeof(h->'until') <> 'null' THEN
        IF jsonb_typeof(h->'until') <> 'string' THEN
          RAISE EXCEPTION 'The habits are not in the right format.';
        END IF;
        IF (h->>'until') !~ '^\d{4}-\d{2}-\d{2}$' THEN
          RAISE EXCEPTION 'The habits are not in the right format.';
        END IF;
        IF (h->>'until')::date <= (h->>'from')::date THEN
          RAISE EXCEPTION 'The habits are not in the right format.';
        END IF;
      END IF;
    ELSIF h ? 'from' OR h ? 'until' THEN
      RAISE EXCEPTION 'The habits are not in the right format.';
    END IF;

    IF (h->>'until') IS NULL THEN
      v_active := v_active + 1;
    END IF;
  END LOOP;

  IF v_active > 10 THEN
    RAISE EXCEPTION 'A program can have up to 10 habits.';
  END IF;
  RETURN v_active;
END $$;

-- A program's content. p_program_id NULL checks a library program (days point
-- at library workouts); otherwise a client's copy (days point at that
-- program's own workouts). A program needs a training day, cardio or a habit.
CREATE FUNCTION public.training__check_client_content(p_content jsonb, p_program_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  ph jsonb;
  d jsonb;
  c jsonb;
  cd jsonb;
  v_weeks numeric;
  v_total int := 0;
  v_training_days int := 0;
  v_cardio boolean := false;
  v_habits int;
BEGIN
  IF p_content IS NULL OR jsonb_typeof(p_content) <> 'object' THEN
    RAISE EXCEPTION 'The program is not in the right format.';
  END IF;
  IF jsonb_typeof(p_content->'phases') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'The program is not in the right format.';
  END IF;
  IF jsonb_array_length(p_content->'phases') NOT BETWEEN 1 AND 6 THEN
    RAISE EXCEPTION 'A program has 1 to 6 phases.';
  END IF;

  FOR ph IN SELECT value FROM jsonb_array_elements(p_content->'phases') LOOP
    IF jsonb_typeof(ph) <> 'object' THEN
      RAISE EXCEPTION 'The program is not in the right format.';
    END IF;
    IF jsonb_typeof(ph->'weeks') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Each phase needs a number of weeks.';
    END IF;
    v_weeks := (ph->>'weeks')::numeric;
    IF v_weeks <> trunc(v_weeks) OR v_weeks < 1 OR v_weeks > 52 THEN
      RAISE EXCEPTION 'Each phase runs for 1 to 52 weeks.';
    END IF;
    v_total := v_total + v_weeks::int;

    IF ph ? 'name' AND jsonb_typeof(ph->'name') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'The program is not in the right format.';
    END IF;
    IF length(coalesce(ph->>'name', '')) > 40 THEN
      RAISE EXCEPTION 'Phase names can be up to 40 characters.';
    END IF;

    IF jsonb_typeof(ph->'days') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'The program is not in the right format.';
    END IF;
    IF jsonb_array_length(ph->'days') <> 7 THEN
      RAISE EXCEPTION 'The program is not in the right format.';
    END IF;
    FOR d IN SELECT value FROM jsonb_array_elements(ph->'days') LOOP
      CONTINUE WHEN jsonb_typeof(d) = 'null';
      IF jsonb_typeof(d) <> 'string'
         OR (d #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RAISE EXCEPTION 'The program is not in the right format.';
      END IF;
      IF p_program_id IS NULL THEN
        IF NOT EXISTS (SELECT 1 FROM workouts w WHERE w.id = (d #>> '{}')::uuid) THEN
          RAISE EXCEPTION 'One of the workouts in this program is no longer in the library.';
        END IF;
      ELSIF NOT EXISTS (SELECT 1 FROM client_workouts cw
                        WHERE cw.id = (d #>> '{}')::uuid AND cw.client_program_id = p_program_id) THEN
        RAISE EXCEPTION 'One of the workouts in this program is missing. Reload and try again.';
      END IF;
      v_training_days := v_training_days + 1;
    END LOOP;
  END LOOP;

  IF v_total > 52 THEN
    RAISE EXCEPTION 'A program can run for up to 52 weeks in total.';
  END IF;

  c := p_content->'cardio';
  IF c IS NOT NULL AND jsonb_typeof(c) <> 'null' THEN
    IF jsonb_typeof(c) <> 'object'
       OR jsonb_typeof(c->'minutes') IS DISTINCT FROM 'number'
       OR NOT training__num_ok(c->'minutes', 1, 600, true) THEN
      RAISE EXCEPTION 'Cardio needs a number of minutes from 1 to 600.';
    END IF;
    IF jsonb_typeof(c->'days') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Pick at least one cardio day.';
    END IF;
    IF jsonb_array_length(c->'days') NOT BETWEEN 1 AND 7 THEN
      RAISE EXCEPTION 'Pick at least one cardio day.';
    END IF;
    FOR cd IN SELECT value FROM jsonb_array_elements(c->'days') LOOP
      IF jsonb_typeof(cd) <> 'number' OR (cd #>> '{}') NOT IN ('1', '2', '3', '4', '5', '6', '7') THEN
        RAISE EXCEPTION 'The cardio days are not in the right format.';
      END IF;
    END LOOP;
    v_cardio := true;
  END IF;

  v_habits := training__check_habits(p_content->'habits', p_program_id IS NOT NULL);

  IF v_training_days = 0 AND NOT v_cardio AND v_habits = 0 THEN
    RAISE EXCEPTION 'Pick at least one training day, or add cardio or a habit.';
  END IF;
END $$;

-- Library programs (the trigger on programs and assigning use this).
CREATE OR REPLACE FUNCTION public.training__check_content(p_content jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
BEGIN
  PERFORM training__check_client_content(p_content, NULL);
END $$;

-- ============================================
-- HABITS: MERGING AN EDIT (internal)
-- ============================================

-- The habit list as the editor sends it, with any dates dropped (they are the
-- server's to set), checked.
CREATE FUNCTION public.training__habits_from_editor(p_habits jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  v jsonb;
BEGIN
  IF p_habits IS NULL OR jsonb_typeof(p_habits) = 'null' THEN
    RETURN '[]'::jsonb;
  END IF;
  IF jsonb_typeof(p_habits) <> 'array' THEN
    RAISE EXCEPTION 'The habits are not in the right format.';
  END IF;
  SELECT coalesce(jsonb_agg(CASE WHEN jsonb_typeof(x.value) = 'object' THEN x.value - 'from' - 'until'
                                 ELSE x.value END ORDER BY x.ord), '[]'::jsonb)
  INTO v
  FROM jsonb_array_elements(p_habits) WITH ORDINALITY AS x(value, ord);
  PERFORM training__check_habits(v, false);
  RETURN v;
END $$;

-- A client copy's habits after an edit (p_old: the copy's habits, p_new: the
-- editor's list). Rules:
--   new habit            due from the later of the program's start and today
--   renamed              same key, so its ticks stay
--   days changed         before it started: changed in place. After it
--                        started: it ends today and a copy with the new days
--                        starts today (earlier days keep what was due then)
--   removed              after it started: ends today and stays (editors hide
--                        it); before it started: dropped
--   already ended        stays exactly as it was
-- "Started" means its first due day is before today. Before a program begins,
-- every habit starts with the program, so moving the start moves them too.
CREATE FUNCTION public.training__merge_habits(p_old jsonb, p_new jsonb, p_start date, p_today date)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
  v_old jsonb := CASE WHEN jsonb_typeof(p_old) = 'array' THEN p_old ELSE '[]'::jsonb END;
  v_new jsonb := CASE WHEN jsonb_typeof(p_new) = 'array' THEN p_new ELSE '[]'::jsonb END;
  v_from_new date := greatest(p_start, p_today);
  v_active jsonb := '[]'::jsonb;
  v_ended jsonb;
  n jsonb;
  o jsonb;
  v_key text;
  v_name text;
  v_days jsonb;
  v_old_days jsonb;
  v_from date;
BEGIN
  SELECT coalesce(jsonb_agg(x.value ORDER BY x.ord), '[]'::jsonb) INTO v_ended
  FROM jsonb_array_elements(v_old) WITH ORDINALITY AS x(value, ord)
  WHERE x.value->>'until' IS NOT NULL;

  FOR n IN SELECT value FROM jsonb_array_elements(v_new) LOOP
    v_key := lower(n->>'key');
    v_name := btrim(regexp_replace(n->>'name', '\s+', ' ', 'g'));
    SELECT jsonb_agg(s.v ORDER BY s.v) INTO v_days
    FROM (SELECT DISTINCT t.x::int AS v FROM jsonb_array_elements_text(n->'days') AS t(x)) s;

    o := NULL;
    SELECT x.value INTO o FROM jsonb_array_elements(v_old) AS x(value)
    WHERE lower(x.value->>'key') = v_key
    LIMIT 1;

    IF o IS NULL THEN
      v_active := v_active || jsonb_build_array(jsonb_build_object(
        'key', v_key, 'name', v_name, 'days', v_days, 'from', v_from_new));
    ELSIF o->>'until' IS NULL THEN
      v_from := coalesce((o->>'from')::date, p_start);
      SELECT jsonb_agg(s.v ORDER BY s.v) INTO v_old_days
      FROM (SELECT DISTINCT t.x::int AS v FROM jsonb_array_elements_text(o->'days') AS t(x)) s;
      IF v_from < p_today AND v_old_days IS DISTINCT FROM v_days THEN
        v_ended := v_ended || jsonb_build_array(o || jsonb_build_object('name', v_name, 'until', p_today));
        v_active := v_active || jsonb_build_array(jsonb_build_object(
          'key', training__split_key(v_key::uuid, p_today), 'name', v_name, 'days', v_days, 'from', p_today));
      ELSE
        v_active := v_active || jsonb_build_array(o || jsonb_build_object(
          'name', v_name, 'days', v_days,
          'from', CASE WHEN v_from < p_today THEN v_from ELSE v_from_new END));
      END IF;
    END IF;
    -- A key that already ended can't come back; that entry is left out.
  END LOOP;

  FOR o IN
    SELECT x.value FROM jsonb_array_elements(v_old) AS x(value)
    WHERE x.value->>'until' IS NULL
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_new) AS y(value)
                      WHERE lower(y.value->>'key') = lower(x.value->>'key'))
  LOOP
    IF coalesce((o->>'from')::date, p_start) < p_today THEN
      v_ended := v_ended || jsonb_build_array(o || jsonb_build_object('until', p_today));
    END IF;
  END LOOP;

  RETURN v_active || v_ended;
END $$;

-- ============================================
-- CLIENT PROGRAMS: BUILDING BLOCKS (internal)
-- ============================================

-- Clears the client's calendar from p_start for a new program: programs that
-- overlap end the day before, their not-started workouts from p_start on come
-- off, and a program that hadn't begun and has nothing left goes away.
-- Workouts the client added themself are never deleted: they stay on their
-- days, no longer part of a program. Done or started workouts always stay.
-- Returns what it replaces, how many workouts it removes and how many it
-- unlinks; p_dry_run only counts.
CREATE FUNCTION public.training__make_room(p_user_id uuid, p_start date, p_dry_run boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_replaces jsonb;
  v_removes int;
  v_unlinks int;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', cp.id, 'name', cp.name, 'start_date', cp.start_date, 'end_date', cp.end_date)
         ORDER BY cp.start_date), '[]'::jsonb)
  INTO v_replaces
  FROM client_programs cp
  WHERE cp.user_id = p_user_id AND cp.end_date >= p_start AND cp.end_date >= cp.start_date;

  SELECT (count(*) FILTER (WHERE ts.origin <> 'client'))::int,
         (count(*) FILTER (WHERE ts.origin = 'client'))::int
  INTO v_removes, v_unlinks
  FROM training_sessions ts
  JOIN client_programs cp ON cp.id = ts.client_program_id
  WHERE cp.user_id = p_user_id AND cp.end_date >= p_start
    AND ts.session_date >= p_start AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);

  IF p_dry_run THEN
    RETURN jsonb_build_object('replaces', v_replaces, 'removes', v_removes, 'unlinks', v_unlinks);
  END IF;

  UPDATE training_sessions ts
  SET client_program_id = NULL, week_number = NULL, updated_at = now()
  FROM client_programs cp
  WHERE cp.id = ts.client_program_id AND cp.user_id = p_user_id AND cp.end_date >= p_start
    AND ts.origin = 'client' AND ts.session_date >= p_start AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
  GET DIAGNOSTICS v_unlinks = ROW_COUNT;

  DELETE FROM training_sessions ts
  USING client_programs cp
  WHERE cp.id = ts.client_program_id AND cp.user_id = p_user_id AND cp.end_date >= p_start
    AND ts.origin <> 'client' AND ts.session_date >= p_start AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
  GET DIAGNOSTICS v_removes = ROW_COUNT;

  DELETE FROM client_programs cp
  WHERE cp.user_id = p_user_id AND cp.start_date >= p_start
    AND NOT EXISTS (SELECT 1 FROM training_sessions ts WHERE ts.client_program_id = cp.id)
    AND NOT EXISTS (SELECT 1 FROM habit_logs hl WHERE hl.client_program_id = cp.id);

  UPDATE client_programs SET end_date = p_start - 1, updated_at = now()
  WHERE user_id = p_user_id AND end_date >= p_start;

  RETURN jsonb_build_object('replaces', v_replaces, 'removes', v_removes, 'unlinks', v_unlinks);
END $$;

-- Saves a program's workouts as the app sends them: [{ id, name, instructions,
-- blocks, source_workout_id }]. Each id is either new or already one of this
-- program's workouts; the functions skip row-level rules, so this is what
-- stops a save from writing into another client's workouts. A program's
-- workouts are the coach's version, so "added by the client" marks are
-- dropped. Workouts that are neither sent nor on the schedule are deleted
-- (the days that used them are copies). Returns the old version of every
-- workout that changed, so its upcoming days can follow.
CREATE FUNCTION public.training__save_workouts(p_program_id uuid, p_drafts jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_drafts jsonb := CASE WHEN p_drafts IS NULL OR jsonb_typeof(p_drafts) = 'null' THEN '[]'::jsonb ELSE p_drafts END;
  d jsonb;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_name text;
  v_instructions text;
  v_blocks jsonb;
  v_source uuid;
  v_cw client_workouts%ROWTYPE;
  v_changed jsonb := '[]'::jsonb;
  v_inserted int := 0;
  v_deleted int;
BEGIN
  SELECT * INTO v_cp FROM client_programs WHERE id = p_program_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This program is no longer there. Reload to see the latest.';
  END IF;
  IF jsonb_typeof(v_drafts) <> 'array' THEN
    RAISE EXCEPTION 'The workouts are not in the right format.';
  END IF;
  IF jsonb_array_length(v_drafts) > 100 THEN
    RAISE EXCEPTION 'A program can hold up to 100 workouts.';
  END IF;

  FOR d IN SELECT value FROM jsonb_array_elements(v_drafts) LOOP
    IF jsonb_typeof(d) <> 'object' OR jsonb_typeof(d->'id') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'One of the workouts is not in the right format.';
    END IF;
    IF (d->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'One of the workouts is not in the right format.';
    END IF;
    v_id := (d->>'id')::uuid;
    IF v_id = ANY (v_ids) THEN
      RAISE EXCEPTION 'One of the workouts is not in the right format.';
    END IF;
    v_ids := array_append(v_ids, v_id);

    IF jsonb_typeof(d->'name') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Give each workout a name of up to 80 characters.';
    END IF;
    v_name := btrim(regexp_replace(d->>'name', '\s+', ' ', 'g'));
    IF length(v_name) NOT BETWEEN 1 AND 80 THEN
      RAISE EXCEPTION 'Give each workout a name of up to 80 characters.';
    END IF;
    IF d ? 'instructions' AND jsonb_typeof(d->'instructions') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'One of the workouts is not in the right format.';
    END IF;
    v_instructions := nullif(btrim(coalesce(d->>'instructions', '')), '');
    IF length(coalesce(v_instructions, '')) > 2000 THEN
      RAISE EXCEPTION 'Instructions can be up to 2,000 characters.';
    END IF;
    PERFORM training__check_blocks(d->'blocks');
    SELECT jsonb_agg(b.value - 'added_by_client' ORDER BY b.ord) INTO v_blocks
    FROM jsonb_array_elements(d->'blocks') WITH ORDINALITY AS b(value, ord);

    v_source := NULL;
    IF jsonb_typeof(d->'source_workout_id') = 'string'
       AND (d->>'source_workout_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT w.id INTO v_source FROM workouts w WHERE w.id = (d->>'source_workout_id')::uuid;
    END IF;

    SELECT * INTO v_cw FROM client_workouts WHERE id = v_id FOR UPDATE;
    IF FOUND THEN
      IF v_cw.client_program_id IS DISTINCT FROM v_cp.id THEN
        RAISE EXCEPTION 'One of these workouts belongs to another program. Copy it to use it here.';
      END IF;
      IF v_cw.name IS DISTINCT FROM v_name OR v_cw.instructions IS DISTINCT FROM v_instructions
         OR v_cw.blocks IS DISTINCT FROM v_blocks THEN
        v_changed := v_changed || jsonb_build_array(jsonb_build_object(
          'id', v_cw.id, 'name', v_cw.name, 'instructions', v_cw.instructions, 'blocks', v_cw.blocks));
        UPDATE client_workouts
        SET name = v_name, instructions = v_instructions, blocks = v_blocks, updated_at = now()
        WHERE id = v_id;
      END IF;
    ELSE
      INSERT INTO client_workouts (id, user_id, client_program_id, name, instructions, blocks,
                                   source_workout_id, created_by)
      VALUES (v_id, v_cp.user_id, v_cp.id, v_name, v_instructions, v_blocks, v_source, auth.uid());
      v_inserted := v_inserted + 1;
    END IF;
  END LOOP;

  DELETE FROM client_workouts cw
  WHERE cw.client_program_id = v_cp.id AND NOT (cw.id = ANY (v_ids))
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_cp.content->'phases') = 'array'
                                     THEN v_cp.content->'phases' ELSE '[]'::jsonb END) ph
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ph.value->'days') = 'array'
                                                   THEN ph.value->'days' ELSE '[]'::jsonb END) dd
      WHERE jsonb_typeof(dd.value) = 'string' AND lower(dd.value #>> '{}') = cw.id::text);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object('changed', v_changed, 'inserted', v_inserted, 'deleted', v_deleted);
END $$;

-- After a program's workout changed: every upcoming, not-started day made
-- from it (by the schedule or a coach) that still matches the old version
-- gets the new one, and keeps the exercises the client added. A day changed
-- by hand keeps its own version. Returns how many days changed.
CREATE FUNCTION public.training__refresh_sessions(
  p_workout_id uuid, p_old_name text, p_old_instructions text, p_old_blocks jsonb, p_today date)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cw client_workouts%ROWTYPE;
  v_n int;
BEGIN
  SELECT * INTO v_cw FROM client_workouts WHERE id = p_workout_id;
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  IF v_cw.name IS NOT DISTINCT FROM p_old_name AND v_cw.instructions IS NOT DISTINCT FROM p_old_instructions
     AND v_cw.blocks IS NOT DISTINCT FROM p_old_blocks THEN
    RETURN 0;
  END IF;
  UPDATE training_sessions ts
  SET name = v_cw.name, instructions = v_cw.instructions,
      blocks = v_cw.blocks || training__client_blocks(ts.blocks), updated_at = now()
  WHERE ts.client_workout_id = v_cw.id
    AND ts.origin IN ('schedule', 'coach')
    AND ts.status IN ('planned', 'removed')
    AND ts.session_date >= p_today
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id)
    AND ts.name IS NOT DISTINCT FROM p_old_name
    AND ts.instructions IS NOT DISTINCT FROM p_old_instructions
    AND training__coach_blocks(ts.blocks) = p_old_blocks;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- After a program's schedule (or start date) changed, with its new content
-- already saved: lays the schedule out again from today on. Workouts already
-- done or started never change, and neither do the ones the client added.
--   * Each upcoming day of the new schedule pairs with the program's own
--     scheduled workout planned for that day.
--   * Same workout: kept. A different workout on a day not started: replaced,
--     keeping the day the client moved it to and whether they removed it.
--     Started or done: kept, and the day gets no second workout.
--   * A day the client already trained gets no new workout; neither does a
--     day whose slot didn't change but whose workout a coach deleted.
--   * Days no longer in the schedule lose their not-started workouts.
-- Rules: finished phases stay as they were; the current phase can't be cut
-- shorter than the weeks it has run. The end date is the program's full
-- length, or the earlier end it was given when it was ended or cut short by
-- the next program; it can't be before today or run into another program.
-- Outside the new dates, the client's own workouts leave the program and the
-- coach's not-started extras come off.
CREATE FUNCTION public.training__rebuild_schedule(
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
  SELECT * INTO v_other FROM client_programs o
  WHERE o.user_id = v_cp.user_id AND o.id <> v_cp.id AND o.end_date >= o.start_date
    AND o.start_date <= v_end AND o.end_date >= v_cp.start_date
  ORDER BY o.start_date
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'This program would run into %, which runs from % to %. Make it shorter, or change the other program first.',
      v_other.name, to_char(v_other.start_date, 'FMDD Mon'), to_char(v_other.end_date, 'FMDD Mon');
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

-- Creates the workouts on the calendar for a new client program (copies of
-- its own workouts).
CREATE OR REPLACE FUNCTION public.training__create_sessions(p_client_program_id uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_n int;
BEGIN
  SELECT * INTO v_cp FROM client_programs WHERE id = p_client_program_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Program not found.';
  END IF;
  INSERT INTO training_sessions (user_id, client_program_id, client_workout_id, workout_id, origin, name,
                                 instructions, blocks, planned_date, session_date, week_number, phase_index)
  SELECT v_cp.user_id, v_cp.id, cw.id, cw.source_workout_id, 'schedule', cw.name, cw.instructions, cw.blocks,
         sc.session_date, sc.session_date, sc.week_number, sc.phase_index
  FROM training__schedule(v_cp.content, v_cp.start_date) sc
  JOIN client_workouts cw ON cw.id = sc.workout_id AND cw.client_program_id = v_cp.id
  WHERE sc.session_date <= v_cp.end_date;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- The one way a client program is created (assigning a library program, a
-- program built on the client, a copy of another client's program, a past
-- program used again). The caller has checked access and the dates, and
-- holds the client's lock. p_workouts are the program's workouts as drafts
-- (new ids); p_content's days point at them.
CREATE FUNCTION public.training__create_program(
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

  v_room := training__make_room(p_user_id, p_start, false);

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

-- One workout on a day as the app sees it: the workout, its logged sets, and
-- for each exercise in it the previous time (any program, removed workouts
-- ignored) and the best set before it. Adds client_workout_id and origin.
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

-- ============================================
-- READS (client for themself, staff for their clients)
-- ============================================

-- Programs, workouts (with sets and history), cardio and habits for a date
-- range. habits: { items: the habits of the programs covering the range,
-- ticks: the range's ticks }. Programs now include updated_at (the program
-- editor sends it back when saving).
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
      ), '[]'::jsonb),
      'ticks', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
                 'client_program_id', hl.client_program_id, 'habit_key', hl.habit_key, 'log_date', hl.log_date)
               ORDER BY hl.log_date, hl.created_at)
        FROM habit_logs hl
        WHERE hl.user_id = p_user_id AND hl.log_date BETWEEN p_from AND p_to
      ), '[]'::jsonb))
  );
END $$;

-- Every exercise the client has logged (plus those in their current program),
-- each with every workout's sets, oldest first; and the numbers at the top of
-- Progress (stats):
--   done_total, first_date  workouts done. Done = finished, or a past day
--                           with at least one set ticked. Any origin.
--   this_month              done this calendar month.
--   on_plan                 { done, planned } over the last 28 days by planned
--                           day, schedule and coach workouts only: one the
--                           client removed counts as missed, one a coach
--                           removed doesn't count, today counts once done.
--   streak_weeks            weeks in a row (Monday to Sunday) with a workout
--                           done; this week counts once it has one.
--   habits                  [{ name, done, due }] over the last 28 days,
--                           grouped by name; today counts once ticked.
-- New bests and body weight are worked out in the app.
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

-- The weekly grid: per client per day, how many workouts were planned
-- (schedule and coach only: what the client adds is extra), done, with sets,
-- removed by the client, and cardio minutes. Only clients the caller coaches
-- (admins: every client).
CREATE OR REPLACE FUNCTION public.training_week_markers(p_week_start date)
RETURNS TABLE (client_id uuid, day date, sessions int, done int, logged int, removed int, cardio_minutes int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_uid uuid := auth.uid();
  v_admin boolean;
BEGIN
  IF v_uid IS NULL OR NOT is_staff() THEN
    RAISE EXCEPTION 'Access denied: staff privileges required' USING ERRCODE = '42501';
  END IF;
  v_admin := is_admin();
  RETURN QUERY
  WITH clients AS (
    SELECT up.user_id AS uid
    FROM user_profiles up
    WHERE up.client = true AND (v_admin OR up.coach_id = v_uid)
  ),
  ses AS (
    SELECT ts.user_id AS uid, ts.session_date AS d, ts.status AS st, ts.origin AS og,
           EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id) AS has_sets
    FROM training_sessions ts
    JOIN clients c ON c.uid = ts.user_id
    WHERE ts.session_date >= p_week_start AND ts.session_date < p_week_start + 7
  ),
  agg AS (
    SELECT ses.uid, ses.d,
           (count(*) FILTER (WHERE ses.st <> 'removed' AND ses.og <> 'client'))::int AS n_sessions,
           (count(*) FILTER (WHERE ses.st = 'done'))::int AS n_done,
           (count(*) FILTER (WHERE ses.st <> 'removed' AND ses.has_sets))::int AS n_logged,
           (count(*) FILTER (WHERE ses.st = 'removed'))::int AS n_removed
    FROM ses
    GROUP BY ses.uid, ses.d
  ),
  cardio AS (
    SELECT cl.user_id AS uid, cl.log_date AS d, cl.minutes AS mins
    FROM cardio_logs cl
    JOIN clients c ON c.uid = cl.user_id
    WHERE cl.log_date >= p_week_start AND cl.log_date < p_week_start + 7
  )
  SELECT coalesce(a.uid, cr.uid), coalesce(a.d, cr.d),
         coalesce(a.n_sessions, 0), coalesce(a.n_done, 0), coalesce(a.n_logged, 0),
         coalesce(a.n_removed, 0), coalesce(cr.mins, 0)
  FROM agg a
  FULL OUTER JOIN cardio cr ON cr.uid = a.uid AND cr.d = a.d;
END $$;

-- ============================================
-- STAFF: A CLIENT'S PROGRAM
-- ============================================

-- Give a library program to a client from p_start: the client gets their own
-- copy of the program, every workout in it and its habits. Whatever the
-- client is on that overlaps ends the day before (see training__make_room).
-- p_dry_run returns the preview: it runs the real thing and undoes it, so the
-- preview always matches what saving would do.
CREATE OR REPLACE FUNCTION public.training_assign_program(
  p_user_id uuid, p_program_id uuid, p_start date, p_today date, p_dry_run boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prog programs%ROWTYPE;
  v_bad text;
  v_map jsonb;
  v_drafts jsonb;
  v_res jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS NULL OR NOT is_staff_for(p_user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  IF p_start IS NULL OR p_start < p_today THEN
    RAISE EXCEPTION 'Pick a start date from today onwards.';
  END IF;
  IF p_start > p_today + 366 THEN
    RAISE EXCEPTION 'Pick a start date within the next year.';
  END IF;

  SELECT * INTO v_prog FROM programs WHERE id = p_program_id;
  IF NOT FOUND OR v_prog.archived_at IS NOT NULL THEN
    RAISE EXCEPTION 'That program is no longer in the library.';
  END IF;
  PERFORM training__check_content(v_prog.content);

  SELECT string_agg(DISTINCT w.name, ', ') INTO v_bad
  FROM jsonb_array_elements(v_prog.content->'phases') ph
  CROSS JOIN LATERAL jsonb_array_elements(ph.value->'days') d
  JOIN workouts w ON w.id = (d.value #>> '{}')::uuid
  WHERE jsonb_typeof(d.value) = 'string' AND w.archived_at IS NOT NULL;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'This program uses a retired workout (%). Edit the program first.', v_bad;
  END IF;

  -- The library workouts the program uses become drafts with new ids.
  SELECT coalesce(jsonb_object_agg(m.wid::text, m.nid::text), '{}'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object(
           'id', m.nid, 'name', w.name, 'instructions', w.instructions,
           'blocks', w.blocks, 'source_workout_id', w.id)), '[]'::jsonb)
  INTO v_map, v_drafts
  FROM (
    SELECT ids.wid, gen_random_uuid() AS nid
    FROM (SELECT DISTINCT (d.value #>> '{}')::uuid AS wid
          FROM jsonb_array_elements(v_prog.content->'phases') ph
          CROSS JOIN LATERAL jsonb_array_elements(ph.value->'days') d
          WHERE jsonb_typeof(d.value) = 'string') ids
  ) m
  JOIN workouts w ON w.id = m.wid;

  PERFORM training__lock(p_user_id);
  IF p_dry_run THEN
    BEGIN
      v_res := training__create_program(p_user_id, v_prog.id, v_prog.name, v_prog.notes, p_start,
                                        training__remap_days(v_prog.content, v_map), v_drafts, p_today);
      RAISE EXCEPTION 'dry run' USING ERRCODE = 'TRDRY';
    EXCEPTION WHEN SQLSTATE 'TRDRY' THEN
      NULL;
    END;
    RETURN jsonb_build_object(
      'sessions', v_res->'sessions', 'first_date', v_res->'first_date', 'last_date', v_res->'last_date',
      'end_date', v_res->'end_date', 'weeks', v_res->'weeks', 'replaces', v_res->'replaces',
      'removes', v_res->'removed');
  END IF;

  v_res := training__create_program(p_user_id, v_prog.id, v_prog.name, v_prog.notes, p_start,
                                    training__remap_days(v_prog.content, v_map), v_drafts, p_today);
  RETURN jsonb_build_object(
    'client_program_id', v_res->'client_program_id', 'sessions', v_res->'sessions',
    'first_date', v_res->'first_date', 'last_date', v_res->'last_date', 'end_date', v_res->'end_date',
    'weeks', v_res->'weeks', 'removed', v_res->'removed');
END $$;

-- Create or change a client's own program.
--   Create (p_program_id NULL): for p_user_id, from p_start (today to a year
--   ahead): built from scratch, copied from another client or a past program
--   (the app reads the source through row-level rules and sends it as
--   drafts with new ids). Returns what assigning returns, plus updated_at.
--   Change (p_program_id set): the client comes from the program. Rename,
--   notes, schedule, workouts, habits, and the start date before it starts.
--   p_expected_updated_at is the updated_at the editor loaded; a save stops
--   if someone else saved in between. Ended programs can't change. Returns
--   { kept, refreshed, added, removed, unlinked, end_date } (counts of
--   workouts on the calendar), plus client_program_id and updated_at.
-- p_workouts: [{ id, name, instructions, blocks, source_workout_id }], every
-- workout the program keeps (unchanged ones too). p_content: { phases (days
-- point at those ids), cardio, habits: [{ key, name, days }] }.
-- p_dry_run runs the real thing and undoes it, so the preview always matches.
CREATE FUNCTION public.training_save_client_program(
  p_program_id uuid, p_user_id uuid, p_name text, p_notes text, p_start date,
  p_content jsonb, p_workouts jsonb, p_expected_updated_at timestamptz, p_today date,
  p_dry_run boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_uid uuid;
  v_res jsonb;
  v_start date;
  v_name text;
  v_notes text;
  v_content jsonb;
  v_changes jsonb;
  w jsonb;
  v_before jsonb;
  v_removed int;
  v_unlinked int;
  v_refreshed int;
  v_kept int;
  v_added int;
  v_end date;
  v_updated timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  IF p_program_id IS NULL THEN
    IF p_user_id IS NULL OR NOT is_staff_for(p_user_id) THEN
      RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
    END IF;
    PERFORM training__check_today(p_today);
    IF p_start IS NULL OR p_start < p_today THEN
      RAISE EXCEPTION 'Pick a start date from today onwards.';
    END IF;
    IF p_start > p_today + 366 THEN
      RAISE EXCEPTION 'Pick a start date within the next year.';
    END IF;
    PERFORM training__lock(p_user_id);
    IF p_dry_run THEN
      BEGIN
        v_res := training__create_program(p_user_id, NULL, p_name, p_notes, p_start, p_content, p_workouts, p_today);
        RAISE EXCEPTION 'dry run' USING ERRCODE = 'TRDRY';
      EXCEPTION WHEN SQLSTATE 'TRDRY' THEN
        NULL;
      END;
      RETURN jsonb_build_object(
        'sessions', v_res->'sessions', 'first_date', v_res->'first_date', 'last_date', v_res->'last_date',
        'end_date', v_res->'end_date', 'weeks', v_res->'weeks', 'replaces', v_res->'replaces',
        'removes', v_res->'removed', 'unlinks', v_res->'unlinked');
    END IF;
    v_res := training__create_program(p_user_id, NULL, p_name, p_notes, p_start, p_content, p_workouts, p_today);
    RETURN v_res - 'replaces' - 'unlinked';
  END IF;

  SELECT user_id INTO v_uid FROM client_programs WHERE id = p_program_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This program is no longer there. Reload to see the latest.';
  END IF;
  IF NOT is_staff_for(v_uid) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  PERFORM training__lock(v_uid);
  SELECT * INTO v_cp FROM client_programs WHERE id = p_program_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This program is no longer there. Reload to see the latest.';
  END IF;
  IF p_expected_updated_at IS NULL OR v_cp.updated_at <> p_expected_updated_at THEN
    RAISE EXCEPTION 'This program was changed by someone else. Reload to see the latest.';
  END IF;
  IF v_cp.end_date < p_today OR v_cp.end_date < v_cp.start_date THEN
    RAISE EXCEPTION 'This program has ended, so it can no longer be changed.';
  END IF;

  v_start := coalesce(p_start, v_cp.start_date);
  IF v_start <> v_cp.start_date THEN
    IF v_cp.start_date <= p_today THEN
      RAISE EXCEPTION 'This program has started, so its start date stays.';
    END IF;
    IF v_start < p_today THEN
      RAISE EXCEPTION 'Pick a start date from today onwards.';
    END IF;
    IF v_start > p_today + 366 THEN
      RAISE EXCEPTION 'Pick a start date within the next year.';
    END IF;
  END IF;

  v_name := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  IF length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the program a name of up to 80 characters.';
  END IF;
  v_notes := nullif(btrim(coalesce(p_notes, '')), '');
  IF length(coalesce(v_notes, '')) > 2000 THEN
    RAISE EXCEPTION 'Notes can be up to 2,000 characters.';
  END IF;
  IF p_content IS NULL OR jsonb_typeof(p_content) <> 'object' THEN
    RAISE EXCEPTION 'The program is not in the right format.';
  END IF;

  SELECT coalesce(jsonb_object_agg(ts.id::text, training__session_hash(ts)), '{}'::jsonb) INTO v_before
  FROM training_sessions ts WHERE ts.client_program_id = v_cp.id;

  BEGIN
    v_content := jsonb_build_object(
      'phases', p_content->'phases',
      'cardio', p_content->'cardio',
      'habits', training__merge_habits(v_cp.content->'habits', training__habits_from_editor(p_content->'habits'),
                                       v_start, p_today));
    UPDATE client_programs
    SET name = v_name, notes = v_notes, content = v_content, start_date = v_start, updated_at = now()
    WHERE id = v_cp.id;

    v_changes := training__save_workouts(v_cp.id, p_workouts);
    PERFORM training__check_client_content(v_content, v_cp.id);
    FOR w IN SELECT value FROM jsonb_array_elements(v_changes->'changed') LOOP
      PERFORM training__refresh_sessions((w->>'id')::uuid, w->>'name', w->>'instructions', w->'blocks', p_today);
    END LOOP;
    PERFORM training__rebuild_schedule(v_cp.id, v_cp.content, v_cp.start_date, v_cp.end_date, p_today);

    -- A tick from today on, on a habit whose days just changed, moves to the
    -- habit's new copy (the copy is what's due from today).
    UPDATE habit_logs hl SET habit_key = training__split_key(hl.habit_key, p_today)
    WHERE hl.client_program_id = v_cp.id AND hl.log_date >= p_today
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_content->'habits') h
                  WHERE h.value->>'key' = training__split_key(hl.habit_key, p_today)::text)
      AND NOT EXISTS (SELECT 1 FROM habit_logs x
                      WHERE x.client_program_id = hl.client_program_id AND x.log_date = hl.log_date
                        AND x.habit_key = training__split_key(hl.habit_key, p_today));
    -- A tick on a habit taken out before it began goes with it.
    DELETE FROM habit_logs hl
    WHERE hl.client_program_id = v_cp.id
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_content->'habits') h
                      WHERE h.value->>'key' = hl.habit_key::text);

    SELECT (count(*) FILTER (WHERE a.id IS NULL))::int,
           (count(*) FILTER (WHERE a.id IS NOT NULL AND a.client_program_id IS DISTINCT FROM v_cp.id))::int,
           (count(*) FILTER (WHERE a.client_program_id = v_cp.id AND a.h <> b.h))::int,
           (count(*) FILTER (WHERE a.client_program_id = v_cp.id AND a.h = b.h AND a.origin <> 'client'
                               AND a.status <> 'done' AND greatest(a.session_date, a.planned_date) >= p_today))::int
    INTO v_removed, v_unlinked, v_refreshed, v_kept
    FROM jsonb_each_text(v_before) AS b(id, h)
    LEFT JOIN LATERAL (
      SELECT ts.id, ts.client_program_id, ts.origin, ts.status, ts.session_date, ts.planned_date,
             training__session_hash(ts) AS h
      FROM training_sessions ts WHERE ts.id = b.id::uuid
    ) a ON true;
    SELECT count(*)::int INTO v_added
    FROM training_sessions ts
    WHERE ts.client_program_id = v_cp.id AND NOT (v_before ? ts.id::text);
    SELECT cp.end_date, cp.updated_at INTO v_end, v_updated FROM client_programs cp WHERE cp.id = v_cp.id;

    IF p_dry_run THEN
      RAISE EXCEPTION 'dry run' USING ERRCODE = 'TRDRY';
    END IF;
  EXCEPTION WHEN SQLSTATE 'TRDRY' THEN
    RETURN jsonb_build_object('kept', v_kept, 'refreshed', v_refreshed, 'added', v_added,
                              'removed', v_removed, 'unlinked', v_unlinked, 'end_date', v_end);
  END;

  RETURN jsonb_build_object('client_program_id', v_cp.id, 'kept', v_kept, 'refreshed', v_refreshed,
                            'added', v_added, 'removed', v_removed, 'unlinked', v_unlinked,
                            'end_date', v_end, 'updated_at', v_updated);
END $$;

-- Turn a client's program into a new library program (a template), with a
-- name the coach picks: its scheduled workouts are copied into the library,
-- and its running habits come without dates. The client's copy stays as it
-- is, and the client's notes stay with the client.
CREATE FUNCTION public.training_save_program_as_template(p_program_id uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_map jsonb := '{}'::jsonb;
  r record;
  v_wid uuid;
  v_content jsonb;
  v_pid uuid;
BEGIN
  SELECT * INTO v_cp FROM client_programs WHERE id = p_program_id;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT is_staff_for(v_cp.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  IF length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the program a name of up to 80 characters.';
  END IF;
  PERFORM training__lock(v_cp.user_id);
  SELECT * INTO v_cp FROM client_programs WHERE id = p_program_id;

  FOR r IN
    SELECT cw.id, cw.name, cw.instructions, cw.blocks
    FROM client_workouts cw
    WHERE cw.client_program_id = v_cp.id
      AND cw.id IN (SELECT (d.value #>> '{}')::uuid
                    FROM jsonb_array_elements(v_cp.content->'phases') ph
                    CROSS JOIN LATERAL jsonb_array_elements(ph.value->'days') d
                    WHERE jsonb_typeof(d.value) = 'string')
    ORDER BY cw.created_at, cw.id
  LOOP
    INSERT INTO workouts (name, instructions, blocks, created_by)
    VALUES (r.name, r.instructions, training__coach_blocks(r.blocks), auth.uid())
    RETURNING id INTO v_wid;
    v_map := v_map || jsonb_build_object(r.id::text, v_wid::text);
  END LOOP;

  v_content := training__remap_days(
    jsonb_build_object('phases', v_cp.content->'phases', 'cardio', v_cp.content->'cardio'), v_map)
    || jsonb_build_object('habits', (
         SELECT coalesce(jsonb_agg(jsonb_build_object(
                  'key', h.value->>'key', 'name', h.value->>'name', 'days', h.value->'days') ORDER BY h.ord), '[]'::jsonb)
         FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_cp.content->'habits') = 'array'
                                        THEN v_cp.content->'habits' ELSE '[]'::jsonb END)
              WITH ORDINALITY AS h(value, ord)
         WHERE h.value->>'until' IS NULL));

  INSERT INTO programs (name, notes, content, created_by)
  VALUES (v_name, NULL, v_content, auth.uid())
  RETURNING id INTO v_pid;

  RETURN jsonb_build_object('program_id', v_pid,
                            'workouts', (SELECT count(*)::int FROM jsonb_object_keys(v_map)));
END $$;

-- ============================================
-- ADDING A WORKOUT TO A DAY (client or staff)
-- ============================================

-- p_source is one of:
--   { client_workout_id }  one of that client's own workouts (their program's
--                          or one they saved)
--   { workout_id }         a library workout (staff only)
--   { draft: { name, instructions, blocks } }  built on the spot (staff only)
--   { blank: true }        an empty workout named "Workout"
-- The client adds to their own days from 6 days ago (a workout they forgot to
-- log) to 2 months ahead (origin client). Staff add from today to 2 months
-- ahead (origin coach). It joins the program running on that day, if any.
-- Returns the workout as training_get_session does.
CREATE FUNCTION public.training_add_workout_to_day(p_user_id uuid, p_date date, p_source jsonb, p_today date)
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
    v_origin := CASE WHEN v_self THEN 'client' ELSE 'coach' END;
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

  SELECT * INTO v_cp FROM client_programs
  WHERE user_id = p_user_id AND end_date >= start_date AND start_date <= p_date AND end_date >= p_date
  ORDER BY start_date DESC, created_at DESC
  LIMIT 1;

  INSERT INTO training_sessions (user_id, client_program_id, client_workout_id, workout_id, origin, name,
                                 instructions, blocks, planned_date, session_date, week_number)
  VALUES (p_user_id, v_cp.id, v_cw_id, v_workout_id, v_origin, v_name, v_instructions, v_blocks,
          p_date, p_date, CASE WHEN v_cp.id IS NOT NULL THEN (p_date - v_cp.start_date) / 7 + 1 END)
  RETURNING * INTO v_s;
  RETURN training__session_json(v_s);
END $$;

-- ============================================
-- STAFF: CHANGING ONE WORKOUT ON THE CALENDAR
-- ============================================

-- Change one planned workout ('one'), or the program's workout it came from
-- and every upcoming day that still matches it ('upcoming'). Workouts with
-- logged sets are never changed; exercises the client added stay (an older
-- builder drops their marks, so they are put back by exercise key). Returns
-- how many days changed.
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
    IF v_s.client_program_id IS NULL OR v_cw.id IS NULL OR v_cw.client_program_id IS NULL THEN
      RAISE EXCEPTION 'This workout is not part of a program, so there is nothing upcoming to change.';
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

-- Put one library workout on a client's calendar (staff). Kept for older
-- copies of the app; training_add_workout_to_day does the work.
CREATE OR REPLACE FUNCTION public.training_add_session(p_user_id uuid, p_date date, p_workout_id uuid, p_today date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS NULL OR NOT is_staff_for(p_user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  RETURN (training_add_workout_to_day(p_user_id, p_date, jsonb_build_object('workout_id', p_workout_id), p_today)->>'id')::uuid;
END $$;

-- Take a not-started workout off a client's calendar entirely: staff for any
-- workout, the client for the ones they added themself.
CREATE OR REPLACE FUNCTION public.training_delete_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF auth.uid() IS NULL
     OR NOT (is_staff_for(v_s.user_id) OR (v_s.user_id = auth.uid() AND v_s.origin = 'client')) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    RAISE EXCEPTION 'This workout has logged sets, so it stays.';
  END IF;
  DELETE FROM training_sessions WHERE id = v_s.id;
END $$;

-- ============================================
-- STAFF: ENDING A PROGRAM
-- ============================================

-- End a program today: its not-started workouts from today on come off (the
-- ones the client added stay on their days, no longer part of the program).
-- A program that hadn't begun and has nothing left goes away completely; one
-- with history (workouts or habit ticks) keeps it and simply stops.
CREATE OR REPLACE FUNCTION public.training_end_program(p_client_program_id uuid, p_today date, p_dry_run boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_removes int;
  v_end date;
BEGIN
  SELECT * INTO v_cp FROM client_programs WHERE id = p_client_program_id;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT is_staff_for(v_cp.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);

  IF p_dry_run THEN
    SELECT count(*)::int INTO v_removes
    FROM training_sessions ts
    WHERE ts.client_program_id = v_cp.id AND ts.origin <> 'client' AND ts.session_date >= p_today
      AND ts.status IN ('planned', 'removed')
      AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
    RETURN jsonb_build_object('removes', v_removes);
  END IF;

  PERFORM training__lock(v_cp.user_id);
  SELECT * INTO v_cp FROM client_programs WHERE id = p_client_program_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('removed', 0, 'deleted', true);
  END IF;

  UPDATE training_sessions ts
  SET client_program_id = NULL, week_number = NULL, updated_at = now()
  WHERE ts.client_program_id = v_cp.id AND ts.origin = 'client' AND ts.session_date >= p_today
    AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
  DELETE FROM training_sessions ts
  WHERE ts.client_program_id = v_cp.id AND ts.origin <> 'client' AND ts.session_date >= p_today
    AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
  GET DIAGNOSTICS v_removes = ROW_COUNT;

  IF v_cp.start_date >= p_today
     AND NOT EXISTS (SELECT 1 FROM training_sessions ts WHERE ts.client_program_id = v_cp.id AND ts.origin <> 'client')
     AND NOT EXISTS (SELECT 1 FROM habit_logs hl WHERE hl.client_program_id = v_cp.id) THEN
    DELETE FROM client_programs WHERE id = v_cp.id;
    RETURN jsonb_build_object('removed', v_removes, 'deleted', true);
  END IF;

  v_end := CASE WHEN EXISTS (SELECT 1 FROM training_sessions ts
                             WHERE ts.client_program_id = v_cp.id AND ts.session_date >= p_today)
                  OR EXISTS (SELECT 1 FROM habit_logs hl
                             WHERE hl.client_program_id = v_cp.id AND hl.log_date >= p_today)
                THEN p_today ELSE p_today - 1 END;
  UPDATE client_programs SET end_date = LEAST(end_date, v_end), updated_at = now() WHERE id = v_cp.id;
  RETURN jsonb_build_object('removed', v_removes, 'deleted', false);
END $$;

-- ============================================
-- CLIENT ACTIONS (move, remove and restore also work for their staff)
-- ============================================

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
  IF v_s.status <> 'planned' THEN
    RAISE EXCEPTION 'Only planned workouts can be moved.';
  END IF;
  IF EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    RAISE EXCEPTION 'This workout has logged sets, so it stays on its day.';
  END IF;
  IF p_new_date IS NULL OR p_new_date < p_today OR p_new_date > p_today + 62 THEN
    RAISE EXCEPTION 'Pick a day from today onwards.';
  END IF;
  UPDATE training_sessions SET session_date = p_new_date, updated_at = now() WHERE id = v_s.id;
END $$;

CREATE OR REPLACE FUNCTION public.training_remove_session(p_session_id uuid)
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
  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF v_s.status <> 'planned' THEN
    RAISE EXCEPTION 'Only planned workouts can be removed.';
  END IF;
  IF EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    RAISE EXCEPTION 'This workout has logged sets, so it stays.';
  END IF;
  UPDATE training_sessions
  SET status = 'removed', removed_by = auth.uid(), removed_at = now(), updated_at = now()
  WHERE id = v_s.id;
END $$;

CREATE OR REPLACE FUNCTION public.training_restore_session(p_session_id uuid)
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
  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF v_s.status <> 'removed' THEN
    RETURN;
  END IF;
  UPDATE training_sessions
  SET status = 'planned', removed_by = NULL, removed_at = NULL, updated_at = now()
  WHERE id = v_s.id;
END $$;

-- Save one set (insert or change). Only the client logs their own sets.
CREATE OR REPLACE FUNCTION public.training_log_set(
  p_session_id uuid, p_block_key text, p_set_index int,
  p_reps int, p_weight_kg numeric, p_seconds int, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_block jsonb;
  v_kind text;
  v_row training_sets%ROWTYPE;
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
  IF v_s.session_date > p_today THEN
    RAISE EXCEPTION 'This workout is on a later day. Move it to today first.';
  END IF;

  SELECT b.value INTO v_block
  FROM jsonb_array_elements(v_s.blocks) b
  WHERE b.value->>'key' = p_block_key
  LIMIT 1;
  IF v_block IS NULL THEN
    RAISE EXCEPTION 'Your coach just changed this workout. Close it and open it again.';
  END IF;
  IF p_set_index IS NULL OR p_set_index < 0 OR p_set_index > 49 THEN
    RAISE EXCEPTION 'That set number is out of range.';
  END IF;

  v_kind := v_block->>'kind';
  IF v_kind = 'time' THEN
    IF p_seconds IS NULL OR p_seconds < 1 OR p_seconds > 86400 THEN
      RAISE EXCEPTION 'Enter the seconds for this set.';
    END IF;
    p_reps := NULL;
    p_weight_kg := NULL;
  ELSE
    IF p_reps IS NULL OR p_reps < 0 OR p_reps > 1000 THEN
      RAISE EXCEPTION 'Enter the reps for this set.';
    END IF;
    p_seconds := NULL;
    IF v_kind = 'reps' THEN
      p_weight_kg := NULL;
    ELSIF p_weight_kg IS NOT NULL AND (p_weight_kg < 0 OR p_weight_kg > 1000) THEN
      RAISE EXCEPTION 'Enter a weight from 0 to 1000 kg.';
    END IF;
  END IF;

  INSERT INTO training_sets (session_id, user_id, block_key, exercise_id, set_index,
                             reps, weight_kg, seconds, performed_date)
  VALUES (v_s.id, v_s.user_id, p_block_key, (v_block->>'exercise_id')::uuid, p_set_index,
          p_reps, round(p_weight_kg, 2), p_seconds, v_s.session_date)
  ON CONFLICT (session_id, block_key, set_index) DO UPDATE
    SET reps = EXCLUDED.reps, weight_kg = EXCLUDED.weight_kg, seconds = EXCLUDED.seconds,
        performed_date = EXCLUDED.performed_date, logged_at = now()
  RETURNING * INTO v_row;

  UPDATE training_sessions
  SET started_at = coalesce(started_at, now()), updated_at = now()
  WHERE id = v_s.id;

  RETURN jsonb_build_object(
    'block_key', v_row.block_key, 'set_index', v_row.set_index, 'exercise_id', v_row.exercise_id,
    'reps', v_row.reps, 'weight_kg', v_row.weight_kg, 'seconds', v_row.seconds);
END $$;

CREATE OR REPLACE FUNCTION public.training_clear_set(p_session_id uuid, p_block_key text, p_set_index int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  DELETE FROM training_sets t
  WHERE t.session_id = v_s.id AND t.block_key = p_block_key AND t.set_index = p_set_index;
  IF NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    UPDATE training_sessions
    SET status = CASE WHEN status = 'done' THEN 'planned' ELSE status END,
        started_at = NULL, completed_at = NULL, updated_at = now()
    WHERE id = v_s.id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.training_finish_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  IF v_s.status = 'removed' THEN
    RAISE EXCEPTION 'This workout was removed. Restore it first.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    RAISE EXCEPTION 'Tick at least one set before finishing.';
  END IF;
  UPDATE training_sessions
  SET status = 'done', completed_at = coalesce(completed_at, now()), updated_at = now()
  WHERE id = v_s.id;
END $$;

-- Add one exercise from the library to the client's own workout (theirs or
-- their coach's): 3 empty sets, at the end, marked as added by the client.
-- Returns the workout as training_get_session does (with "last time").
CREATE FUNCTION public.training_add_exercise(p_session_id uuid, p_exercise_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_e exercises%ROWTYPE;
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
  SELECT * INTO v_e FROM exercises WHERE id = p_exercise_id AND archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That exercise is no longer in the library.';
  END IF;
  IF jsonb_array_length(v_s.blocks) >= 30 THEN
    RAISE EXCEPTION 'A workout can hold up to 30 exercises.';
  END IF;
  UPDATE training_sessions
  SET blocks = blocks || jsonb_build_array(jsonb_build_object(
        'key', gen_random_uuid()::text, 'exercise_id', v_e.id, 'name', v_e.name, 'kind', v_e.kind,
        'notes', NULL, 'tempo', NULL, 'sets', '[{}, {}, {}]'::jsonb, 'added_by_client', true)),
      updated_at = now()
  WHERE id = v_s.id
  RETURNING * INTO v_s;
  RETURN training__session_json(v_s);
END $$;

-- Remove an exercise with no ticked sets: in a workout the client added, any
-- exercise; in their coach's workouts, only the ones the client added.
CREATE FUNCTION public.training_remove_exercise(p_session_id uuid, p_block_key text)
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
  IF v_s.origin <> 'client' AND v_block->'added_by_client' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'Only exercises you added can be removed.';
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

-- Rename a workout the client added.
CREATE FUNCTION public.training_rename_session(p_session_id uuid, p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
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
  IF v_s.origin <> 'client' THEN
    RAISE EXCEPTION 'Only workouts you added can be renamed.';
  END IF;
  IF length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the workout a name of up to 80 characters.';
  END IF;
  UPDATE training_sessions SET name = v_name, updated_at = now() WHERE id = v_s.id;
END $$;

-- Save one of the client's workouts to "Saved by you": the exercises and
-- their targets (the coach's, if any), never the numbers lifted. Up to 30.
-- Returns the saved workout.
CREATE FUNCTION public.training_save_my_workout(p_session_id uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_blocks jsonb;
  v_cw client_workouts%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF auth.uid() IS NULL OR v_s.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__lock(v_s.user_id);
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Give the workout a name of up to 80 characters.';
  END IF;
  SELECT coalesce(jsonb_agg(b.value - 'added_by_client' ORDER BY b.ord), '[]'::jsonb) INTO v_blocks
  FROM jsonb_array_elements(v_s.blocks) WITH ORDINALITY AS b(value, ord);
  IF jsonb_array_length(v_blocks) = 0 THEN
    RAISE EXCEPTION 'Add at least one exercise before saving.';
  END IF;
  PERFORM training__check_blocks(v_blocks);
  IF (SELECT count(*) FROM client_workouts cw
      WHERE cw.user_id = v_s.user_id AND cw.client_program_id IS NULL) >= 30 THEN
    RAISE EXCEPTION 'You can save up to 30 workouts. Delete one first.';
  END IF;
  INSERT INTO client_workouts (user_id, client_program_id, name, instructions, blocks, source_workout_id, created_by)
  VALUES (v_s.user_id, NULL, v_name, v_s.instructions, v_blocks,
          (SELECT w.id FROM workouts w WHERE w.id = v_s.workout_id), auth.uid())
  RETURNING * INTO v_cw;
  RETURN to_jsonb(v_cw);
END $$;

-- Delete one of the client's saved workouts (never a program's workout).
CREATE FUNCTION public.training_delete_my_workout(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cw client_workouts%ROWTYPE;
BEGIN
  SELECT * INTO v_cw FROM client_workouts WHERE id = p_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF auth.uid() IS NULL OR v_cw.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  IF v_cw.client_program_id IS NOT NULL THEN
    RAISE EXCEPTION 'Only workouts you saved can be deleted here.';
  END IF;
  PERFORM training__lock(v_cw.user_id);
  DELETE FROM client_workouts WHERE id = v_cw.id AND client_program_id IS NULL;
END $$;

-- ============================================
-- HABITS: TICKING
-- ============================================

-- Tick (p_done true) or untick one habit on one day. Only the client, on
-- their own program, for today and the 6 days before, on a day inside the
-- program when the habit is due.
CREATE FUNCTION public.training_tick_habit(
  p_program_id uuid, p_habit_key uuid, p_date date, p_done boolean, p_today date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_habit jsonb;
BEGIN
  SELECT * INTO v_cp FROM client_programs WHERE id = p_program_id;
  IF NOT FOUND OR auth.uid() IS NULL OR v_cp.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  IF p_done IS NULL OR p_habit_key IS NULL THEN
    RAISE EXCEPTION 'Pick a habit to tick.';
  END IF;
  IF p_date IS NULL OR p_date > p_today OR p_date < p_today - 6 THEN
    RAISE EXCEPTION 'You can tick habits for today and the 6 days before.';
  END IF;
  PERFORM training__lock(v_cp.user_id);
  SELECT * INTO v_cp FROM client_programs WHERE id = p_program_id;
  IF NOT FOUND OR v_cp.end_date < v_cp.start_date OR p_date < v_cp.start_date OR p_date > v_cp.end_date THEN
    RAISE EXCEPTION 'That day isn''t part of this program.';
  END IF;
  SELECT h.value INTO v_habit
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_cp.content->'habits') = 'array'
                                 THEN v_cp.content->'habits' ELSE '[]'::jsonb END) h
  WHERE lower(h.value->>'key') = p_habit_key::text
  LIMIT 1;
  IF v_habit IS NULL THEN
    RAISE EXCEPTION 'This habit is no longer in your program. Refresh to see the latest.';
  END IF;
  IF NOT (v_habit->'days' @> to_jsonb(extract(isodow FROM p_date)::int))
     OR p_date < coalesce((v_habit->>'from')::date, v_cp.start_date)
     OR (v_habit->>'until' IS NOT NULL AND p_date >= (v_habit->>'until')::date) THEN
    RAISE EXCEPTION 'This habit isn''t due on that day.';
  END IF;
  IF p_done THEN
    INSERT INTO habit_logs (user_id, client_program_id, habit_key, log_date)
    VALUES (v_cp.user_id, v_cp.id, p_habit_key, p_date)
    ON CONFLICT (client_program_id, habit_key, log_date) DO NOTHING;
  ELSE
    DELETE FROM habit_logs
    WHERE client_program_id = v_cp.id AND habit_key = p_habit_key AND log_date = p_date;
  END IF;
END $$;

-- ============================================
-- CONVERTING EXISTING CLIENT PROGRAMS
-- ============================================

-- Every client program gets its own copy of each library workout its days
-- use; its days and its workouts on the calendar point at the copies. A copy
-- comes from the library workout, or (if that is gone) from the program's
-- latest workout made from it. Logged sets are untouched. Then every workout
-- on a calendar gets its origin: 'schedule' when the program's schedule put
-- it there (it has a phase), 'coach' otherwise.
DO $$
DECLARE
  v_cp record;
  v_wid uuid;
  v_new uuid;
  v_map jsonb;
  v_name text;
  v_instructions text;
  v_blocks jsonb;
BEGIN
  FOR v_cp IN SELECT * FROM public.client_programs ORDER BY created_at, id LOOP
    v_map := '{}'::jsonb;
    FOR v_wid IN
      SELECT DISTINCT (d.value #>> '{}')::uuid
      FROM jsonb_array_elements(v_cp.content->'phases') ph
      CROSS JOIN LATERAL jsonb_array_elements(ph.value->'days') d
      WHERE jsonb_typeof(d.value) = 'string'
    LOOP
      v_name := NULL;
      SELECT w.name, w.instructions, w.blocks INTO v_name, v_instructions, v_blocks
      FROM public.workouts w WHERE w.id = v_wid;
      IF v_name IS NULL THEN
        SELECT ts.name, ts.instructions, ts.blocks INTO v_name, v_instructions, v_blocks
        FROM public.training_sessions ts
        WHERE ts.client_program_id = v_cp.id AND ts.workout_id = v_wid
        ORDER BY ts.planned_date DESC
        LIMIT 1;
      END IF;
      IF v_name IS NULL THEN
        RAISE EXCEPTION 'Program % uses workout %, which no longer exists. Convert it by hand.', v_cp.id, v_wid;
      END IF;
      INSERT INTO public.client_workouts (user_id, client_program_id, name, instructions, blocks,
                                          source_workout_id, created_by)
      VALUES (v_cp.user_id, v_cp.id, v_name, v_instructions, v_blocks,
              (SELECT w.id FROM public.workouts w WHERE w.id = v_wid), v_cp.assigned_by)
      RETURNING id INTO v_new;
      v_map := v_map || jsonb_build_object(v_wid::text, v_new::text);
      UPDATE public.training_sessions SET client_workout_id = v_new
      WHERE client_program_id = v_cp.id AND workout_id = v_wid;
    END LOOP;
    UPDATE public.client_programs
    SET content = public.training__remap_days(content, v_map) - 'names'
    WHERE id = v_cp.id;
  END LOOP;

  UPDATE public.training_sessions
  SET origin = CASE WHEN phase_index IS NOT NULL THEN 'schedule' ELSE 'coach' END
  WHERE origin IS NULL;
END $$;

ALTER TABLE public.training_sessions ALTER COLUMN origin SET NOT NULL;

-- One scheduled workout per program per planned day.
CREATE UNIQUE INDEX training_sessions_schedule_day_key
  ON public.training_sessions (client_program_id, planned_date) WHERE origin = 'schedule';

-- ============================================
-- ACCESS RULES
-- ============================================

-- The client reads their own, staff read their clients'. Writes go through
-- the functions above.
ALTER TABLE public.client_workouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own client workouts" ON public.client_workouts
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' workouts" ON public.client_workouts
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));

CREATE POLICY "Users read own habit ticks" ON public.habit_logs
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' habit ticks" ON public.habit_logs
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));

REVOKE ALL ON public.client_workouts, public.habit_logs FROM anon, authenticated;
GRANT SELECT ON public.client_workouts, public.habit_logs TO authenticated;

-- Internal helpers: not callable from the app. (Changed functions keep the
-- grants they already had.)
REVOKE ALL ON FUNCTION public.training__lock(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__coach_blocks(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__client_blocks(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__split_key(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__remap_days(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__session_hash(public.training_sessions) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__check_habits(jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__check_client_content(jsonb, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__habits_from_editor(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__merge_habits(jsonb, jsonb, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__make_room(uuid, date, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__save_workouts(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__refresh_sessions(uuid, text, text, jsonb, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__rebuild_schedule(uuid, jsonb, date, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__create_program(uuid, uuid, text, text, date, jsonb, jsonb, date) FROM PUBLIC, anon, authenticated;

-- New app-facing functions: signed-in users only (each checks the caller).
REVOKE ALL ON FUNCTION public.training_save_client_program(uuid, uuid, text, text, date, jsonb, jsonb, timestamptz, date, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_save_program_as_template(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_add_workout_to_day(uuid, date, jsonb, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_add_exercise(uuid, uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_remove_exercise(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_rename_session(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_save_my_workout(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_delete_my_workout(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_tick_habit(uuid, uuid, date, boolean, date) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.training_save_client_program(uuid, uuid, text, text, date, jsonb, jsonb, timestamptz, date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_save_program_as_template(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_add_workout_to_day(uuid, date, jsonb, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_add_exercise(uuid, uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_remove_exercise(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_rename_session(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_save_my_workout(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_delete_my_workout(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_tick_habit(uuid, uuid, date, boolean, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
