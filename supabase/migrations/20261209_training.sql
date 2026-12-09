-- Training: exercise library, saved workouts, programs, programs assigned to
-- clients, the scheduled workouts that come from them, every logged set, and a
-- one-number cardio habit. Additive only: no existing table, policy or
-- function changes.
--
-- A workout (workouts.blocks, copied into training_sessions.blocks):
--   [{ key, exercise_id, name, kind, notes, tempo: {up, top, down, bottom} | null,
--      sets: [{ reps_min, reps_max, weight_kg, seconds }] }]
--   key   stable id of the exercise inside the workout; logged sets point at it,
--         so reordering or editing a workout never relabels history.
--   kind  weight_reps | reps | time, copied from the exercise (which never
--         changes kind once created).
--   tempo seconds for the lift (up), the pause at the top, the lowering (down)
--         and the pause at the bottom, in that order. up may be "X" (explosive).
--
-- A program (programs.content, copied into client_programs.content):
--   { phases: [{ name, weeks, days: [7 x workout_id | null, Monday first] }],
--     cardio: { minutes, days: [ISO weekday 1-7] } | null }
--   Week k of an assigned program is the 7 days from start_date + 7(k-1), and
--   phases run back to back, so each chosen weekday comes up exactly once a
--   week: Tue/Wed/Sat/Sun for 8 weeks is always 32 workouts.
--
-- Assigned programs and sessions are copies: editing the library later only
-- affects future assignments.
--
-- Clients never write these tables directly (cardio_logs aside). Everything
-- goes through the SECURITY DEFINER functions below, which check the caller
-- and keep the rules: only planned workouts with nothing logged can move or be
-- removed, a set must point at an exercise in that workout, and so on.

-- ============================================
-- TABLES
-- ============================================

CREATE TABLE public.exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('weight_reps', 'reps', 'time')),
  body_part text NOT NULL CHECK (body_part IN ('Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Glutes', 'Core', 'Full body')),
  equipment text CHECK (equipment IN ('Barbell', 'Dumbbell', 'Cable', 'Machine', 'Bodyweight', 'Kettlebell', 'Band', 'Other')),
  instructions text CHECK (instructions IS NULL OR char_length(instructions) <= 2000),
  is_builtin boolean NOT NULL DEFAULT false,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- One active exercise per name (names are trimmed and single-spaced on save).
CREATE UNIQUE INDEX exercises_active_name_key ON public.exercises (lower(name)) WHERE archived_at IS NULL;

CREATE TABLE public.workouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  instructions text CHECK (instructions IS NULL OR char_length(instructions) <= 2000),
  blocks jsonb NOT NULL,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  notes text CHECK (notes IS NULL OR char_length(notes) <= 2000),
  content jsonb NOT NULL,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A program given to one client. end_date is the last day; ending or
-- replacing a program early pulls it in (end_date < start_date = cancelled
-- before it began). "Current" is simply start_date <= today <= end_date.
CREATE TABLE public.client_programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  program_id uuid REFERENCES public.programs(id) ON DELETE SET NULL,
  name text NOT NULL,
  notes text,
  content jsonb NOT NULL,
  start_date date NOT NULL,
  end_date date NOT NULL,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX client_programs_user_idx ON public.client_programs (user_id, start_date);

-- One scheduled workout. planned_date is where the program put it,
-- session_date is where it is now (clients can move it). status 'removed' is a
-- client removal (undoable, shown to the coach); staff deletions delete.
CREATE TABLE public.training_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_program_id uuid REFERENCES public.client_programs(id) ON DELETE SET NULL,
  workout_id uuid REFERENCES public.workouts(id) ON DELETE SET NULL,
  name text NOT NULL,
  instructions text,
  blocks jsonb NOT NULL CHECK (jsonb_typeof(blocks) = 'array'),
  planned_date date NOT NULL,
  session_date date NOT NULL,
  week_number int,
  phase_index int,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'removed')),
  removed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  removed_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX training_sessions_user_date_idx ON public.training_sessions (user_id, session_date);
CREATE INDEX training_sessions_date_idx ON public.training_sessions (session_date);
CREATE INDEX training_sessions_program_idx ON public.training_sessions (client_program_id);

-- One logged set. performed_date is the workout's day when logged (a workout
-- with sets can't move, so it stays true).
CREATE TABLE public.training_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.training_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  block_key text NOT NULL,
  exercise_id uuid NOT NULL REFERENCES public.exercises(id) ON DELETE RESTRICT,
  set_index int NOT NULL CHECK (set_index BETWEEN 0 AND 49),
  reps int CHECK (reps BETWEEN 0 AND 1000),
  weight_kg numeric(6,2) CHECK (weight_kg BETWEEN 0 AND 1000),
  seconds int CHECK (seconds BETWEEN 0 AND 86400),
  performed_date date NOT NULL,
  logged_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (session_id, block_key, set_index)
);
-- "Last time" and progress: newest sets for one client and exercise.
CREATE INDEX training_sets_history_idx ON public.training_sets (user_id, exercise_id, performed_date DESC, logged_at DESC);

CREATE TABLE public.cardio_logs (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  log_date date NOT NULL,
  minutes int NOT NULL CHECK (minutes BETWEEN 1 AND 600),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, log_date)
);
CREATE INDEX cardio_logs_date_idx ON public.cardio_logs (log_date);

CREATE TRIGGER cardio_logs_updated_at
  BEFORE UPDATE ON public.cardio_logs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================
-- VALIDATION HELPERS (internal)
-- ============================================

-- The app sends its own "today" (local date, 3 AM rule). Accept anything a
-- real time zone can produce.
CREATE FUNCTION public.training__check_today(p_today date)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
BEGIN
  IF p_today IS NULL OR p_today < current_date - 2 OR p_today > current_date + 1 THEN
    RAISE EXCEPTION 'Your device date looks off. Check the date on your phone and try again.';
  END IF;
