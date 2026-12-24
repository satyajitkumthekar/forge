-- A form video for a library exercise, shown at the top of How to do it.
-- Only the video's id on Bunny Stream is kept: the app builds the player
-- address itself, so nothing but a video from that library can be shown.
ALTER TABLE public.exercises
  ADD COLUMN video_id text
  CHECK (video_id IS NULL OR video_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
