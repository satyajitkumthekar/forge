/**
 * FoodHeat - "Food" on Progress: two small heat maps of the last five weeks,
 * one for calories and one for protein. One square a day (a week a row,
 * Monday first), coloured the way the Admin grid colours that day, and under
 * each map how many days landed on each colour.
 *
 * Today is an outlined square and isn't counted: the day isn't over, and a
 * half-eaten day would read as far off. Days to come are left blank.
 *
 * A client sees their own food against their own targets, and only the
 * numbers staff let them see (calories, protein). A coach sees the client's
 * food against the targets passed in.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Card from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import {
  getDayStatus,
  getProteinStatus,
  heatMap,
  heatStart,
  totalsByDay,
  type DayStatus,
  type DayTotals,
  type HeatMap,
  type HeatStatus,
} from '@/utils/day-status';
import { dayShort } from '@/utils/training';
import { useMacroVisibility } from '@/utils/use-macro-visibility';

export interface FoodTargets {
  target_calories: number;
  maintenance_calories: number;
  target_protein: number;
}

interface FoodHeatProps {
  userId: string;
  today: string;
  who: 'client' | 'coach';
  /** Coach: the client's targets. A client's own are loaded here. */
  targets?: FoodTargets | null;
  /** Change to reload */
  refreshKey?: number;
}

const WEEKS = 5;
const LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

// Written out in full so Tailwind finds every class
const SQUARE: Record<HeatStatus, string> = {
  good: 'bg-heat-good',
  warn: 'bg-heat-warn',
  alert: 'bg-heat-alert',
  danger: 'bg-heat-danger',
  empty: 'bg-paper-deep',
  today: 'ring-1 ring-inset ring-ink-muted',
  future: '',
};

const LEVELS: Array<{ status: DayStatus; label: string }> = [
  { status: 'good', label: 'On target' },
  { status: 'warn', label: 'Close' },
  { status: 'alert', label: 'Off' },
  { status: 'danger', label: 'Missed' },
  { status: 'empty', label: 'Not logged' },
];

const WORD: Record<HeatStatus, string> = {
  good: 'on target',
  warn: 'close',
  alert: 'off',
  danger: 'missed',
  empty: 'not logged',
  today: 'today',
  future: '',
};

export default function FoodHeat({ userId, today, who, targets: given, refreshKey = 0 }: FoodHeatProps) {
  const visibility = useMacroVisibility();
  const [totals, setTotals] = useState<Record<string, DayTotals> | null>(null);
  const [own, setOwn] = useState<FoodTargets | null>(null);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setFailed(false);
    try {
      const from = heatStart(today, WEEKS);
      const [entries, settings] = await Promise.all([
        who === 'coach' ? db.analytics.getUserFoodEntries(userId, from, today) : db.food.getRange(from, today),
        who === 'coach' ? null : db.settings.get(),
      ]);
      if (id !== request.current) return;
      setTotals(totalsByDay(entries));
      setOwn(settings);
    } catch (err) {
      console.error('[Progress] Food failed:', err);
      if (id === request.current) setFailed(true);
    }
  }, [userId, today, who]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const targets = who === 'coach' ? given ?? null : own;
  // Staff see both; a client only the numbers switched on for them
  const showCalories = who === 'coach' || visibility.calories;
  const showProtein = who === 'coach' || visibility.protein;
  if (!showCalories && !showProtein) return null;
  if (who === 'coach' && !given) return null;

  const both = showCalories && showProtein;

  return (
    <section>
      <div className="flex items-baseline justify-between gap-3 mx-0.5 mb-2">
        <h3 className="text-[13px] font-semibold text-ink">Food</h3>
        <span className="text-xs text-ink-muted">Last {WEEKS} weeks</span>
      </div>
      <Card className="p-4">
        {failed ? (
          <p className="text-xs text-danger" role="alert">
            Food didn't load.{' '}
            <button type="button" onClick={load} className="font-medium underline underline-offset-2 hover:text-ink">
              Try again
            </button>
          </p>
        ) : !totals || !targets ? (
          <div className={`grid gap-x-6 gap-y-5 ${both ? 'grid-cols-2' : 'grid-cols-1'}`} aria-busy="true" aria-label="Loading food">
            {Array.from({ length: both ? 2 : 1 }, (_, i) => (
              <div key={i}>
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-[105px] w-[123px] mt-2" />
              </div>
            ))}
          </div>
        ) : (
          <div className={`grid gap-x-6 gap-y-5 animate-fade-in ${both ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {showCalories && (
              <Heat
                title="Calories"
                map={heatMap(today, WEEKS, (date) => getDayStatus(totals[date]?.calories ?? 0, targets.target_calories, targets.maintenance_calories))}
                valueOf={(date) => (totals[date]?.calories ? `${Math.round(totals[date].calories).toLocaleString('en-US')} kcal` : null)}
              />
            )}
            {showProtein && (
              <Heat
                title="Protein"
                map={heatMap(today, WEEKS, (date) => getProteinStatus(totals[date]?.protein ?? 0, targets.target_protein))}
                valueOf={(date) => (totals[date]?.protein ? `${Math.round(totals[date].protein)} g` : null)}
              />
            )}
          </div>
        )}
      </Card>
    </section>
  );
}

/** One map: its squares, then the days on each colour */
function Heat({ title, map, valueOf }: { title: string; map: HeatMap; valueOf: (date: string) => string | null }) {
  const spoken = LEVELS.map(({ status, label }) => `${map.counts[status]} ${label.toLowerCase()}`).join(', ');
  return (
    <div className="min-w-0">
      <div className="text-xs text-ink-muted">{title}</div>
      <div className="mt-2 flex flex-col sm:flex-row sm:items-end gap-x-5 gap-y-3">
        <div className="inline-grid grid-cols-7 gap-[3px] shrink-0 self-start" role="img" aria-label={`${title}, last ${WEEKS} weeks: ${spoken}`}>
          {LETTERS.map((letter, i) => (
            <span key={i} className="w-[15px] text-center text-[10px] leading-[12px] text-ink-muted" aria-hidden>
              {letter}
            </span>
          ))}
          {map.weeks.flat().map((cell) => {
            const value = cell.status === 'future' ? null : valueOf(cell.date);
            const said = cell.status === 'future' ? undefined : `${dayShort(cell.date)}: ${value ? `${value}, ` : ''}${WORD[cell.status]}`;
            return <span key={cell.date} title={said} className={`w-[15px] h-[15px] rounded-[4px] ${SQUARE[cell.status]}`} aria-hidden />;
          })}
        </div>
        <dl className="w-[123px] space-y-[3px]">
          {LEVELS.map(({ status, label }) => (
            <div key={status} className="flex items-center gap-1.5 text-[11px] leading-[15px]">
              <span className={`w-[9px] h-[9px] rounded-[2.5px] shrink-0 ${SQUARE[status]}`} aria-hidden />
              <dt className="flex-1 min-w-0 text-ink-muted">{label}</dt>
              <dd className="tabular-nums font-medium text-ink">{map.counts[status]}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
