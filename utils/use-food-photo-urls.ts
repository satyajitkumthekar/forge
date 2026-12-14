/**
 * useFoodPhotoUrls - signed links for food photos, by path.
 *
 * Links are asked for in one call and remembered for most of their hour, so
 * opening the same food again (or another food from the same plate) shows
 * the photo at once. For each path asked for:
 *   not in the result  still loading
 *   null               the file is gone, or the link could not be made
 *   a string           the link
 *
 * A screen left open keeps its photos: a little before its links run out,
 * new ones are asked for, and the old ones stay on screen until they come.
 */

import { useEffect, useState } from 'react';
import { db } from '@/lib/database';

/** Links last an hour; ask again a little before that */
const REMEMBER_MS = 50 * 60 * 1000;
/** After a failure, try again on the next look rather than at once */
const RETRY_AFTER_MS = 30 * 1000;
/** Never ask for new links more often than this */
const RENEW_MIN_WAIT_MS = 5 * 1000;

const remembered = new Map<string, { url: string | null; until: number }>();

/** True while the answer remembered for a path can be used without asking */
const isFresh = (path: string, now: number): boolean => (remembered.get(path)?.until ?? 0) > now;

/** Drop a photo's link once the photo is removed */
export function forgetFoodPhotoUrl(path: string): void {
  remembered.delete(path);
}

export function useFoodPhotoUrls(paths: string[]): Record<string, string | null> {
  const [, redraw] = useState(0);
  // Goes up when the links on screen are about to run out
  const [due, setDue] = useState(0);
  const key = paths.join('|');

  useEffect(() => {
    if (paths.length === 0) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    // Ask again when the first link here is about to run out. Only links
    // that were made are renewed: after a failure nothing is scheduled, it
    // is asked again on the next look.
    const renewWhenDue = () => {
      let soonest = Infinity;
      for (const path of paths) {
        const hit = remembered.get(path);
        if (hit && hit.url !== null) soonest = Math.min(soonest, hit.until);
      }
      if (!Number.isFinite(soonest)) return;
      const wait = Math.max(RENEW_MIN_WAIT_MS, soonest - Date.now());
      timer = setTimeout(() => {
        if (!cancelled) setDue((n) => n + 1);
      }, wait);
    };

    const now = Date.now();
    const missing = paths.filter((path) => !isFresh(path, now));
    if (missing.length === 0) {
      renewWhenDue();
    } else {
      db.foodPhotos
        .urls(missing)
        .then((urls) => {
          const until = Date.now() + REMEMBER_MS;
          for (const path of missing) remembered.set(path, { url: urls[path] ?? null, until });
          if (!cancelled) renewWhenDue();
        })
        .catch((err) => {
          console.error('Could not load food photos:', err);
          const until = Date.now() + RETRY_AFTER_MS;
          // A link already on screen stays; one never made reads as gone
          for (const path of missing) remembered.set(path, { url: remembered.get(path)?.url ?? null, until });
        })
        .finally(() => {
          if (!cancelled) redraw((n) => n + 1);
        });
    }

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // The joined paths stand for the list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, due]);

  // What is remembered is shown even past its time: asking again is the
  // effect's job, and a photo on screen never turns back into "loading"
  const out: Record<string, string | null> = {};
  for (const path of paths) {
    const hit = remembered.get(path);
    if (hit) out[path] = hit.url;
  }
  return out;
}
