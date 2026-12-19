-- Saturated fat as a third optional number, with its own switch per client.
--
-- Logged food and saved-meal items can now hold saturated fat next to carbs
-- and fat. It is NULLABLE with no default: NULL means "unknown" (logged
-- before the app tracked it, or an estimate that failed), never zero.
-- Nothing that already exists is filled in or changed.
--
-- The four number switches per client become five: calories, protein,
-- carbs, fat, saturated fat. Staff (admin, or the client's coach) flip them
-- from the user table. The new one is OFF for everyone, so nobody sees a
-- change until a switch is flipped. Like the others it is a presentation
-- choice, not a security boundary, and clients cannot flip it themselves
-- (user_profiles has no self-UPDATE policy).
--
-- A copy of the app from before this change keeps working: it never names
-- the new column, and it ignores the extra field get_user_metrics returns.

-- Fail fast instead of queueing behind a long transaction on a live table
SET LOCAL lock_timeout = '5s';

-- ============================================
-- 1. Saturated fat on logged food and saved-meal items
-- ============================================

ALTER TABLE public.food_entries
  ADD COLUMN IF NOT EXISTS saturated_fat NUMERIC(5,1) CHECK (saturated_fat >= 0);

ALTER TABLE public.meal_items
  ADD COLUMN IF NOT EXISTS saturated_fat NUMERIC(5,1) CHECK (saturated_fat >= 0);

COMMENT ON COLUMN public.food_entries.saturated_fat IS
  'Grams, the saturated part of fat. NULL = unknown, never zero-filled';
COMMENT ON COLUMN public.meal_items.saturated_fat IS
  'Grams, the saturated part of fat. NULL = unknown, never zero-filled';

-- ============================================
-- 2. The fifth switch per client, off for everyone
-- ============================================

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS show_saturated_fat BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.user_profiles.show_saturated_fat IS
  'Staff show this client saturated fat. Off by default.';

-- ============================================
-- FUNCTION: admin_set_macro_visibility (staff for this client)
-- Flips one of the five switches. Same as before, plus saturated_fat.
-- ============================================

CREATE OR REPLACE FUNCTION admin_set_macro_visibility(target_user_id UUID, macro TEXT, visible BOOLEAN)
RETURNS void AS $$
BEGIN
  IF NOT is_staff_for(target_user_id) THEN
    RAISE EXCEPTION 'Not authorized for this user';
  END IF;

  IF visible IS NULL THEN
    RAISE EXCEPTION 'visible must be true or false';
  END IF;

  IF macro = 'calories' THEN
    UPDATE user_profiles SET show_calories = visible WHERE user_id = target_user_id;
  ELSIF macro = 'protein' THEN
    UPDATE user_profiles SET show_protein = visible WHERE user_id = target_user_id;
  ELSIF macro = 'carbs' THEN
    UPDATE user_profiles SET show_carbs = visible WHERE user_id = target_user_id;
  ELSIF macro = 'fat' THEN
    UPDATE user_profiles SET show_fat = visible WHERE user_id = target_user_id;
  ELSIF macro = 'saturated_fat' THEN
    UPDATE user_profiles SET show_saturated_fat = visible WHERE user_id = target_user_id;
  ELSE
    RAISE EXCEPTION 'Unknown macro: %', macro;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found: %', target_user_id;
  END IF;

  -- Keep the single flag older copies of the app read in step
  UPDATE user_profiles
  SET macros_hidden = NOT (show_calories AND show_protein)
  WHERE user_id = target_user_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION admin_set_macro_visibility(UUID, TEXT, BOOLEAN) TO authenticated;
REVOKE EXECUTE ON FUNCTION admin_set_macro_visibility(UUID, TEXT, BOOLEAN) FROM anon, public;

-- ============================================
-- FUNCTION: get_user_metrics
-- Expose the fifth switch to staff. Return shape changes, so drop + recreate
-- (body otherwise identical to the live one, from
-- 20261117_optional_carbs_fat.sql).
-- ============================================

DROP FUNCTION IF EXISTS get_user_metrics();

CREATE FUNCTION get_user_metrics()
RETURNS TABLE(
  user_id uuid,
  email text,
  full_name text,
  user_rank integer,
  account_type text,
  food_logs_count bigint,
  coach_calls_count bigint,
  last_active timestamp with time zone,
  client boolean,
  maintenance_calories integer,
  target_calories integer,
  target_protein integer,
  coach_reminder text,
  timezone text,
  reflections_enabled boolean,
  access_granted boolean,
  signed_up_at timestamp with time zone,
  coach_id uuid,
  macros_hidden boolean,
  meal_photos_enabled boolean,
  show_calories boolean,
  show_protein boolean,
  show_carbs boolean,
  show_fat boolean,
  show_saturated_fat boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_staff() THEN
    RAISE EXCEPTION 'Access denied: staff privileges required';
  END IF;

  RETURN QUERY
  SELECT
    up.user_id,
    au.email::TEXT,
    up.full_name,
    up.user_number as user_rank,
    up.account_type::TEXT,
    COALESCE(fe.food_count, 0) as food_logs_count,
    COALESCE(cc.coach_count, 0) as coach_calls_count,
    up.last_active,
    up.client,
    COALESCE(us.maintenance_calories, 2000) as maintenance_calories,
    COALESCE(us.target_calories, 2000) as target_calories,
    COALESCE(us.target_protein, 150) as target_protein,
    up.coach_reminder,
    us.timezone,
    up.reflections_enabled,
    up.access_granted,
    up.created_at as signed_up_at,
    up.coach_id,
    up.macros_hidden,
    up.meal_photos_enabled,
    up.show_calories,
    up.show_protein,
    up.show_carbs,
    up.show_fat,
    up.show_saturated_fat
  FROM user_profiles up
  LEFT JOIN auth.users au ON up.user_id = au.id
  LEFT JOIN user_settings us ON up.user_id = us.user_id
  LEFT JOIN (
    SELECT fe_inner.user_id, COUNT(*) as food_count
    FROM food_entries fe_inner
    GROUP BY fe_inner.user_id
  ) fe ON up.user_id = fe.user_id
  LEFT JOIN (
    SELECT aul.user_id, COUNT(*) as coach_count
    FROM api_usage_log aul
    WHERE aul.action_type = 'coach_conversation'
    GROUP BY aul.user_id
  ) cc ON up.user_id = cc.user_id
  WHERE is_admin() OR up.coach_id = auth.uid()
  ORDER BY up.user_number ASC;
END;
$function$;

GRANT EXECUTE ON FUNCTION get_user_metrics() TO authenticated;
REVOKE EXECUTE ON FUNCTION get_user_metrics() FROM anon, public;
