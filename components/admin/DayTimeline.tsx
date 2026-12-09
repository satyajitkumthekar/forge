/**
 * DayTimeline - one day column of a user's food log, rendered as a
 * vertical timeline split into the same meal segments the client sees
 * ("Meal 1, 2, 3"), with per-entry timestamps and gaps between meals.
 * Display-only: totals/colors are pure derivations.
 *
 * Staff always see calories and protein. Carbs and fat appear only for a
 * client who is shown them, as one faint line under the day, each meal and
 * each food; for everyone else this view is unchanged.
 */

import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import type { FoodEntry, MacroVisibility, MealPhoto } from '@/types';
import MealPhotoViewer from '@/components/MealPhotoViewer';
import {
  formatLogTime,
  formatLogGap,
  getCaloriesColor,
  getProteinColor,
} from '@/components/admin/helpers';
import { groupIntoMeals, formatMealTime } from '@/utils/meal-groups';
import { carbsFatLine, carbsFatTotalLine, groupCarbsFatLine, summarizeCarbsFat } from '@/utils/macros';

interface DayTimelineProps {
  dayName: string;
  date: Date;
  entries: FoodEntry[];
  viewMode: 'table' | 'log';
  targetCalories: number;
  targetProtein: number;
  maintenanceCalories: number;
  /** Client's IANA timezone — log times render in THEIR clock */
  timezone?: string | null;
  /** Client's meal photos by meal id (kept 7 days) */
  photos?: Record<string, MealPhoto>;
  /** The client's number switches; only carbs and fat matter here */
  clientVisibility?: MacroVisibility;
  /** Shown under the food (the day's training) */
  footer?: React.ReactNode;
  /** The day's weigh-in in kg; null = none that day; leave out for a
   *  client who has never weighed in (nothing is shown) */
  weightKg?: number | null;
}

