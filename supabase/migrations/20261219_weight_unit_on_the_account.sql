-- Kilograms or pounds is a setting on the person's account.
--
-- Until now the choice lived on the device. It moves to the account so it
-- follows the person to every device, and so staff see a client's weights
-- in the unit that client uses. Every weight is still stored in kilograms;
-- this only says how to show them.
--
--   * user_profiles.weight_unit: 'kg' (the default) or 'lbs'. Everyone
--     starts on kg; nothing existing is changed.
--   * A person reads their own value through "Users can view their own
--     profile". user_profiles has no self-UPDATE policy (a client must not
--     change their own plan or switches), so they save it through
--     set_my_weight_unit(), which touches that one field on their own row.
--   * Staff read their clients' units through weight_units(): an admin for
--     anyone, a coach for their own clients (is_staff_for), a person for
--     themself. Anyone else is left out of the answer.
--
-- Adding a NOT NULL column with a constant default does not rewrite the
-- table, and the app that is already live never reads the new field.

-- Never queue behind a busy table: give up after 3 seconds instead
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS weight_unit text NOT NULL DEFAULT 'kg'
  CONSTRAINT user_profiles_weight_unit_check CHECK (weight_unit IN ('kg', 'lbs'));

COMMENT ON COLUMN public.user_profiles.weight_unit IS
  'The unit this person sees and types weights in: kg (default) or lbs. Display only; weights are stored in kilograms.';

-- The signed-in person saves their own unit
CREATE OR REPLACE FUNCTION public.set_my_weight_unit(p_unit text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
  END IF;
  IF p_unit IS NULL OR p_unit NOT IN ('kg', 'lbs') THEN
    RAISE EXCEPTION 'The unit must be kg or lbs.';
  END IF;
  UPDATE user_profiles SET weight_unit = p_unit WHERE user_id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No profile to save the unit on.';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.set_my_weight_unit(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_weight_unit(text) TO authenticated;

-- The unit of each requested person the caller may see
CREATE OR REPLACE FUNCTION public.weight_units(p_user_ids uuid[])
RETURNS TABLE (user_id uuid, unit text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.user_id, p.weight_unit
  FROM user_profiles p
  WHERE auth.uid() IS NOT NULL
    AND p.user_id = ANY (p_user_ids)
    AND (p.user_id = auth.uid() OR is_staff_for(p.user_id))
$$;

REVOKE ALL ON FUNCTION public.weight_units(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.weight_units(uuid[]) TO authenticated;

-- Let the API layer see the new field and functions straight away
NOTIFY pgrst, 'reload schema';
