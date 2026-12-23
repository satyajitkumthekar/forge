/**
 * Totals Component - Daily Macro Progress
 * The day's calories and protein as two big numbers side by side, each with
 * its name above, its target beside it and a thin bar underneath. Each shows
 * only when staff let this person see that number.
 *
 * The bar is always the app's one accent colour (clay). How the day is going
 * against the target (on track, a little off, off, well off) is still worked
 * out by the same rules as before (see getCalorieStatus and
 * getProteinStatus) and is read out after the numbers for screen readers.
 *
 * OptionalTotals is the day's optional carbs, fat and saturated fat: one quiet
 * line that sits under the numbers. One that staff gave a target gets a
 * hairline clay bar under its words, showing how full it is; it never changes
 * colour, and stays full when over.
 */

import React from 'react';
import { useCountUp } from '@/utils/use-count-up';
import {
  dayAmount,
  optionalTotalLine,
  summarizeOptional,
  targetPercent,
  DEFAULT_MACRO_VISIBILITY,
  MACRO_LABELS,
  type OptionalTargets,
} from '@/utils/macros';
import type { FoodEntry, MacroVisibility } from '@/types';

interface TotalsProps {
  entries: FoodEntry[];
  targetCalories: number;
  targetProtein: number;
  maintenanceCalories?: number;
  /** Which rings to draw; both when omitted */
  visibility?: MacroVisibility;
  /** Smaller numbers and thinner bars, for a summary on another screen */
  compact?: boolean;
}

/**
 * "Carbs 182g · Fat 61g · Sat fat 20g" for the day, with whichever of them
 * the person is shown. Renders nothing when they are shown none, or when
 * none of the day's food has the numbers. A day where only some food has
 * them says so ("counting 3 of 5 foods"), so a partial total never passes
 * for the whole day.
 *
 * With a target on at least one of them, each number stands on its own and
 * the ones with a target are underlined by their bar. The note then gets its
 * own line below.
 */