END $$;

CREATE FUNCTION public.training__num_ok(v jsonb, lo numeric, hi numeric, int_only boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE n numeric;
BEGIN
  IF v IS NULL OR jsonb_typeof(v) = 'null' THEN RETURN true; END IF;
  IF jsonb_typeof(v) <> 'number' THEN RETURN false; END IF;
  n := (v #>> '{}')::numeric;
  RETURN n BETWEEN lo AND hi AND (NOT int_only OR n = trunc(n));
END $$;

CREATE FUNCTION public.training__tempo_ok(v jsonb, allow_x boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE n numeric;
BEGIN
  IF v IS NULL THEN RETURN false; END IF;
  IF jsonb_typeof(v) = 'string' THEN RETURN allow_x AND upper(v #>> '{}') = 'X'; END IF;
  IF jsonb_typeof(v) <> 'number' THEN RETURN false; END IF;
  n := (v #>> '{}')::numeric;
  RETURN n BETWEEN 0 AND 20 AND n = trunc(n);
END $$;

CREATE FUNCTION public.training__check_blocks(p_blocks jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  b jsonb;
  s jsonb;
  t jsonb;
  v_keys text[] := '{}';
  v_key text;
  v_kind text;
  v_rmin numeric;
  v_rmax numeric;
BEGIN
  IF p_blocks IS NULL OR jsonb_typeof(p_blocks) <> 'array' THEN
    RAISE EXCEPTION 'A workout needs a list of exercises.';
  END IF;
  IF jsonb_array_length(p_blocks) = 0 THEN
    RAISE EXCEPTION 'Add at least one exercise.';
  END IF;
  IF jsonb_array_length(p_blocks) > 30 THEN
    RAISE EXCEPTION 'A workout can hold up to 30 exercises.';
  END IF;

  FOR b IN SELECT value FROM jsonb_array_elements(p_blocks) LOOP
    IF jsonb_typeof(b) <> 'object' THEN
      RAISE EXCEPTION 'One of the exercises is not in the right format.';
    END IF;

    v_key := b->>'key';
    IF v_key IS NULL OR length(v_key) < 1 OR length(v_key) > 64 OR v_key = ANY (v_keys) THEN
      RAISE EXCEPTION 'One of the exercises is not in the right format.';
    END IF;
    v_keys := array_append(v_keys, v_key);

    IF coalesce(b->>'exercise_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'One of the exercises is not in the right format.';
    END IF;
    SELECT e.kind INTO v_kind FROM exercises e WHERE e.id = (b->>'exercise_id')::uuid;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'One of the exercises is no longer in the library.';
    END IF;
    IF (b->>'kind') IS DISTINCT FROM v_kind THEN
      RAISE EXCEPTION 'One of the exercises is not in the right format.';
    END IF;

    IF jsonb_typeof(b->'name') IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'One of the exercises is missing its name.';
    END IF;
    IF length(btrim(b->>'name')) NOT BETWEEN 1 AND 80 THEN
      RAISE EXCEPTION 'One of the exercises is missing its name.';
    END IF;

    IF b ? 'notes' AND jsonb_typeof(b->'notes') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'One of the exercises is not in the right format.';
    END IF;
    IF length(coalesce(b->>'notes', '')) > 500 THEN
      RAISE EXCEPTION 'Exercise notes can be up to 500 characters.';
    END IF;

    t := b->'tempo';
    IF t IS NOT NULL AND jsonb_typeof(t) <> 'null' THEN
      IF jsonb_typeof(t) <> 'object'
         OR NOT training__tempo_ok(t->'up', true)
         OR NOT training__tempo_ok(t->'top', false)
         OR NOT training__tempo_ok(t->'down', false)
         OR NOT training__tempo_ok(t->'bottom', false) THEN
        RAISE EXCEPTION 'Tempo takes whole seconds from 0 to 20 for each part, or X for an explosive lift.';
      END IF;
    END IF;

    IF jsonb_typeof(b->'sets') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Each exercise needs 1 to 20 sets.';
    END IF;
    IF jsonb_array_length(b->'sets') NOT BETWEEN 1 AND 20 THEN
      RAISE EXCEPTION 'Each exercise needs 1 to 20 sets.';
    END IF;

    FOR s IN SELECT value FROM jsonb_array_elements(b->'sets') LOOP
      IF jsonb_typeof(s) <> 'object'
         OR NOT training__num_ok(s->'reps_min', 0, 1000, true)
         OR NOT training__num_ok(s->'reps_max', 0, 1000, true)
         OR NOT training__num_ok(s->'weight_kg', 0, 1000, false)
         OR NOT training__num_ok(s->'seconds', 0, 86400, true) THEN
        RAISE EXCEPTION 'A set target is out of range.';
      END IF;
      v_rmin := (s->>'reps_min')::numeric;
      v_rmax := (s->>'reps_max')::numeric;
      IF v_rmin IS NOT NULL AND v_rmax IS NOT NULL AND v_rmax < v_rmin THEN
        RAISE EXCEPTION 'A rep range goes from the lower number to the higher one.';
      END IF;
    END LOOP;
  END LOOP;
END $$;

CREATE FUNCTION public.training__check_content(p_content jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
  ph jsonb;
  d jsonb;
  c jsonb;
  cd jsonb;
  v_weeks numeric;
  v_total int := 0;
  v_training_days int := 0;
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
      IF NOT EXISTS (SELECT 1 FROM workouts w WHERE w.id = (d #>> '{}')::uuid) THEN
        RAISE EXCEPTION 'One of the workouts in this program is no longer in the library.';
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
  ELSIF v_training_days = 0 THEN
    RAISE EXCEPTION 'Pick at least one training day, or add cardio.';
  END IF;
END $$;

-- Library rows: keep who made them and (for exercises) the kind fixed, tidy
-- names, check workout and program shapes. created_by may only go to NULL
-- (the account-deletion cascade).
CREATE FUNCTION public.training__library_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.id := OLD.id;
    NEW.created_at := OLD.created_at;
    IF NEW.created_by IS NOT NULL THEN
      NEW.created_by := OLD.created_by;
    END IF;
  END IF;
  NEW.name := btrim(regexp_replace(NEW.name, '\s+', ' ', 'g'));
  NEW.updated_at := now();

  IF TG_TABLE_NAME = 'exercises' THEN
    IF TG_OP = 'UPDATE' THEN
      NEW.kind := OLD.kind;
      NEW.is_builtin := OLD.is_builtin;
    END IF;
  ELSIF TG_TABLE_NAME = 'workouts' THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM training__check_blocks(NEW.blocks);
    ELSIF NEW.blocks IS DISTINCT FROM OLD.blocks THEN
      PERFORM training__check_blocks(NEW.blocks);
    END IF;
  ELSIF TG_TABLE_NAME = 'programs' THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM training__check_content(NEW.content);
    ELSIF NEW.content IS DISTINCT FROM OLD.content THEN
      PERFORM training__check_content(NEW.content);
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER exercises_guard BEFORE INSERT OR UPDATE ON public.exercises
  FOR EACH ROW EXECUTE FUNCTION public.training__library_guard();
CREATE TRIGGER workouts_guard BEFORE INSERT OR UPDATE ON public.workouts
  FOR EACH ROW EXECUTE FUNCTION public.training__library_guard();
CREATE TRIGGER programs_guard BEFORE INSERT OR UPDATE ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.training__library_guard();

-- Ranking for "best set": heaviest weight then most reps; most reps; longest
-- time. Arrays compare element by element.
CREATE FUNCTION public.training__score(p_kind text, p_reps int, p_weight numeric, p_seconds int)
RETURNS numeric[] LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_kind
    WHEN 'weight_reps' THEN ARRAY[coalesce(p_weight, 0), coalesce(p_reps, 0)::numeric]
    WHEN 'reps' THEN ARRAY[coalesce(p_reps, 0)::numeric, 0::numeric]
    ELSE ARRAY[coalesce(p_seconds, 0)::numeric, 0::numeric]
  END
$$;

-- Every workout day a program produces from a start date.
CREATE FUNCTION public.training__schedule(p_content jsonb, p_start date)
RETURNS TABLE (session_date date, week_number int, phase_index int, workout_id uuid)
LANGUAGE sql IMMUTABLE AS $$
  WITH phases AS (
    SELECT (ph.ord - 1)::int AS phase_index,
           ph.value AS phase,
           (ph.value->>'weeks')::int AS weeks,
           (coalesce(sum((ph.value->>'weeks')::int) OVER (ORDER BY ph.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0))::int AS weeks_before
    FROM jsonb_array_elements(p_content->'phases') WITH ORDINALITY AS ph(value, ord)
  ),
  days AS (
    SELECT p.phase_index, p.phase, g.day_offset
    FROM phases p
    CROSS JOIN LATERAL generate_series(p.weeks_before * 7, (p.weeks_before + p.weeks) * 7 - 1) AS g(day_offset)
  )
  SELECT (p_start + d.day_offset)::date,
         (d.day_offset / 7 + 1)::int,
         d.phase_index,
         (d.phase->'days'->>(extract(isodow FROM (p_start + d.day_offset))::int - 1))::uuid
  FROM days d
  WHERE d.phase->'days'->>(extract(isodow FROM (p_start + d.day_offset))::int - 1) IS NOT NULL
  ORDER BY 1
$$;

-- Creates the sessions for an assigned program (copies of the workouts).
CREATE FUNCTION public.training__create_sessions(p_client_program_id uuid)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_n int;
BEGIN
  SELECT * INTO v_cp FROM client_programs WHERE id = p_client_program_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Program not found.';
  END IF;
  INSERT INTO training_sessions (user_id, client_program_id, workout_id, name, instructions, blocks,
                                 planned_date, session_date, week_number, phase_index)
  SELECT v_cp.user_id, v_cp.id, w.id, w.name, w.instructions, w.blocks,
         sc.session_date, sc.session_date, sc.week_number, sc.phase_index
  FROM training__schedule(v_cp.content, v_cp.start_date) sc
  JOIN workouts w ON w.id = sc.workout_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

-- The client themself, or their staff (admin, or their coach).
CREATE FUNCTION public.training__can_view(p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN auth.uid() IS NOT NULL AND p_user_id IS NOT NULL
         AND (p_user_id = auth.uid() OR is_staff_for(p_user_id));
END $$;

-- One session as the app sees it: the session, its logged sets, and for each
-- exercise in it the previous time (any program, removed workouts ignored)
-- and the best set before it.
CREATE FUNCTION public.training__session_json(s public.training_sessions)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'id', s.id,
    'user_id', s.user_id,
    'client_program_id', s.client_program_id,
    'workout_id', s.workout_id,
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

CREATE FUNCTION public.training_has_training()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM client_programs WHERE user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM training_sessions WHERE user_id = auth.uid())
  )
$$;

-- Programs, sessions (with sets and history) and cardio for a date range.
CREATE FUNCTION public.training_get_range(p_user_id uuid, p_from date, p_to date)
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
               'content', cp.content, 'start_date', cp.start_date, 'end_date', cp.end_date)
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
    ), '[]'::jsonb)
  );
END $$;

CREATE FUNCTION public.training_get_session(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF NOT training__can_view(v_s.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  RETURN training__session_json(v_s);
END $$;

-- Every exercise the client has logged (plus those in their current program),
-- each with every workout's sets, oldest first.
CREATE FUNCTION public.training_progress(p_user_id uuid, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_has_cp boolean;
  v_ids jsonb := '[]'::jsonb;
  v_exercises jsonb;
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

  IF v_has_cp THEN
    SELECT coalesce(jsonb_agg(DISTINCT blk.value->>'exercise_id'), '[]'::jsonb) INTO v_ids
    FROM training_sessions ts
    CROSS JOIN LATERAL jsonb_array_elements(ts.blocks) blk
    WHERE ts.client_program_id = v_cp.id AND ts.status <> 'removed';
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

  RETURN jsonb_build_object(
    'current_program', CASE WHEN v_has_cp THEN jsonb_build_object(
      'id', v_cp.id, 'name', v_cp.name, 'start_date', v_cp.start_date, 'end_date', v_cp.end_date,
      'state', CASE WHEN v_cp.start_date > p_today THEN 'upcoming'
                    WHEN v_cp.end_date < p_today THEN 'ended'
                    ELSE 'current' END) END,
    'program_exercise_ids', v_ids,
    'exercises', v_exercises
  );
END $$;

-- The weekly grid: per client per day, how many workouts, done, with sets,
-- removed by the client, and cardio minutes. Only clients the caller coaches
-- (admins: every client).
CREATE FUNCTION public.training_week_markers(p_week_start date)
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
    SELECT ts.user_id AS uid, ts.session_date AS d, ts.status AS st,
           EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id) AS has_sets
    FROM training_sessions ts
    JOIN clients c ON c.uid = ts.user_id
    WHERE ts.session_date >= p_week_start AND ts.session_date < p_week_start + 7
  ),
  agg AS (
    SELECT ses.uid, ses.d,
           (count(*) FILTER (WHERE ses.st <> 'removed'))::int AS n_sessions,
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
-- STAFF ACTIONS
-- ============================================

-- Assign a program from p_start. Whatever the client is on that overlaps is
-- pulled in to end the day before; its not-started workouts from p_start on
-- come off. Done or started workouts always stay. p_dry_run returns the
-- preview without changing anything.
CREATE FUNCTION public.training_assign_program(
  p_user_id uuid, p_program_id uuid, p_start date, p_today date, p_dry_run boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prog programs%ROWTYPE;
  v_bad text;
  v_weeks int;
  v_end date;
  v_count int;
  v_first date;
  v_last date;
  v_overlap jsonb;
  v_removes int;
  v_names jsonb;
  v_cp_id uuid;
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

  SELECT coalesce(sum((ph.value->>'weeks')::int), 0)::int INTO v_weeks
  FROM jsonb_array_elements(v_prog.content->'phases') ph;
  v_end := p_start + v_weeks * 7 - 1;

  SELECT count(*)::int, min(sc.session_date), max(sc.session_date)
  INTO v_count, v_first, v_last
  FROM training__schedule(v_prog.content, p_start) sc;

  IF NOT p_dry_run THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('training:' || p_user_id::text, 0));
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', cp.id, 'name', cp.name, 'start_date', cp.start_date, 'end_date', cp.end_date)
         ORDER BY cp.start_date), '[]'::jsonb)
  INTO v_overlap
  FROM client_programs cp
  WHERE cp.user_id = p_user_id AND cp.end_date >= p_start AND cp.end_date >= cp.start_date;

  SELECT count(*)::int INTO v_removes
  FROM training_sessions ts
  JOIN client_programs cp ON cp.id = ts.client_program_id
  WHERE cp.user_id = p_user_id AND cp.end_date >= p_start
    AND ts.session_date >= p_start AND ts.status = 'planned'
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);

  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'sessions', v_count, 'first_date', v_first, 'last_date', v_last,
      'end_date', v_end, 'weeks', v_weeks, 'replaces', v_overlap, 'removes', v_removes);
  END IF;

  DELETE FROM training_sessions ts
  USING client_programs cp
  WHERE cp.id = ts.client_program_id AND cp.user_id = p_user_id AND cp.end_date >= p_start
    AND ts.session_date >= p_start AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);

  DELETE FROM client_programs cp
  WHERE cp.user_id = p_user_id AND cp.start_date >= p_start
    AND NOT EXISTS (SELECT 1 FROM training_sessions ts WHERE ts.client_program_id = cp.id);

  UPDATE client_programs SET end_date = p_start - 1, updated_at = now()
  WHERE user_id = p_user_id AND end_date >= p_start;

  SELECT coalesce(jsonb_object_agg(w.id::text, w.name), '{}'::jsonb) INTO v_names
  FROM workouts w
  WHERE w.id IN (
    SELECT (d.value #>> '{}')::uuid
    FROM jsonb_array_elements(v_prog.content->'phases') ph
    CROSS JOIN LATERAL jsonb_array_elements(ph.value->'days') d
    WHERE jsonb_typeof(d.value) = 'string'
  );

  INSERT INTO client_programs (user_id, program_id, name, notes, content, start_date, end_date, assigned_by)
  VALUES (p_user_id, v_prog.id, v_prog.name, v_prog.notes,
          v_prog.content || jsonb_build_object('names', v_names), p_start, v_end, auth.uid())
  RETURNING id INTO v_cp_id;

  PERFORM training__create_sessions(v_cp_id);

  RETURN jsonb_build_object(
    'client_program_id', v_cp_id, 'sessions', v_count, 'first_date', v_first,
    'last_date', v_last, 'end_date', v_end, 'weeks', v_weeks, 'removed', v_removes);
END $$;

-- End a program today: its not-started workouts from today on come off.
CREATE FUNCTION public.training_end_program(p_client_program_id uuid, p_today date, p_dry_run boolean DEFAULT false)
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

  SELECT count(*)::int INTO v_removes
  FROM training_sessions ts
  WHERE ts.client_program_id = v_cp.id AND ts.session_date >= p_today AND ts.status = 'planned'
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
  IF p_dry_run THEN
    RETURN jsonb_build_object('removes', v_removes);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('training:' || v_cp.user_id::text, 0));
  DELETE FROM training_sessions ts
  WHERE ts.client_program_id = v_cp.id AND ts.session_date >= p_today
    AND ts.status IN ('planned', 'removed')
    AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);

  -- A program with nothing left on the calendar (ended before it began) goes
  -- away completely; one with history keeps it and simply stops.
  IF NOT EXISTS (SELECT 1 FROM training_sessions ts WHERE ts.client_program_id = v_cp.id) THEN
    DELETE FROM client_programs WHERE id = v_cp.id;
    RETURN jsonb_build_object('removed', v_removes, 'deleted', true);
  END IF;

  v_end := CASE WHEN EXISTS (SELECT 1 FROM training_sessions ts
                             WHERE ts.client_program_id = v_cp.id AND ts.session_date >= p_today)
                THEN p_today ELSE p_today - 1 END;
  UPDATE client_programs SET end_date = LEAST(end_date, v_end), updated_at = now() WHERE id = v_cp.id;
  RETURN jsonb_build_object('removed', v_removes, 'deleted', false);
END $$;

-- Change one planned workout, or every upcoming copy of the same workout in
-- the same program. Workouts with logged sets are never changed.
CREATE FUNCTION public.training_update_session(
  p_session_id uuid, p_name text, p_instructions text, p_blocks jsonb, p_scope text, p_today date)
RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_n int;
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

  IF p_scope = 'one' THEN
    IF v_s.status <> 'planned' OR EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
      RAISE EXCEPTION 'This workout has logged sets, so it can no longer be changed.';
    END IF;
    UPDATE training_sessions
    SET name = btrim(p_name), instructions = nullif(btrim(coalesce(p_instructions, '')), ''),
        blocks = p_blocks, updated_at = now()
    WHERE id = v_s.id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
  ELSIF p_scope = 'upcoming' THEN
    IF v_s.workout_id IS NULL OR v_s.client_program_id IS NULL THEN
      RAISE EXCEPTION 'This workout is not part of a program, so there is nothing upcoming to change.';
    END IF;
    UPDATE training_sessions ts
    SET name = btrim(p_name), instructions = nullif(btrim(coalesce(p_instructions, '')), ''),
        blocks = p_blocks, updated_at = now()
    WHERE ts.client_program_id = v_s.client_program_id AND ts.workout_id = v_s.workout_id
      AND ts.status = 'planned' AND (ts.session_date >= p_today OR ts.id = v_s.id)
      AND NOT EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = ts.id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
  ELSE
    RAISE EXCEPTION 'Unknown scope.';
  END IF;
  RETURN v_n;
END $$;

-- Put one saved workout on a client's calendar.
CREATE FUNCTION public.training_add_session(p_user_id uuid, p_date date, p_workout_id uuid, p_today date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_w workouts%ROWTYPE;
  v_cp client_programs%ROWTYPE;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS NULL OR NOT is_staff_for(p_user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
  IF p_date IS NULL OR p_date < p_today OR p_date > p_today + 366 THEN
    RAISE EXCEPTION 'Pick a day from today onwards.';
  END IF;
  SELECT * INTO v_w FROM workouts WHERE id = p_workout_id AND archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That workout is no longer in the library.';
  END IF;
  SELECT * INTO v_cp FROM client_programs
  WHERE user_id = p_user_id AND start_date <= p_date AND end_date >= p_date
  ORDER BY start_date DESC, created_at DESC
  LIMIT 1;

  INSERT INTO training_sessions (user_id, client_program_id, workout_id, name, instructions, blocks,
                                 planned_date, session_date, week_number)
  VALUES (p_user_id, v_cp.id, v_w.id, v_w.name, v_w.instructions, v_w.blocks, p_date, p_date,
          CASE WHEN v_cp.id IS NOT NULL THEN (p_date - v_cp.start_date) / 7 + 1 END)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- Take a not-started workout off a client's calendar entirely.
CREATE FUNCTION public.training_delete_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF auth.uid() IS NULL OR NOT is_staff_for(v_s.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM training_sets t WHERE t.session_id = v_s.id) THEN
    RAISE EXCEPTION 'This workout has logged sets, so it stays.';
  END IF;
  DELETE FROM training_sessions WHERE id = v_s.id;
END $$;

-- ============================================
-- CLIENT ACTIONS (move and remove also work for their staff)
-- ============================================

CREATE FUNCTION public.training_move_session(p_session_id uuid, p_new_date date, p_today date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF NOT training__can_view(v_s.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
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

CREATE FUNCTION public.training_remove_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF NOT training__can_view(v_s.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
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

CREATE FUNCTION public.training_restore_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Refresh to see the latest.';
  END IF;
  IF NOT training__can_view(v_s.user_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  IF v_s.status <> 'removed' THEN
    RETURN;
  END IF;
  UPDATE training_sessions
  SET status = 'planned', removed_by = NULL, removed_at = NULL, updated_at = now()
  WHERE id = v_s.id;
END $$;

-- Save one set (insert or change). Only the client logs their own sets.
CREATE FUNCTION public.training_log_set(
  p_session_id uuid, p_block_key text, p_set_index int,
  p_reps int, p_weight_kg numeric, p_seconds int, p_today date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
  v_block jsonb;
  v_kind text;
  v_row training_sets%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF auth.uid() IS NULL OR v_s.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  PERFORM training__check_today(p_today);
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

CREATE FUNCTION public.training_clear_set(p_session_id uuid, p_block_key text, p_set_index int)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF auth.uid() IS NULL OR v_s.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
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

CREATE FUNCTION public.training_finish_session(p_session_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_s training_sessions%ROWTYPE;
BEGIN
  SELECT * INTO v_s FROM training_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This workout is no longer on the calendar. Close it and refresh.';
  END IF;
  IF auth.uid() IS NULL OR v_s.user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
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

-- ============================================
-- ACCESS RULES
-- ============================================

ALTER TABLE public.exercises ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.training_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cardio_logs ENABLE ROW LEVEL SECURITY;

-- Library: everyone signed in can read exercises (names in their history);
-- workouts and programs are staff-only. Staff add; admins or the creator
-- edit. Nothing is deleted, only archived.
CREATE POLICY "Signed-in users read exercises" ON public.exercises
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "Staff add exercises" ON public.exercises
  FOR INSERT TO authenticated
  WITH CHECK ((select is_staff()) AND created_by = (select auth.uid()) AND NOT is_builtin);
CREATE POLICY "Admins and creators edit exercises" ON public.exercises
  FOR UPDATE TO authenticated
  USING ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())))
  WITH CHECK ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())));

CREATE POLICY "Staff read workouts" ON public.workouts
  FOR SELECT TO authenticated USING ((select is_staff()));
CREATE POLICY "Staff add workouts" ON public.workouts
  FOR INSERT TO authenticated
  WITH CHECK ((select is_staff()) AND created_by = (select auth.uid()));
CREATE POLICY "Admins and creators edit workouts" ON public.workouts
  FOR UPDATE TO authenticated
  USING ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())))
  WITH CHECK ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())));

