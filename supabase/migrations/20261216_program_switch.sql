-- The Program part (training) is shown client by client.
--
-- The owner switches it on for chosen clients from the user table in Admin
-- (the Program column, beside Photos). Off by default, so a release shows
-- the Program tab to nobody until he says so. The app hides the tab and
-- closes the page for a client without it; staff always see their own.
--
-- One field and nothing else:
--   * A client reads their own value through "Users can view their own
--     profile" and cannot change it (user_profiles has no self-UPDATE policy).
--   * An admin reads and writes every client's value through "Admins can
--     view all profiles" and "Admins can update profiles", so no new
--     function is needed and get_user_metrics() is left as it is.
--   * Coaches have no switch: showing the Program part is the owner's call.
--
-- Applied to the live database on 14 Dec 2026 (116 profiles, all off).

ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS program_enabled BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.user_profiles.program_enabled IS
  'The owner shows the Program part (training) to this client. Off by default.';
