/**
 * Food photos: the photo a client sends with a food log is kept with that
 * log for 30 days, for the client and their coach to look at. Every food
 * logged from one photo points at the same file (food_entries.photo_path).
 *
 * The rules for what may be kept and what may be shown, kept apart from the
 * screens so they can be tested on their own. No imports that run code.
 * Storage itself is in lib/db-food-photos.ts.
 */

import type { FoodEntry } from '@/types';

/** A photo is deleted after this many days, and never shown past them */
export const FOOD_PHOTO_KEEP_DAYS = 30;
/** The storage folder takes JPEGs up to this size */
export const FOOD_PHOTO_MAX_BYTES = 2 * 1024 * 1024;

const DAY_MS = 24 * 60 * 60 * 1000;

type PhotoRow = Pick<FoodEntry, 'photo_path' | 'user_id' | 'created_at'>;

/** A photo to show: where its file is, and when it was logged */
export interface FoodPhotoRef {
  path: string;
  created_at: string;
}

/**
 * The photo a food was logged from, if there is one to show: the path must
 * sit in the food owner's own folder, and the log must be inside the days
 * photos are kept. Null otherwise.
 */
export function photoPathOf(entry: PhotoRow, now: number = Date.now()): string | null {
  const path = entry.photo_path;
  if (typeof path !== 'string' || path === '') return null;
  if (!entry.user_id || !path.startsWith(`${entry.user_id}/`)) return null;
  const age = now - new Date(entry.created_at).getTime();
  // A date that cannot be read gives NaN, which is not inside the window
  if (!(age < FOOD_PHOTO_KEEP_DAYS * DAY_MS)) return null;
  return path;
}

/** The different photos among some foods, in the order they were logged */
export function photosOf(entries: PhotoRow[], now: number = Date.now()): FoodPhotoRef[] {
  const seen = new Set<string>();
  const out: FoodPhotoRef[] = [];
  for (const entry of entries) {
    const path = photoPathOf(entry, now);
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push({ path, created_at: entry.created_at });
  }
  return out;
}

/** Whole days until a photo is deleted, never less than 1 */
export function photoDaysLeft(createdAt: string, now: number = Date.now()): number {
  const age = now - new Date(createdAt).getTime();
  const left = Math.ceil(FOOD_PHOTO_KEEP_DAYS - age / DAY_MS);
  return Number.isFinite(left) ? Math.min(FOOD_PHOTO_KEEP_DAYS, Math.max(1, left)) : 1;
}

/** "Deleted in 1 day" / "Deleted in 23 days" */
export function deletedInLine(createdAt: string, now: number = Date.now()): string {
  const left = photoDaysLeft(createdAt, now);
  return `Deleted in ${left} ${left === 1 ? 'day' : 'days'}`;
}

/**
 * Only the shrunk JPEG is kept. When a phone could not shrink the photo the
 * original went to the analyser instead, and that one is not stored.
 */
export function canKeepPhoto(photo: { type: string; size: number } | null | undefined): boolean {
  return !!photo && photo.type === 'image/jpeg' && photo.size > 0 && photo.size <= FOOD_PHOTO_MAX_BYTES;
}

/**
 * True when no food left in the list points at this photo, so its file can
 * go too (a plate's foods share one photo; deleting one food keeps it).
 */
export function photoIsUnused(path: string, remaining: Pick<FoodEntry, 'photo_path'>[]): boolean {
  return !remaining.some((entry) => entry.photo_path === path);
}