CREATE POLICY "Staff read programs" ON public.programs
  FOR SELECT TO authenticated USING ((select is_staff()));
CREATE POLICY "Staff add programs" ON public.programs
  FOR INSERT TO authenticated
  WITH CHECK ((select is_staff()) AND created_by = (select auth.uid()));
CREATE POLICY "Admins and creators edit programs" ON public.programs
  FOR UPDATE TO authenticated
  USING ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())))
  WITH CHECK ((select is_admin()) OR (created_by = (select auth.uid()) AND (select is_staff())));

-- Per-client data: the client reads their own, staff read their clients'.
-- Writes go through the functions above (cardio is the client's own).
CREATE POLICY "Users read own client programs" ON public.client_programs
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' programs" ON public.client_programs
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));

CREATE POLICY "Users read own training sessions" ON public.training_sessions
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' training sessions" ON public.training_sessions
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));

CREATE POLICY "Users read own training sets" ON public.training_sets
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' training sets" ON public.training_sets
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));

CREATE POLICY "Users read own cardio" ON public.cardio_logs
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Staff read their clients' cardio" ON public.cardio_logs
  FOR SELECT TO authenticated USING ((select is_admin()) OR coaches_user(user_id));
CREATE POLICY "Users add own cardio" ON public.cardio_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()) AND log_date BETWEEN current_date - 400 AND current_date + 1);
CREATE POLICY "Users change own cardio" ON public.cardio_logs
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()) AND log_date BETWEEN current_date - 400 AND current_date + 1);
CREATE POLICY "Users remove own cardio" ON public.cardio_logs
  FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

