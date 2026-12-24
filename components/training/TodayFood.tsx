/**
 * TodayFood - a day's food on Program, as one thin line: calories and
 * protein, each with a bar under it. It is a glance, not the Log screen: the
 * targets, the other numbers and the detail stay there. (Someone with calories
 * and protein both switched off sees their other numbers instead.) Tapping the
 * line opens Log on that day, the place food is typed. `bare` is the same
 * numbers as plain words, for today's block on Week.
 *
 * It reads what Log last saved for an instant first look and never writes
 * that copy: Log may be saving a food while this is loading. A day Log hasn't
 * been to uses this line's own last answer, so it doesn't blank each visit.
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

export default function TodayFood({ date, today, bare = false }: { date: string; today: string; bare?: boolean }) {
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
    <button
      type="button"
      onClick={openLog}
      className={
        bare
          ? 'block w-full text-left rounded-ctrl active:opacity-70'
          : 'block w-full text-left bg-paper-raised rounded-card border border-line px-4 py-2.5 hover:bg-paper-inset/50 active:bg-paper-inset transition-colors duration-150'
      }
    >
      {ready ? (
        <span className="flex flex-wrap items-start gap-x-5 gap-y-2 text-[13px] text-ink-muted tabular-nums">
          {visibility.calories && (
            <Underlined label="Calories" shown={calories.toLocaleString('en-US')} value={calories} target={bare ? 0 : settings.target_calories} />
          )}
          {visibility.protein && (
            <Underlined label="Protein" shown={`${protein}g`} value={protein} target={bare ? 0 : settings.target_protein} />
          )}
          {others?.keys.map((key) => (
            <span key={key} className="whitespace-nowrap">
              {dayAmount(key, Math.round(others[key]))}
            </span>
          ))}
          {others?.note && <span className="first-letter:uppercase">{others.note}</span>}
          {!numbers && (
            <span>{items === 0 ? 'Nothing logged yet' : `${items} ${items === 1 ? 'item' : 'items'} logged`}</span>
          )}
          {failed && <span className="w-full text-xs text-danger">Couldn't refresh. Check your connection.</span>}
        </span>
      ) : !failed ? (
        <span className="block py-0.5" aria-label="Loading today's food">
          <Skeleton className="h-4 w-48" />
        </span>
      ) : (
        <span className="block text-xs text-danger" role="alert">
          Couldn't load {date === today ? "today's" : "that day's"} food. Check your connection.
        </span>
      )}

      {ready && failed && (
        <span className="block text-xs text-danger mt-1.5" role="alert">
          Couldn't refresh your food. These may be old numbers.
        </span>
      )}
      <span className="sr-only">Open the food log</span>
    </button>
  );
}

/** One number with its bar under it, the bar as wide as the words */
function Underlined({ label, shown, value, target }: { label: string; shown: string; value: number; target: number }) {
  return (
    <span className="block whitespace-nowrap">
      {label} <span className="font-medium text-ink">{shown}</span>
      {target > 0 && <span className="sr-only"> of {target}</span>}
      {target > 0 && (
        <span className="block mt-1 h-0.5 rounded-full bg-paper-deep overflow-hidden" aria-hidden="true">
          <span className="block h-full rounded-full bg-clay transition-[width] duration-500" style={{ width: `${targetPercent(value, target)}%` }} />
        </span>
      )}
    </span>
  );
}
