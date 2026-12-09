/**
 * useWeighIns - the signed-in client's weigh-ins for the Track screen.
 * Cache first (per-user cache, so the button shows its number instantly),
 * then fresh from the server whenever `refreshKey` changes (tab focus).
 * Saving and removing go straight to the server and update the list only
 * once it has answered; a failure throws back to the sheet, which shows it.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { db } from '@/lib/database';
import { CACHE_KEYS, getCached, setCached } from '@/lib/enhanced-cache';
import { addDaysYMD, appToday } from '@/utils/date';
import { normalise, type WeighIn } from '@/utils/weight';

const TTL = 30 * 60 * 1000;
/** As far back as a weigh-in can be logged (the server allows 400 days) */
const HISTORY_DAYS = 400;

export function useWeighIns(refreshKey: number) {
  const [points, setPoints] = useState<WeighIn[] | null>(() => getCached<WeighIn[]>(CACHE_KEYS.weighIns));
  const [failed, setFailed] = useState(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const store = useCallback((next: WeighIn[]) => {
    setCached(CACHE_KEYS.weighIns, next, TTL);
    if (live.current) setPoints(next);
  }, []);

  const load = useCallback(async () => {
    try {
      const fresh = await db.weight.mine(addDaysYMD(appToday(), -HISTORY_DAYS));
      store(fresh);
      if (live.current) setFailed(false);
    } catch (err) {
      // Signed out: the app is already on its way to the sign-in screen
      if ((err as Error | null)?.message === 'Not signed in') return;
      console.error('[Weight] Load failed:', err);
      if (live.current) setFailed(true);
    }
  }, [store]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const save = useCallback(
    async (date: string, kg: number) => {
      await db.weight.save(date, kg);
      const current = getCached<WeighIn[]>(CACHE_KEYS.weighIns) ?? points ?? [];
      store(normalise([...current.filter((p) => p.date !== date), { date, kg }]));
    },
    [points, store]
  );

  const remove = useCallback(
    async (date: string) => {
      await db.weight.remove(date);
      const current = getCached<WeighIn[]>(CACHE_KEYS.weighIns) ?? points ?? [];
      store(current.filter((p) => p.date !== date));
    },
    [points, store]
  );

  return { points, failed, reload: load, save, remove };
}
