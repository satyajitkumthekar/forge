-- One name per coach's library, for workouts, programs and habits.
--
-- Forward only: nothing already saved is changed or renamed. A row that
-- shared its name before this rule stays as it is and can still be edited;
-- the rule only stops a NEW duplicate (a new row, a rename onto a taken
-- name, or bringing back an archived row whose name has since been taken).
-- Capitals and extra spaces don't make a name new.
--
-- "Save to library" on a client's program no longer copies a workout the
-- library already has: the same workout is reused. A workout whose name is
-- taken by a different one is saved as "Name (Program name)".

-- A name as it is compared: trimmed, single spaces, lower case
CREATE FUNCTION public.training__clean_name(p_name text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')))
$$;

-- A workout's exercises without their row keys (two copies of one workout
-- carry different keys)
CREATE FUNCTION public.training__blocks_shape(p_blocks jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(b.value - 'key' ORDER BY b.ord), '[]'::jsonb)
  FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_blocks) = 'array' THEN p_blocks ELSE '[]'::jsonb END)
       WITH ORDINALITY AS b(value, ord)
$$;

-- Runs with the database's own rights, as the library guard does, so the
-- check sees every row of that coach and the helpers stay closed to the app
CREATE FUNCTION public.training__library_name_free()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_taken boolean;
BEGIN
  IF NEW.archived_at IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- Saving a row without changing its name is always allowed
  IF TG_OP = 'UPDATE' AND OLD.archived_at IS NULL
     AND training__clean_name(NEW.name) = training__clean_name(OLD.name) THEN
    RETURN NEW;
  END IF;
  EXECUTE format(
    'SELECT EXISTS (SELECT 1 FROM public.%I t
       WHERE t.archived_at IS NULL AND t.id <> $1
         AND t.created_by IS NOT DISTINCT FROM $2
         AND public.training__clean_name(t.name) = public.training__clean_name($3))',
    TG_TABLE_NAME)
  INTO v_taken USING NEW.id, NEW.created_by, NEW.name;
  IF v_taken THEN
    RAISE EXCEPTION 'That name is already taken in the library.' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER workouts_name_free BEFORE INSERT OR UPDATE OF name, archived_at ON public.workouts
  FOR EACH ROW EXECUTE FUNCTION public.training__library_name_free();
CREATE TRIGGER programs_name_free BEFORE INSERT OR UPDATE OF name, archived_at ON public.programs
  FOR EACH ROW EXECUTE FUNCTION public.training__library_name_free();
CREATE TRIGGER habits_name_free BEFORE INSERT OR UPDATE OF name, archived_at ON public.habits
  FOR EACH ROW EXECUTE FUNCTION public.training__library_name_free();

-- Turn a client's program into a new library program (a template), with a
-- name the coach picks. Its scheduled workouts go into the library: one the
-- library already has (same name, same exercises and instructions) is
-- reused, not copied again. Its running habits come without dates. The
-- client's copy stays as it is, and the client's notes stay with the client.
CREATE OR REPLACE FUNCTION public.training_save_program_as_template(p_program_id uuid, p_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_cp client_programs%ROWTYPE;
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_map jsonb := '{}'::jsonb;
  r record;
  v_wid uuid;
  v_blocks jsonb;
  v_wname text;
  v_base text;
  v_suffix text;
  v_n int;
  v_new int := 0;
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
  IF EXISTS (SELECT 1 FROM programs p
             WHERE p.archived_at IS NULL AND p.created_by = auth.uid()
               AND training__clean_name(p.name) = training__clean_name(v_name)) THEN
    RAISE EXCEPTION 'You already have a program called %. Give this one a different name.', v_name;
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
    v_blocks := training__coach_blocks(r.blocks);

    -- The library already has this very workout: use it
    SELECT w.id INTO v_wid
    FROM workouts w
    WHERE w.archived_at IS NULL AND w.created_by = auth.uid()
      AND training__clean_name(w.name) = training__clean_name(r.name)
      AND training__blocks_shape(w.blocks) = training__blocks_shape(v_blocks)
      AND coalesce(btrim(w.instructions), '') = coalesce(btrim(r.instructions), '')
    ORDER BY w.created_at, w.id
    LIMIT 1;

    IF v_wid IS NULL THEN
      -- A different workout has the name: this one carries the program's name
      v_base := btrim(r.name);
      v_wname := v_base;
      v_n := 1;
      WHILE EXISTS (SELECT 1 FROM workouts w
                    WHERE w.archived_at IS NULL AND w.created_by = auth.uid()
                      AND training__clean_name(w.name) = training__clean_name(v_wname)) LOOP
        v_n := v_n + 1;
        IF v_n > 50 THEN
          RAISE EXCEPTION 'Your library has too many workouts called %. Rename some first.', v_base;
        END IF;
        v_suffix := ' (' || left(v_name, 30) || ')' || CASE WHEN v_n > 2 THEN ' ' || (v_n - 1)::text ELSE '' END;
        v_wname := left(v_base, 80 - length(v_suffix)) || v_suffix;
      END LOOP;

      INSERT INTO workouts (name, instructions, blocks, created_by)
      VALUES (v_wname, r.instructions, v_blocks, auth.uid())
      RETURNING id INTO v_wid;
      v_new := v_new + 1;
    END IF;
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

  -- workouts: how many the program uses; new_workouts: how many were added to the library
  RETURN jsonb_build_object('program_id', v_pid,
                            'workouts', (SELECT count(*)::int FROM jsonb_object_keys(v_map)),
                            'new_workouts', v_new);
END $$;

-- The helpers are for the database only; the app keeps calling Save to
-- library as before
REVOKE ALL ON FUNCTION public.training__clean_name(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__blocks_shape(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training__library_name_free() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.training_save_program_as_template(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.training_save_program_as_template(uuid, text) TO authenticated;
