/**
 * Food photos, exposed as `db.foodPhotos` (lib/database.ts).
 * ABSTRACTION: screens never call Supabase directly.
 *
 * The photo a client sends with a food log is kept with that log: the same
 * shrunk picture the analyser read, stored once the numbers are back, in
 * the private `food-photos` bucket. A photo is only ever shown through a
 * short-lived signed link. The client adds and removes their own; their
 * coach and admins can only look. Kept 30 days (the purge-meal-photos edge
 * function deletes older files). The rules live in
 * supabase/migrations/20261217_food_photos.sql and utils/food-photos.ts.
 *
 * Every call throws on failure; callers show the error (no hidden retries).
 */

import { supabase } from './supabase';
import { newUuid } from '../utils/training-habits';

const BUCKET = 'food-photos';
const URL_SECONDS = 60 * 60;

async function signedInId(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new Error('Not signed in');
  return id;
}

export const foodPhotosDb = {
  /** Store the signed-in person's photo; gives back its path */
  upload: async (photo: Blob): Promise<string> => {
    const userId = await signedInId();
    const path = `${userId}/${newUuid()}.jpg`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, photo, { contentType: 'image/jpeg' });
    if (error) throw error;
    return path;
  },

  /** Delete the signed-in person's own photo files */
  remove: async (paths: string[]): Promise<void> => {
    if (paths.length === 0) return;
    const { error } = await supabase.storage.from(BUCKET).remove(paths);
    if (error) throw error;
  },

  /**
   * Signed links by path, good for an hour (one's own photos, or a
   * client's for staff). A file that is gone is left out.
   */
  urls: async (paths: string[]): Promise<Record<string, string>> => {
    if (paths.length === 0) return {};
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, URL_SECONDS);
    if (error) throw error;
    const out: Record<string, string> = {};
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) out[item.path] = item.signedUrl;
    }
    return out;
  },
};