export default function DayTimeline({
  dayName,
  date,
  entries,
  viewMode,
  targetCalories,
  targetProtein,
  maintenanceCalories,
  timezone,
  photos,
  clientVisibility,
  footer,
  weightKg,
}: DayTimelineProps) {
  const [viewing, setViewing] = useState<{ photo: MealPhoto; number: number } | null>(null);
  // Calculate totals for this day
  const totalCal = entries.reduce((sum, e) => sum + e.calories, 0);
  const totalPro = entries.reduce((sum, e) => sum + e.protein, 0);

  const meals = useMemo(() => groupIntoMeals(entries), [entries]);

  // Just the optional pair, and only what this client is shown
  const carbsFat: MacroVisibility = {
    calories: false,
    protein: false,
    carbs: clientVisibility?.carbs === true,
    fat: clientVisibility?.fat === true,
  };
  // Null when the switches are off or none of the day's food has the numbers
  const dayCarbsFat = entries.length > 0 ? summarizeCarbsFat(entries, carbsFat) : null;

  const calColor = getCaloriesColor(totalCal, targetCalories, maintenanceCalories);
  const proColor = getProteinColor(totalPro, targetProtein);

  return (
    <div className="w-52 flex-shrink-0">
      {/* Day Header with totals */}
      <div className="mb-2">
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-xs font-semibold tracking-tight text-ink">{dayName} {format(date, 'M/d')}</div>
          {weightKg !== undefined && (
            <div className={`text-[11px] tabular-nums ${weightKg === null ? 'text-ink-faint' : 'font-medium text-ink-soft'}`}>
              {weightKg === null ? 'no weigh-in' : `${weightKg.toFixed(1)} kg`}
            </div>
          )}
        </div>
        {totalCal === 0 ? (
          <div className="text-xs text-ink-faint mt-1">-</div>
        ) : (
          <div className="flex gap-2 mt-1">
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${calColor}`}>
              {totalCal}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${proColor}`}>
              {totalPro.toFixed(0)}g
            </span>
          </div>
        )}
        {dayCarbsFat && (
          <div className="mt-1 text-[11px] text-ink-muted tabular-nums animate-fade-in">
            {carbsFatTotalLine(dayCarbsFat, carbsFat)}
            {/* A total that only covers some of the day's food says so */}
            {dayCarbsFat.note && <div className="text-[10px] text-ink-faint">{dayCarbsFat.note}</div>}
          </div>
        )}
      </div>

      {/* Vertical timeline, one block per meal */}
      <div className="relative pl-5 max-h-48 overflow-y-auto">
        {entries.length > 0 && (
          <span className="absolute left-[3px] top-1 bottom-1 w-px bg-line" />
        )}
        {meals.map((meal, mealIdx) => {
          // Gap is measured from the end of the previous sitting to this one
          const gap = mealIdx > 0 ? formatLogGap(meals[mealIdx - 1].endedAt, meal.startedAt) : null;
          const mealCarbsFat = groupCarbsFatLine(meal.entries, carbsFat);
          return (
            <React.Fragment key={meal.id}>
              {gap && (
                <div className="relative py-0.5">
                  <span className="relative z-10 -ml-5 bg-paper-raised px-1 text-[10px] text-ink-faint tabular-nums">
                    ↓ {gap}
                  </span>
                </div>
              )}
              <div className={`relative ${mealIdx > 0 ? 'pt-1.5' : ''} pb-0.5`}>
                <span className="absolute -left-[18px] top-[5px] h-[9px] w-[9px] rounded-full bg-ink" />
                <div className="flex items-baseline justify-between gap-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted min-w-0">
                    Meal {meal.number}
                    <span className="font-medium normal-case tracking-normal text-ink-faint tabular-nums">
                      {' · '}{formatMealTime(meal, timezone)}
                    </span>
                  </div>
                  <div className="text-[10px] font-semibold text-ink-soft tabular-nums shrink-0">
                    {meal.calories}c · {meal.protein.toFixed(0)}p
                  </div>
                </div>
                {mealCarbsFat && (
                  <div className="text-right text-[10px] text-ink-faint tabular-nums">{mealCarbsFat}</div>
                )}
                {photos?.[meal.id] && (
                  <button
                    onClick={() => setViewing({ photo: photos[meal.id], number: meal.number })}
                    className="mt-1 block rounded-ctrl outline-none focus-visible:ring-1 focus-visible:ring-ink-muted animate-fade-in"
                    aria-label={`View photo of Meal ${meal.number}`}
                  >
                    <img
                      src={photos[meal.id].url}
                      alt=""
                      className="w-12 h-12 rounded-ctrl object-cover border border-line hover:opacity-90 transition-opacity duration-150"
                    />
                  </button>
                )}
              </div>
              {meal.entries.map((entry) => {
                const entryCarbsFat = carbsFatLine(entry, carbsFat);
                return (
                <div key={entry.id} className="relative py-1 animate-entry-in">
                  <span className="absolute -left-[17px] top-[7px] h-[7px] w-[7px] rounded-full border border-line-strong bg-paper-raised" />
                  <div className="flex items-baseline justify-between gap-2">
                    {/* break-words, never truncate: the coach must see full item names */}
                    <div className="text-xs font-medium text-ink min-w-0 flex-1 break-words">
                      {viewMode === 'log' ? (entry.description || entry.name) : entry.name}
                    </div>
                    <div className="text-[10px] text-ink-faint tabular-nums shrink-0">
                      {formatLogTime(entry.created_at, timezone)}
                    </div>
                  </div>
                  <div className="text-[11px] text-ink-muted tabular-nums">
                    {entry.calories}c · {Number(entry.protein).toFixed(0)}p
                  </div>
                  {entryCarbsFat && (
                    <div className="text-[11px] text-ink-faint tabular-nums">{entryCarbsFat}</div>
                  )}
                </div>
                );
              })}
            </React.Fragment>
          );
        })}
      </div>

      {footer}

      <MealPhotoViewer
        photo={viewing?.photo ?? null}
        title={viewing ? `Meal ${viewing.number}, ${dayName} ${format(date, 'M/d')}` : ''}
        onClose={() => setViewing(null)}
      />
    </div>
  );
}
