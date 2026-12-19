/**
 * DayTimeline - one day column of an open client row on the Admin page:
 * the day and its weigh-in, the calorie and protein pills in their faint
 * adherence colours, then each meal ("Meal 1 · 8:05 AM", in the same meal
 * segments the client sees) with the meal's own calories and protein on the
 * right of that line, then each food and its calories and protein.
 * Display-only: totals and colours are pure derivations.
 *
 * Table shows each food's name. Log shows what the client typed, the time,
 * and under it how the app worked the food out: the amount it took and what
 * it assumed (foods the app analysed carry this; shortcuts have none).
 * A note or photo that became several foods shows the client's own sentence
 * once, in quotes, above the first of them.
 * Staff always see calories and protein. Carbs and fat appear only for a
 * client who is shown them, as one quiet line under the day, each meal and
 * each food.
 * A meal logged from a photo shows it as a small picture under the meal's
 * name, which opens large (kept 30 days, see utils/food-photos.ts).
 * A future day shows only its plan: no food part, no "No food logged".
 */

import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import type { FoodEntry, MacroVisibility } from '@/types';
import FoodPhotoViewer from '@/components/FoodPhotoViewer';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatLogTime, getCaloriesColor, getProteinColor } from '@/components/admin/helpers';
import { groupIntoMeals, formatMealTime } from '@/utils/meal-groups';
import { carbsFatLine, carbsFatTotalLine, groupCarbsFatLine, summarizeCarbsFat } from '@/utils/macros';
import { photosOf } from '@/utils/food-photos';
import { staffWorkedOutLine, typedNotes } from '@/utils/plate';
import { useFoodPhotoUrls } from '@/utils/use-food-photo-urls';
import { useWeightUnit } from '@/lib/weight-unit';
import { weightWords } from '@/utils/weight';

interface DayTimelineProps {
  dayName: string;
  date: Date;
  entries: FoodEntry[];
  viewMode: 'table' | 'log';
  targetCalories: number;
  targetProtein: number;
  maintenanceCalories: number;
  /** Client's IANA timezone: log times read in THEIR clock */
  timezone?: string | null;
  /** The client's number switches; only carbs and fat matter here */
  clientVisibility?: MacroVisibility;
  /** The day's weigh-in in kg; null or left out: none that day */
  weightKg?: number | null;
  /** Today: marked "· today" */
  isToday?: boolean;
  /** After today: only the plan shows */
  isFuture?: boolean;
}

const pill = 'h-[22px] px-2 rounded-full text-xs font-medium inline-flex items-center tabular-nums';

/** How tall a day's meals get before they scroll: about five foods in either
 *  view. Log is taller, as each food also carries what the app assumed. */
const MEALS_MAX_HEIGHT = { table: 240, log: 420 };