REVOKE ALL ON public.exercises, public.workouts, public.programs, public.client_programs,
  public.training_sessions, public.training_sets, public.cardio_logs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.exercises, public.workouts, public.programs TO authenticated;
GRANT SELECT ON public.client_programs, public.training_sessions, public.training_sets TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cardio_logs TO authenticated;

-- Internal helpers: not callable from the app.
REVOKE ALL ON FUNCTION public.training__check_today(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__num_ok(jsonb, numeric, numeric, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__tempo_ok(jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__check_blocks(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__check_content(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__library_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__score(text, int, numeric, int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__schedule(jsonb, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__create_sessions(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__can_view(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__session_json(public.training_sessions) FROM PUBLIC, anon, authenticated;

-- App-facing functions: signed-in users only (each checks the caller).
REVOKE ALL ON FUNCTION public.training_has_training() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_get_range(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_get_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_progress(uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_week_markers(date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_assign_program(uuid, uuid, date, date, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_end_program(uuid, date, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_update_session(uuid, text, text, jsonb, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_add_session(uuid, date, uuid, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_delete_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_move_session(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_remove_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_restore_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_log_set(uuid, text, int, int, numeric, int, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_clear_set(uuid, text, int) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.training_finish_session(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.training_has_training() TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_get_range(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_get_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_progress(uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_week_markers(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_assign_program(uuid, uuid, date, date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_end_program(uuid, date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_update_session(uuid, text, text, jsonb, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_add_session(uuid, date, uuid, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_delete_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_move_session(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_remove_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_restore_session(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_log_set(uuid, text, int, int, numeric, int, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_clear_set(uuid, text, int) TO authenticated;
GRANT EXECUTE ON FUNCTION public.training_finish_session(uuid) TO authenticated;

-- ============================================
-- BUILT-IN EXERCISES
-- ============================================

INSERT INTO public.exercises (name, kind, body_part, equipment, instructions, is_builtin) VALUES
  ('Barbell bench press', 'weight_reps', 'Chest', 'Barbell', 'Lie with your eyes under the bar and feet flat. Lower the bar to mid-chest with elbows about 45 degrees from your body, then press straight back up.', true),
  ('Incline barbell bench press', 'weight_reps', 'Chest', 'Barbell', 'Set the bench to about 30 degrees. Lower the bar to your upper chest, then press it back up over your shoulders.', true),
  ('Dumbbell bench press', 'weight_reps', 'Chest', 'Dumbbell', 'Press the dumbbells up over your chest, then lower them until your elbows are just below the bench, wrists stacked over elbows.', true),
  ('Incline dumbbell press', 'weight_reps', 'Chest', 'Dumbbell', 'Set the bench to about 30 degrees. Lower the dumbbells to the sides of your upper chest, then press them back up and slightly in.', true),
  ('Machine chest press', 'weight_reps', 'Chest', 'Machine', 'Set the seat so the handles line up with mid-chest. Press forward without slamming your elbows straight, then return slowly.', true),
  ('Cable fly', 'weight_reps', 'Chest', 'Cable', 'Keep a slight bend in your elbows and bring the handles together in front of your chest in a wide arc, then open back up under control.', true),
  ('Dumbbell fly', 'weight_reps', 'Chest', 'Dumbbell', 'Lie flat with a soft bend in your elbows. Open your arms until you feel a stretch across your chest, then bring the dumbbells back together.', true),
  ('Machine fly', 'weight_reps', 'Chest', 'Machine', 'Keep your shoulders down and back. Bring the handles together in front of you, pause, then open slowly.', true),
  ('Push-up', 'reps', 'Chest', 'Bodyweight', 'Hands slightly wider than your shoulders and your body in one straight line. Lower your chest to just above the floor, then push back up.', true),
  ('Dip', 'reps', 'Chest', 'Bodyweight', 'Lean slightly forward and lower yourself until your shoulders are just below your elbows, then press back up.', true),
  ('Pull-up', 'reps', 'Back', 'Bodyweight', 'Hang with your hands just wider than your shoulders, palms facing away. Pull until your chin clears the bar, then lower all the way down.', true),
  ('Chin-up', 'reps', 'Back', 'Bodyweight', 'Palms facing you, hands shoulder-width apart. Pull your chest toward the bar, then lower under control.', true),
  ('Lat pulldown', 'weight_reps', 'Back', 'Cable', 'Grip just wider than your shoulders. Pull the bar to your upper chest, leading with your elbows, then let it rise slowly.', true),
  ('Barbell row', 'weight_reps', 'Back', 'Barbell', 'Hinge forward with a flat back. Pull the bar to your lower ribs, squeeze your shoulder blades, then lower it.', true),
  ('One-arm dumbbell row', 'weight_reps', 'Back', 'Dumbbell', 'Support yourself on a bench. Pull the dumbbell toward your hip with your elbow close, then lower until your arm is straight.', true),
  ('Seated cable row', 'weight_reps', 'Back', 'Cable', 'Sit tall with soft knees. Pull the handle to your stomach and squeeze your shoulder blades together, then reach forward.', true),
  ('Chest-supported row', 'weight_reps', 'Back', 'Dumbbell', 'Lie face down on an incline bench. Row the dumbbells up toward your hips, then lower them slowly.', true),
  ('T-bar row', 'weight_reps', 'Back', 'Barbell', 'Hinge forward with a flat back and pull the handle toward your chest, then lower it under control.', true),
  ('Straight-arm pulldown', 'weight_reps', 'Back', 'Cable', 'With your arms nearly straight, pull the bar down in an arc to your thighs, keeping your chest up.', true),
  ('Deadlift', 'weight_reps', 'Back', 'Barbell', 'Bar over mid-foot, hips back, back flat. Push the floor away to stand up tall, then lower the bar along your legs.', true),
  ('Back extension', 'reps', 'Back', 'Bodyweight', 'Hinge at the hips until you feel a stretch in your hamstrings, then lift your body until it lines up with your legs.', true),
  ('Dumbbell shrug', 'weight_reps', 'Back', 'Dumbbell', 'Hold the dumbbells at your sides and lift your shoulders straight up toward your ears, pause, then lower.', true),
  ('Overhead press', 'weight_reps', 'Shoulders', 'Barbell', 'Start with the bar on your upper chest. Press it straight overhead, moving your head back slightly to let it pass, then lower.', true),
  ('Seated dumbbell shoulder press', 'weight_reps', 'Shoulders', 'Dumbbell', 'Sit tall with the dumbbells at shoulder height. Press them overhead without arching your lower back.', true),
  ('Arnold press', 'weight_reps', 'Shoulders', 'Dumbbell', 'Start with your palms facing you at shoulder height. Turn your palms forward as you press overhead, and reverse on the way down.', true),
  ('Lateral raise', 'weight_reps', 'Shoulders', 'Dumbbell', 'Raise the dumbbells out to your sides until your arms are level with your shoulders, leading with your elbows, then lower slowly.', true),
  ('Cable lateral raise', 'weight_reps', 'Shoulders', 'Cable', 'Stand side-on to the cable. Raise the handle out to the side up to shoulder height, then lower slowly.', true),
  ('Rear delt fly', 'weight_reps', 'Shoulders', 'Dumbbell', 'Hinge forward with a soft bend in your elbows. Raise the dumbbells out to the sides, squeezing the backs of your shoulders.', true),
  ('Face pull', 'weight_reps', 'Shoulders', 'Cable', 'Set the rope at face height. Pull it toward your eyes, spreading the rope apart and turning your hands back.', true),
  ('Barbell curl', 'weight_reps', 'Arms', 'Barbell', 'Keep your elbows at your sides. Curl the bar up to your shoulders, then lower it all the way down.', true),
  ('Dumbbell curl', 'weight_reps', 'Arms', 'Dumbbell', 'Curl the dumbbells up while turning your palms to face you, then lower them slowly.', true),
  ('Hammer curl', 'weight_reps', 'Arms', 'Dumbbell', 'Palms facing each other. Curl the dumbbells up without swinging, then lower slowly.', true),
  ('Incline dumbbell curl', 'weight_reps', 'Arms', 'Dumbbell', 'Lie back on a bench set to about 45 degrees with your arms hanging straight. Curl up, then lower to a full stretch.', true),
  ('Cable curl', 'weight_reps', 'Arms', 'Cable', 'Stand facing the cable with your elbows at your sides. Curl the bar up and lower it under control.', true),
  ('Triceps pushdown', 'weight_reps', 'Arms', 'Cable', 'Elbows tucked at your sides. Push the bar or rope down until your arms are straight, then let it rise to chest height.', true),
  ('Overhead triceps extension', 'weight_reps', 'Arms', 'Cable', 'Face away from the cable with your hands behind your head. Straighten your arms overhead, keeping your elbows pointing forward.', true),
  ('Skull crusher', 'weight_reps', 'Arms', 'Barbell', 'Lie on a bench with the bar over your chest. Bend at the elbows to lower it toward your forehead, then straighten your arms.', true),
  ('Close-grip bench press', 'weight_reps', 'Arms', 'Barbell', 'Hands about shoulder-width apart. Lower the bar to your lower chest with your elbows close to your body, then press back up.', true),
  ('Back squat', 'weight_reps', 'Legs', 'Barbell', 'Bar on your upper back, feet about shoulder-width apart. Sit down between your heels until your thighs are at least parallel, then drive up.', true),
  ('Front squat', 'weight_reps', 'Legs', 'Barbell', 'Rest the bar on the front of your shoulders with your elbows high. Squat down with an upright chest and stand back up.', true),
  ('Goblet squat', 'weight_reps', 'Legs', 'Dumbbell', 'Hold a dumbbell at your chest. Squat down between your knees with your chest up, then stand.', true),
  ('Leg press', 'weight_reps', 'Legs', 'Machine', 'Feet shoulder-width on the platform. Lower until your knees are around 90 degrees without your lower back lifting, then press.', true),
  ('Hack squat', 'weight_reps', 'Legs', 'Machine', 'Shoulders under the pads, feet shoulder-width. Lower until your thighs are at least parallel, then press back up.', true),
  ('Bulgarian split squat', 'weight_reps', 'Legs', 'Dumbbell', 'Rear foot on a bench. Lower straight down until your front thigh is parallel, then drive up through your front foot.', true),
  ('Walking lunge', 'weight_reps', 'Legs', 'Dumbbell', 'Step forward and lower until both knees are around 90 degrees, then step through into the next lunge.', true),
  ('Romanian deadlift', 'weight_reps', 'Legs', 'Barbell', 'Soft knees. Push your hips back and slide the bar down your thighs until you feel your hamstrings stretch, then stand tall.', true),
  ('Leg curl', 'weight_reps', 'Legs', 'Machine', 'Curl your heels toward your glutes, pause, then lower slowly.', true),
  ('Leg extension', 'weight_reps', 'Legs', 'Machine', 'Straighten your legs fully, pause at the top, then lower slowly.', true),
  ('Standing calf raise', 'weight_reps', 'Legs', 'Machine', 'Rise onto the balls of your feet as high as you can, pause, then lower into a full stretch.', true),
  ('Seated calf raise', 'weight_reps', 'Legs', 'Machine', 'With your knees bent under the pad, rise as high as you can onto the balls of your feet, pause, then lower slowly.', true),
  ('Step-up', 'weight_reps', 'Legs', 'Dumbbell', 'Step onto a box with one foot and drive up until you stand tall, then step down under control.', true),
  ('Trap bar deadlift', 'weight_reps', 'Legs', 'Barbell', 'Stand in the middle of the bar, grip the handles and push the floor away to stand tall, then lower.', true),
  ('Hip thrust', 'weight_reps', 'Glutes', 'Barbell', 'Upper back on a bench, bar across your hips. Drive your hips up until you are flat from shoulders to knees, pause, then lower.', true),
  ('Glute bridge', 'reps', 'Glutes', 'Bodyweight', 'Lie on your back with your knees bent. Push through your heels to lift your hips, squeeze, then lower.', true),
  ('Cable kickback', 'weight_reps', 'Glutes', 'Cable', 'Strap on the ankle cuff. Kick your leg straight back without arching your lower back, then return slowly.', true),
  ('Hip abduction', 'weight_reps', 'Glutes', 'Machine', 'Push your knees out against the pads, pause, then return slowly.', true),
  ('Plank', 'time', 'Core', 'Bodyweight', 'Forearms on the floor, body in a straight line from head to heels. Brace your stomach and hold.', true),
  ('Side plank', 'time', 'Core', 'Bodyweight', 'On one forearm with your body in a straight line and your hips lifted. Hold, then switch sides.', true),
  ('Hanging leg raise', 'reps', 'Core', 'Bodyweight', 'Hang from a bar and raise your legs in front of you without swinging, then lower slowly.', true),
  ('Cable crunch', 'weight_reps', 'Core', 'Cable', 'Kneel facing the cable with the rope beside your head. Crunch your ribs toward your hips, then return.', true),
  ('Ab wheel rollout', 'reps', 'Core', 'Other', 'From your knees, roll the wheel forward as far as you can while keeping your back flat, then pull back.', true),
  ('Dead bug', 'reps', 'Core', 'Bodyweight', 'On your back with your arms up and knees bent. Lower the opposite arm and leg toward the floor with your lower back down, then switch.', true),
  ('Pallof press', 'weight_reps', 'Core', 'Cable', 'Stand side-on to the cable with the handle at your chest. Press it straight out and resist the pull to turn, then bring it back.', true),
  ('Kettlebell swing', 'weight_reps', 'Full body', 'Kettlebell', 'Hinge at your hips and hike the bell back, then snap your hips forward to swing it to chest height.', true),
  ('Farmer''s carry', 'time', 'Full body', 'Dumbbell', 'Hold heavy weights at your sides, stand tall and walk with short, steady steps.', true),
  ('Burpee', 'reps', 'Full body', 'Bodyweight', 'Squat down, jump your feet back to a plank, jump them back in, then jump up.', true),
  ('Box jump', 'reps', 'Full body', 'Other', 'Swing your arms and jump onto the box, landing softly with bent knees. Step back down.', true),
  ('Battle ropes', 'time', 'Full body', 'Other', 'Hold one end in each hand and make fast waves, keeping your knees soft and your stomach braced.', true);

NOTIFY pgrst, 'reload schema';
