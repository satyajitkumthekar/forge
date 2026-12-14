-- Body weight keeps two decimals of a kilogram instead of one.
--
-- The app can show and take body weight in lbs (stored in kg). One decimal of
-- a kilogram cannot hold every tenth of a pound, so 165.4 lbs read back as
-- 165.3. Two decimals hold every tenth of a pound exactly.
--
-- Existing weigh-ins keep their values; the 20 to 300 kg range check stays.
-- Run on the live database on 14 Dec 2026.

ALTER TABLE public.weight_logs ALTER COLUMN weight_kg TYPE numeric(5,2);