export default function DayTimeline({
  dayName,
  date,
  entries,
  viewMode,
  targetCalories,
  targetProtein,
  maintenanceCalories,
  timezone,
  clientVisibility,
  weightKg,
  isToday = false,
  isFuture = false,
}: DayTimelineProps) {
  const [viewing, setViewing] = useState<{ path: string; created_at: string; number: number } | null>(null);
  const unit = useWeightUnit();
  const totalCal = entries.reduce((sum, e) => sum + e.calories, 0);
  const totalPro = entries.reduce((sum, e) => sum + e.protein, 0);

  const meals = useMemo(() => groupIntoMeals(entries), [entries]);
  // The photos the day's foods were logged from: one set of links for the day
  const photoPaths = useMemo(() => photosOf(entries).map((photo) => photo.path), [entries]);
  const photoUrls = useFoodPhotoUrls(photoPaths);
  const viewingUrl = viewing ? photoUrls[viewing.path] : null;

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
  const hasFood = entries.length > 0;
  const dayLabel = `${dayName} ${format(date, 'd')}`;

  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-1.5">
        <span className="text-[13px] font-semibold text-ink whitespace-nowrap">
          {dayLabel}
          {isToday && <span className="font-normal text-ink-muted"> · today</span>}
        </span>
        {weightKg != null && <span className="text-xs text-ink-muted tabular-nums whitespace-nowrap">{weightWords(weightKg, unit)}</span>}
      </div>

      {hasFood ? (
        <>
          <div className="flex flex-wrap gap-1 mt-2">
            <span className={`${pill} ${calColor}`}>{totalCal.toLocaleString('en-US')}</span>
            <span className={`${pill} ${proColor}`}>{totalPro.toFixed(0)}g</span>
          </div>
          {dayCarbsFat && (
            <div className="mt-1 text-[11px] text-ink-muted tabular-nums animate-fade-in">
              {carbsFatTotalLine(dayCarbsFat, carbsFat)}
              {/* A total that only covers some of the day's food says so */}
              {dayCarbsFat.note && <div>{dayCarbsFat.note}</div>}
            </div>
          )}

          {/* A long day scrolls inside its own column, so an open row stays short */}
          <div className="overflow-y-auto" style={{ maxHeight: MEALS_MAX_HEIGHT[viewMode] }}>
          {meals.map((meal, mealIdx) => {
            // A link that is null is a file that is gone: nothing is drawn for it
            const mealPhotos = photosOf(meal.entries).filter((photo) => photoUrls[photo.path] !== null);
            // Null unless this client is shown carbs or fat and the meal has them
            const mealCarbsFat = groupCarbsFatLine(meal.entries, carbsFat);
            // What the client wrote for a log that became several foods
            const said = viewMode === 'log' ? typedNotes(meal.entries) : [];
            return (
              <div key={meal.id} className={mealIdx === 0 ? 'mt-2' : 'mt-2.5'}>
                {/* The meal and its time, with the meal's own total on the right.
                    In a narrow column the total drops to its own line, still right */}
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[11px] leading-[1.35] tabular-nums">
                  <span className="text-ink-muted">
                    Meal {meal.number} · {formatMealTime(meal, timezone)}
                  </span>
                  <span className="ml-auto whitespace-nowrap font-medium text-ink">
                    {meal.calories.toLocaleString('en-US')} · {meal.protein.toFixed(0)}g
                  </span>
                </div>
                {mealCarbsFat && (
                  <div className="text-right text-[11px] leading-[1.35] text-ink-muted tabular-nums">{mealCarbsFat}</div>
                )}
                {mealPhotos.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {mealPhotos.map((photo) => {
                      const url = photoUrls[photo.path];
                      if (!url) return <Skeleton key={photo.path} className="w-10 h-10 rounded-ctrl" />;
                      return (
                        <button
                          key={photo.path}
                          onClick={() => setViewing({ ...photo, number: meal.number })}
                          className="block rounded-ctrl outline-none focus-visible:ring-1 focus-visible:ring-ink-muted animate-fade-in"
                          aria-label={`View photo of Meal ${meal.number}`}
                        >
                          <img
                            src={url}
                            alt=""
                            className="w-10 h-10 rounded-ctrl object-cover border border-line hover:opacity-90 transition-opacity duration-150"
                          />
                        </button>
                      );
                    })}
                  </div>
                )}
                {meal.entries.map((entry, i) => {
                  const entryCarbsFat = carbsFatLine(entry, carbsFat);
                  const shown = viewMode === 'log' ? entry.description || entry.name : entry.name;
                  const worked = viewMode === 'log' ? staffWorkedOutLine(entry.analysis, shown) : null;
                  return (
                    <div key={entry.id} className={`py-[5px] animate-entry-in ${i > 0 ? 'border-t border-line-divider' : ''}`}>
                      {said[i] && (
                        <div className="mb-1 text-[11px] leading-[1.35] text-ink-muted break-words">“{said[i]}”</div>
                      )}
                      {/* break-words, never truncate: the coach must see full item names */}
                      <div className="text-xs leading-[1.3] text-ink break-words">
                        {shown}
                      </div>
                      <div className="text-[11px] text-ink-muted tabular-nums">
                        {entry.calories.toLocaleString('en-US')} · {Number(entry.protein).toFixed(0)}g
                        {viewMode === 'log' && ` · ${formatLogTime(entry.created_at, timezone)}`}
                      </div>
                      {entryCarbsFat && <div className="text-[11px] text-ink-muted tabular-nums">{entryCarbsFat}</div>}
                      {/* What the app took the food to be and what it assumed */}
                      {worked && <div className="mt-0.5 text-[11px] leading-[1.35] text-ink-muted break-words">{worked}</div>}
                    </div>
                  );
                })}
              </div>
            );
          })}
          </div>
        </>
      ) : (
        !isFuture && <div className="text-xs text-ink-muted mt-2">No food logged</div>
      )}

      <FoodPhotoViewer
        photo={viewing && viewingUrl ? { url: viewingUrl, created_at: viewing.created_at } : null}
        title={viewing ? `Meal ${viewing.number}, ${dayLabel}` : ''}
        onClose={() => setViewing(null)}
      />
    </div>
  );
}
