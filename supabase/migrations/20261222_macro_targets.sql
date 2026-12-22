-- Optional daily targets for carbs, fat and saturated fat.
--
-- Staff (admin, or the client's coach) can give a client a target in grams
-- for any of the three. On the client's day view a number that is switched
-- on AND has a target gets a thin bar; without a target it stays plain text.
--
-- The three fields are NULLABLE with no default: NULL means "no target".
-- Nothing that already exists is filled in or changed, so nobody sees a
-- change until staff type a target.
--
-- A copy of the app from before this change keeps working: it never names
-- the new columns, and it ignores the extra fields get_user_metrics returns.
-- admin_update_user_macros (calories and protein) is left alone.

-- Fail fast instead of queueing behind a long transaction on a live table
SET LOCAL lock_timeout = '5s';

-- ============================================
-- 1. The three optional targets
-- ============================================

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS target_carbs INTEGER CHECK (target_carbs BETWEEN 1 AND 999),
  ADD COLUMN IF NOT EXISTS target_fat INTEGER CHECK (target_fat BETWEEN 1 AND 999),
  ADD COLUMN IF NOT EXISTS target_saturated_fat INTEGER CHECK (target_saturated_fat BETWEEN 1 AND 999);

COMMENT ON COLUMN public.user_settings.target_carbs IS 'Grams a day. NULL = no target, no bar';
COMMENT ON COLUMN public.user_settings.target_fat IS 'Grams a day. NULL = no target, no bar';
COMMENT ON COLUMN public.user_settings.target_saturated_fat IS 'Grams a day. NULL = no target, no bar';

-- ============================================
-- FUNCTION: admin_set_macro_target (staff for this client)
-- Sets one of the three targets, or clears it when grams is NULL.
-- ============================================

CREATE OR REPLACE FUNCTION admin_set_macro_target(target_user_id UUID, macro TEXT, grams INTEGER)
RETURNS void AS $$
BEGIN
  IF NOT is_staff_for(target_user_id) THEN
    RAISE EXCEPTION 'Not authorized for this user';
  END IF;

  IF macro IS NULL OR macro NOT IN ('carbs', 'fat', 'saturated_fat') THEN
    RAISE EXCEPTION 'Unknown macro: %', macro;
  END IF;

  IF grams IS NOT NULL AND grams NOT BETWEEN 1 AND 999 THEN
    RAISE EXCEPTION 'A target is 1 to 999 grams';
  END IF;

  UPDATE user_settings us
  SET
    target_carbs = CASE WHEN macro = 'carbs' THEN grams ELSE us.target_carbs END,
    target_fat = CASE WHEN macro = 'fat' THEN grams ELSE us.target_fat END,
    target_saturated_fat = CASE WHEN macro = 'saturated_fat' THEN grams ELSE us.target_saturated_fat END,
    updated_at = NOW()
  WHERE us.user_id = target_user_id;

  -- Someone who has no settings yet: the same starting numbers the app
  -- already shows for them, plus this target
  IF NOT FOUND AND grams IS NOT NULL THEN
    INSERT INTO user_settings (user_id, maintenance_calories, target_calories, target_protein,
                               target_carbs, target_fat, target_saturated_fat)
    VALUES (target_user_id, 2000, 2000, 150,
            CASE WHEN macro = 'carbs' THEN grams END,
            CASE WHEN macro = 'fat' THEN grams END,
            CASE WHEN macro = 'saturated_fat' THEN grams END);
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION admin_set_macro_target(UUID, TEXT, INTEGER) TO authenticated;
REVOKE EXECUTE ON FUNCTION admin_set_macro_target(UUID, TEXT, INTEGER) FROM anon, public;

-- ============================================
-- FUNCTION: get_user_metrics
-- Expose the three targets to staff. Return shape changes, so drop + recreate
-- (body otherwise identical to the live one, from 20261220_saturated_fat.sql).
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
  show_saturated_fat boolean,
  target_carbs integer,
  target_fat integer,
  target_saturated_fat integer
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
    up.show_saturated_fat,
    us.target_carbs,
    us.target_fat,
    us.target_saturated_fat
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
