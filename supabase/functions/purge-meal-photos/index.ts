/**
 * Supabase Edge Function: Purge Meal Photos
 * Deletes photos that are past their keep-by date. Two kinds:
 *
 *  1. Food photos (the photo a food log was sent with), kept 30 days. They
 *     have no table of their own, so the files in the `food-photos` bucket
 *     say how old they are: each client's folder is listed oldest first and
 *     everything older than the cutoff is removed. Foods keep their pointer;
 *     the app never shows a photo past 30 days.
 *  2. The older per-meal photos, kept 7 days: the files first (through the
 *     Storage API, since SQL can't remove storage files), then their rows.
 *     The app no longer adds these; the pass stays for any still stored.
 *
 * Called daily by pg_cron (see migrations/20261020_meal_photos.sql).
 * SECURITY: deployed without JWT verification; the x-purge-secret header
 * must match the Vault secret (checked by check_meal_photos_purge_secret).
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { expiredNames } from './expired.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const DAY_MS = 24 * 60 * 60 * 1000;
const MEAL_KEEP_DAYS = 7;
const FOOD_KEEP_DAYS = 30;
const FOOD_BUCKET = 'food-photos';
// Storage list() and remove() take up to 1000 names per call
const BATCH = 1000;

// deno-lint-ignore no-explicit-any
type Admin = any;

/** Food photos: every client's folder, oldest files first */
async function purgeFoodPhotos(admin: Admin, cutoffMs: number): Promise<number> {
  let purged = 0;
  let offset = 0;

  while (true) {
    const { data: folders, error } = await admin.storage.from(FOOD_BUCKET).list('', { limit: BATCH, offset });
    if (error) throw error;
    if (!folders || folders.length === 0) break;

    for (const folder of folders) {
      // A client's folder has no id; a stray file at the top is not ours to judge
      if (folder.id) continue;

      while (true) {
        const { data: files, error: listError } = await admin.storage
          .from(FOOD_BUCKET)
          .list(folder.name, { limit: BATCH, sortBy: { column: 'created_at', order: 'asc' } });
        if (listError) throw listError;
        const listed = files ?? [];

        const old = expiredNames(listed, cutoffMs).map((name) => `${folder.name}/${name}`);
        if (old.length === 0) break;

        const { error: removeError } = await admin.storage.from(FOOD_BUCKET).remove(old);
        if (removeError) throw removeError;
        purged += old.length;

        // Oldest first: a page that was not all old has reached the photos still kept
        if (old.length < listed.length || listed.length < BATCH) break;
      }
    }

    if (folders.length < BATCH) break;
    offset += BATCH;
  }

  return purged;
}

/** The older per-meal photos: files first, then their rows */
async function purgeMealPhotos(admin: Admin, cutoff: string): Promise<number> {
  let purged = 0;

  while (true) {
    const { data: rows, error } = await admin
      .from('meal_photos')
      .select('meal_group_id, path')
      .lt('created_at', cutoff)
      .limit(BATCH);
    if (error) throw error;
    if (!rows || rows.length === 0) break;

    const { error: removeError } = await admin.storage
      .from('meal-photos')
      .remove(rows.map((row: { path: string }) => row.path));
    if (removeError) throw removeError;

    const { error: deleteError } = await admin
      .from('meal_photos')
      .delete()
      .in('meal_group_id', rows.map((row: { meal_group_id: string }) => row.meal_group_id));
    if (deleteError) throw deleteError;

    purged += rows.length;
    if (rows.length < BATCH) break;
  }

  return purged;
}

serve(async (req: Request) => {
  const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const secret = req.headers.get('x-purge-secret');
  const { data: allowed } = secret
    ? await admin.rpc('check_meal_photos_purge_secret', { candidate: secret })
    : { data: false };
  if (!allowed) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  const now = Date.now();
  const result: { food_purged: number; purged: number; errors: string[] } = { food_purged: 0, purged: 0, errors: [] };

  // Each kind on its own: a failure in one never stops the other
  try {
    result.food_purged = await purgeFoodPhotos(admin, now - FOOD_KEEP_DAYS * DAY_MS);
  } catch (err) {
    console.error('Food photo purge failed:', err);
    result.errors.push(`food photos: ${String((err as Error)?.message ?? err)}`);
  }

  try {
    result.purged = await purgeMealPhotos(admin, new Date(now - MEAL_KEEP_DAYS * DAY_MS).toISOString());
  } catch (err) {
    console.error('Meal photo purge failed:', err);
    result.errors.push(`meal photos: ${String((err as Error)?.message ?? err)}`);
  }

  console.log(
    `Purged ${result.food_purged} food photos older than ${FOOD_KEEP_DAYS} days and ${result.purged} meal photos older than ${MEAL_KEEP_DAYS} days`
  );
  return new Response(JSON.stringify(result), {
    status: result.errors.length > 0 ? 500 : 200,
    headers: { 'Content-Type': 'application/json' },
  });
});
