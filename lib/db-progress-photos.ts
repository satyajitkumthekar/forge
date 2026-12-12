/**
 * Progress pictures, exposed as `db.progressPhotos` (lib/database.ts).
 * ABSTRACTION: screens never call Supabase directly.
 *
 * A client's front, side and back pictures by day: one per view per day,
 * adding again replaces it. Files sit in the private `progress-photos`
 * bucket; a picture is only ever shown through a short-lived signed link.
 * The client writes their own; their coach and admins can only look. The
 * rules live in supabase/migrations/20261214_progress_photos.sql.
 *
 * Every call throws on failure; callers show the error (no hidden retries).
 */

import { supabase } from './supabase';

export type PhotoView = 'front' | 'side' | 'back';
export const PHOTO_VIEWS: PhotoView[] = ['front', 'side', 'back'];
export const PHOTO_VIEW_LABELS: Record<PhotoView, string> = { front: 'Front', side: 'Side', back: 'Back' };

export interface ProgressPhoto {
  id: string;
  user_id: string;
  taken_on: string;
  view: PhotoView;
  path: string;
  created_at: string;
  /** Signed link, good for an hour */
  url: string;
}

/** One day's pictures */
export interface PhotoDay {
  date: string;
  photos: Partial<Record<PhotoView, ProgressPhoto>>;
}

const BUCKET = 'progress-photos';
const URL_SECONDS = 60 * 60;
const COLUMNS = 'id, user_id, taken_on, view, path, created_at';

async function signedInId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error('Not signed in');
  return id;
}

/** Signs every picture in one call; rows whose file is gone are left out */
async function withUrls(rows: Omit<ProgressPhoto, 'url'>[]): Promise<ProgressPhoto[]> {
  if (rows.length === 0) return [];
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(
    rows.map((row) => row.path),
    URL_SECONDS
  );
  if (error) throw error;
  const urls = new Map((data ?? []).filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
  return rows.flatMap((row) => {
    const url = urls.get(row.path);
    return url ? [{ ...row, url }] : [];
  });
}

/** The pictures grouped by day, newest day first */
export function photoDays(photos: ProgressPhoto[]): PhotoDay[] {
  const days = new Map<string, PhotoDay>();
  for (const photo of photos) {
    const day = days.get(photo.taken_on) ?? { date: photo.taken_on, photos: {} };
    day.photos[photo.view] = photo;
    days.set(photo.taken_on, day);
  }
  return [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
}

export const progressPhotosDb = {
  /** A person's pictures (their own, or a client's for staff), newest first */
  list: async (userId: string): Promise<ProgressPhoto[]> => {
    const { data, error } = await supabase
      .from('progress_photos')
      .select(COLUMNS)
      .eq('user_id', userId)
      .order('taken_on', { ascending: false });
    if (error) throw error;
    return withUrls((data ?? []) as Omit<ProgressPhoto, 'url'>[]);
  },

  /** How many days have pictures, and the latest of them (for the row on Progress) */
  summary: async (userId: string): Promise<{ days: number; latest: string | null }> => {
    const { data, error } = await supabase
      .from('progress_photos')
      .select('taken_on')
      .eq('user_id', userId)
      .order('taken_on', { ascending: false });
    if (error) throw error;
    const dates = [...new Set(((data ?? []) as { taken_on: string }[]).map((r) => r.taken_on))];
    return { days: dates.length, latest: dates[0] ?? null };
  },

  /** Add the signed-in person's picture for a day and view; adding again replaces it */
  upload: async (date: string, view: PhotoView, photo: Blob): Promise<ProgressPhoto> => {
    const userId = await signedInId();
    const path = `${userId}/${date}-${view}.jpg`;
    const { error: uploadError } = await supabase.storage
      .from(BUCKET)
      .upload(path, photo, { contentType: 'image/jpeg', upsert: true });
    if (uploadError) throw uploadError;

    const { data, error } = await supabase
      .from('progress_photos')
      .upsert(
        { user_id: userId, taken_on: date, view, path, created_at: new Date().toISOString() },
        { onConflict: 'user_id,taken_on,view' }
      )
      .select(COLUMNS)
      .single();
    if (error) throw error;

    const [signed] = await withUrls([data as Omit<ProgressPhoto, 'url'>]);
    if (!signed) throw new Error('The picture was saved but could not be loaded');
    return signed;
  },

  /** Remove one of the signed-in person's pictures (file and row) */
  remove: async (photo: Pick<ProgressPhoto, 'id' | 'path'>): Promise<void> => {
    const { error: removeError } = await supabase.storage.from(BUCKET).remove([photo.path]);
    if (removeError) throw removeError;
    const { error } = await supabase.from('progress_photos').delete().eq('id', photo.id);
    if (error) throw error;
  },
};
