/**
 * TodayFood - a day's food on Program: calories and protein side by side, each
 * with a bar under it. It is a glance, not the Log screen: the targets, the
 * other numbers and the detail stay there. (Someone with calories and protein
 * both switched off sees their other numbers instead.) A tap opens Log on that
 * day, the place food is typed.
 *
 * It reads what Log last saved for an instant first look and never writes
 * that copy: Log may be saving a food while this is loading. A day Log hasn't
 * been to uses this one's own last answer, so it doesn't blank each visit.
 */

import React, { useCallback, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { dayAmount, summarizeOptional, targetPercent } from '@/utils/macros';
import { askLogFor } from '@/utils/open-log';
import { useMacroVisibility } from '@/utils/use-macro-visibility';
import type { FoodEntry, UserSettings } from '@/types';

export default function TodayFood({ date, today }: { date: string; today: string }) {
  const router = useRouter();
  const visibility = useMacroVisibility();
  const own = () => getCached<{ entries: FoodEntry[]; settings: UserSettings }>(CACHE_KEYS.todayFood(date));
  const kept = () => getCached<FoodEntry[]>(CACHE_KEYS.entries(date)) ?? own()?.entries ?? null;
  const [entries, setEntries] = useState<FoodEntry[] | null>(kept);
  const [settings, setSettings] = useState<UserSettings | null>(() => getCached<UserSettings>(CACHE_KEYS.settings) ?? own()?.settings ?? null);
  const [failed, setFailed] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      setFailed(false);
      setEntries(kept());
      Promise.all([db.food.getByDate(date), db.settings.get()])
        .then(([freshEntries, freshSettings]) => {
          if (!live) return;
          setEntries(freshEntries);
          setSettings(freshSettings);
          setCached(CACHE_KEYS.todayFood(date), { entries: freshEntries, settings: freshSettings });
        })
        .catch(() => {
          if (live) setFailed(true);
        });
      return () => {
        live = false;
      };
    }, [date])
  );

  const openLog = () => {
    askLogFor(date);
    router.navigate('/(tabs)');
  };

  const ready = entries !== null && settings !== null;
  const items = entries?.length ?? 0;
  const calories = Math.round(entries?.reduce((sum, e) => sum + (e.calories || 0), 0) ?? 0);
  const protein = Math.round((entries?.reduce((sum, e) => sum + (e.protein || 0), 0) ?? 0) * 10) / 10;
  // The other numbers only when neither of the two main ones is switched on
  const others = entries && !visibility.calories && !visibility.protein ? summarizeOptional(entries, visibility) : null;
  const numbers = visibility.calories || visibility.protein || others !== null;

  return (
    <button type="button" onClick={openLog} className="block w-full mt-3 py-1 text-left rounded-ctrl active:opacity-70 transition-opacity duration-150">
      {ready ? (
        <span className="flex gap-x-6 text-sm text-ink-muted tabular-nums">
          {visibility.calories && <Bar label="Calories" shown={calories.toLocaleString('en-US')} value={calories} target={settings.target_calories} />}
          {visibility.protein && <Bar label="Protein" shown={`${protein}g`} value={protein} target={settings.target_protein} />}
          {others && (
            <span className="flex flex-wrap gap-x-5 gap-y-1">
              {others.keys.map((key) => (
                <span key={key} className="whitespace-nowrap">
                  {dayAmount(key, Math.round(others[key]))}
                </span>
              ))}
              {others.note && <span className="first-letter:uppercase">{others.note}</span>}
            </span>
          )}
          {!numbers && <span>{items === 0 ? 'Nothing logged yet' : `${items} ${items === 1 ? 'item' : 'items'} logged`}</span>}
        </span>
      ) : !failed ? (
        <FoodSkeleton />
      ) : (
        <span className="block text-xs text-danger" role="alert">
          Couldn't load {date === today ? "today's" : "that day's"} food. Check your connection.
        </span>
      )}

      {ready && failed && (
        <span className="block text-xs text-danger mt-2" role="alert">
          Couldn't refresh your food. These may be old numbers.
        </span>
      )}
      <span className="sr-only">Open the food log</span>
    </button>
  );
}

/** One number over its bar; no target, no bar */
function Bar({ label, shown, value, target }: { label: string; shown: string; value: number; target: number }) {
  return (
    <span className="block min-w-0 flex-1">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span>{label}</span>
        <span className="text-[15px] font-medium text-ink">
          {shown}
          {target > 0 && <span className="sr-only"> of {target}</span>}
        </span>
      </span>
      {target > 0 && (
        <span className="block mt-2 h-1 rounded-full bg-paper-deep overflow-hidden" aria-hidden="true">
          <span className="block h-full rounded-full bg-clay transition-[width] duration-500" style={{ width: `${targetPercent(value, target)}%` }} />
        </span>
      )}
    </span>
  );
}

/** Two bars while the food loads, as tall as the real ones */
export function FoodSkeleton() {
  return (
    <span className="flex gap-x-6" aria-label="Loading the food">
      {[0, 1].map((i) => (
        <span key={i} className="block flex-1">
          <Skeleton className="h-[22px] w-24" />
          <Skeleton className="h-1 w-full mt-2" />
        </span>
      ))}
    </span>
  );
}