export function OptionalTotals({
  entries,
  visibility,
  targets,
  compact = false,
}: {
  entries: FoodEntry[];
  visibility: MacroVisibility;
  targets: OptionalTargets;
  /** Tighter and smaller, under the compact totals */
  compact?: boolean;
}) {
  const summary = summarizeOptional(entries, visibility);
  // Display-only animated values (hooks run every render, line or not)
  const carbs = useCountUp(Math.round(summary?.carbs ?? 0));
  const fat = useCountUp(Math.round(summary?.fat ?? 0));
  const saturated_fat = useCountUp(Math.round(summary?.saturated_fat ?? 0));

  if (!summary) return null;

  const shown = { carbs, fat, saturated_fat };

  if (summary.keys.some((key) => targets[key] !== null)) {
    return (
      <div className="mt-[13px] text-[13px] leading-[1.4] text-ink-muted tabular-nums animate-fade-in">
        <div className="flex flex-wrap gap-x-[18px] gap-y-2">
          {summary.keys.map((key) => {
            const target = targets[key];
            if (target === null) return <div key={key}>{dayAmount(key, shown[key])}</div>;
            return (
              <div
                key={key}
                role="img"
                aria-label={`${MACRO_LABELS[key].name} ${Math.round(summary[key])} of ${target} grams`}
                className="whitespace-nowrap"
              >
                {dayAmount(key, shown[key])}
                <div className="mt-1 h-0.5 rounded-full bg-paper-deep overflow-hidden">
                  <div
                    className="h-full rounded-full bg-clay transition-[width] duration-500"
                    style={{ width: `${targetPercent(summary[key], target)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
        {summary.note && <div className="mt-1.5 text-xs first-letter:uppercase">{summary.note}</div>}
      </div>
    );
  }

  return (
    <div className={`${compact ? 'mt-1.5 text-xs' : 'mt-3 text-[13px]'} text-ink-muted tabular-nums animate-fade-in`}>
      {optionalTotalLine(shown, summary.keys)}
      {summary.note && <span>, {summary.note}</span>}
    </div>
  );
}

type Status = 'none' | 'good' | 'warn' | 'alert' | 'danger';

/** Read out after the numbers */
const CALORIE_WORDS: Record<Status, string> = {
  none: '',
  good: 'on track',
  warn: 'a little off target',
  alert: 'off target',
  danger: 'well off target',
};

const PROTEIN_WORDS: Record<Status, string> = {
  none: '',
  good: 'on track',
  warn: 'a little low',
  alert: 'low',
  danger: 'very low',
};

const formatNumber = (n: number) => n.toLocaleString('en-US');

interface StatProps {
  /** 0 to 100 */
  percentage: number;
  value: string;
  target: string;
  label: string;
  description: string;
  compact?: boolean;
}

function Stat({ percentage, value, target, label, description, compact }: StatProps) {
  return (
    <div role="img" aria-label={description} className="min-w-0">
      <div className={`${compact ? 'text-xs' : 'text-[13px]'} text-ink-muted`} aria-hidden="true">
        {label}
      </div>
      <div className={`mt-0.5 flex flex-wrap items-baseline ${compact ? 'gap-x-1' : 'gap-x-[7px]'}`} aria-hidden="true">
        <span className={compact ? 'text-[15px] font-semibold text-ink tabular-nums' : 't-num'}>{value}</span>
        <span className={`${compact ? 'text-xs' : 'text-[13px]'} tabular-nums text-ink-muted whitespace-nowrap`}>{target}</span>
      </div>
      <div className={`${compact ? 'mt-1 h-[3px]' : 'mt-2.5 h-1'} rounded-full bg-paper-deep overflow-hidden`} aria-hidden="true">
        <div className="h-full rounded-full bg-clay transition-[width] duration-500" style={{ width: `${percentage}%` }} />
      </div>
    </div>
  );
}

export default function Totals({
  entries,
  targetCalories,
  targetProtein,
  maintenanceCalories,
  visibility = DEFAULT_MACRO_VISIBILITY,
  compact = false,
}: TotalsProps) {
  // Calculate totals
  const totals = entries.reduce(
    (acc, entry) => ({
      calories: acc.calories + (entry.calories || 0),
      protein: acc.protein + (entry.protein || 0)
    }),
    { calories: 0, protein: 0 }
  );

  const caloriePercentage = targetCalories > 0 ? Math.min((totals.calories / targetCalories) * 100, 100) : 0;
  const proteinPercentage = targetProtein > 0 ? Math.min((totals.protein / targetProtein) * 100, 100) : 0;

  // Display-only animated values (logic above always uses the real totals)
  const shownCalories = useCountUp(Math.round(totals.calories));
  const shownProtein = useCountUp(Math.round(totals.protein * 10) / 10, { decimals: 1 });

  const getCalorieStatus = (): Status => {
    if (totals.calories === 0) return 'none';
    if (targetCalories === 0) return 'none';

    // If maintenanceCalories not provided, use simple logic
    if (!maintenanceCalories) {
      const percentOfTarget = (totals.calories / targetCalories) * 100;
      if (percentOfTarget > 100) return 'danger';
      if (percentOfTarget > 90) return 'warn';
      return 'good';
    }

    const isDeficit = targetCalories < maintenanceCalories;  // Cutting
    const isSurplus = targetCalories > maintenanceCalories;  // Bulking

    const diff = totals.calories - targetCalories;
    const percentDiff = (diff / targetCalories) * 100;  // Positive = above, negative = below

    // Determine if we're on the "aligned" side (good direction)
    const isAligned = (isDeficit && diff < 0) || (isSurplus && diff > 0);

    if (isAligned) {
      // ALIGNED SIDE (good direction) - Gradual thresholds
      const absDiff = Math.abs(percentDiff);
      if (absDiff <= 10) return 'good';   // 0-10%
      if (absDiff <= 20) return 'warn';   // 10-20%
      if (absDiff <= 30) return 'alert';  // 20-30%
      return 'danger';                    // >30%
    } else {
      // NON-ALIGNED SIDE (bad direction) - Strict threshold
      const absDiff = Math.abs(percentDiff);
      if (absDiff <= 5) return 'good';    // 0-5% tolerance
      return 'danger';                    // >5%
    }
  };

  const getProteinStatus = (): Status => {
    if (totals.protein === 0) return 'none';
    if (targetProtein === 0) return 'none';

    // Calculate percentage below target
    const percentBelow = ((targetProtein - totals.protein) / targetProtein) * 100;

    // 10% grace below target stays on track: matches the gate's protein floor
    if (percentBelow <= 10) return 'good';   // at/above target or 0-10% below
    if (percentBelow <= 20) return 'warn';   // 10-20% below
    if (percentBelow <= 30) return 'alert';  // 20-30% below
    return 'danger';                         // >30% below
  };

  const calorieStatus = getCalorieStatus();
  const proteinStatus = getProteinStatus();
  const describe = (name: string, amount: string, target: string, word: string) =>
    `${name} ${amount} of ${target}${word ? `, ${word}` : ''}`;

  return (
    <div className={`grid grid-cols-2 ${compact ? 'gap-x-4' : 'gap-x-[22px]'}`}>
      {visibility.calories && (
        <Stat
          compact={compact}
          percentage={caloriePercentage}
          value={formatNumber(shownCalories)}
          target={`of ${formatNumber(targetCalories)}`}
          label="Calories"
          description={describe(
            'Calories',
            formatNumber(Math.round(totals.calories)),
            formatNumber(targetCalories),
            CALORIE_WORDS[calorieStatus]
          )}
        />
      )}

      {visibility.protein && (
        <Stat
          compact={compact}
          percentage={proteinPercentage}
          value={`${shownProtein}g`}
          target={`of ${targetProtein}g`}
          label="Protein"
          description={describe(
            'Protein',
            `${Math.round(totals.protein * 10) / 10}`,
            `${targetProtein} grams`,
            PROTEIN_WORDS[proteinStatus]
          )}
        />
      )}
    </div>
  );
}
