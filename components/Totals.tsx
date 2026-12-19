/**
 * Totals Component - Daily Macro Progress
 * The day's calories and protein as two rings, each with the amount and its
 * target inside and its name underneath. Each ring shows only when staff let
 * this person see that number.
 *
 * Ring colour: ink when on track, ochre when a little off, a deeper orange
 * when further off, red when well off. The rules for when each applies are
 * unchanged from the original design (see getCalorieStatus and
 * getProteinStatus); only the colours they map to changed.
 *
 * OptionalTotals is the day's optional carbs, fat and saturated fat: one quiet line that
 * sits under the rings, with no ring, target or status colour of its own.
 */

import React from 'react';
import { tokens } from '@/lib/design-tokens';
import { useCountUp } from '@/utils/use-count-up';
import { optionalTotalLine, summarizeOptional, DEFAULT_MACRO_VISIBILITY } from '@/utils/macros';
import type { FoodEntry, MacroVisibility } from '@/types';

interface TotalsProps {
  entries: FoodEntry[];
  targetCalories: number;
  targetProtein: number;
  maintenanceCalories?: number;
  /** Which rings to draw; both when omitted */
  visibility?: MacroVisibility;
}

/**
 * "Carbs 182g · Fat 61g · Sat fat 20g" for the day, with whichever of them
 * the person is shown. Renders nothing when they are shown none, or when
 * none of the day's food has the numbers. A day where only some food has
 * them says so ("counting 3 of 5 foods"), so a partial total never passes
 * for the whole day.
 */
export function OptionalTotals({ entries, visibility }: { entries: FoodEntry[]; visibility: MacroVisibility }) {
  const summary = summarizeOptional(entries, visibility);
  // Display-only animated values (hooks run every render, line or not)
  const carbs = useCountUp(Math.round(summary?.carbs ?? 0));
  const fat = useCountUp(Math.round(summary?.fat ?? 0));
  const saturated_fat = useCountUp(Math.round(summary?.saturated_fat ?? 0));

  if (!summary) return null;

  return (
    <div className="mt-2 text-center text-xs text-ink-muted tabular-nums animate-fade-in">
      {optionalTotalLine({ carbs, fat, saturated_fat }, summary.keys)}
      {summary.note && <span>, {summary.note}</span>}
    </div>
  );
}

const STATUS = {
  none: tokens.colors.ink.faint,
  good: tokens.colors.ink.DEFAULT,
  warn: tokens.colors.warn.DEFAULT,
  alert: tokens.colors.alert.DEFAULT,
  danger: tokens.colors.danger.DEFAULT,
};

type Status = keyof typeof STATUS;

/** Read out after the numbers, so the colour is never the only signal */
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

// Ring geometry, as in the Track mockup: 96px across, a 6px stroke
const SIZE = 96;
const STROKE = 6;
const RADIUS = 41;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const formatNumber = (n: number) => n.toLocaleString('en-US');

interface RingProps {
  /** 0 to 100 */
  percentage: number;
  color: string;
  value: string;
  target: string;
  label: string;
  description: string;
}

function Ring({ percentage, color, value, target, label, description }: RingProps) {
  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: SIZE, height: SIZE }}>
        <svg
          width={SIZE}
          height={SIZE}
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          role="img"
          aria-label={description}
          className="-rotate-90"
        >
          <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke={tokens.colors.paper.deep} strokeWidth={STROKE} />
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke={color}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE - (percentage / 100) * CIRCUMFERENCE}
            // A round cap would leave a dot at the top of an empty ring
            opacity={percentage > 0 ? 1 : 0}
            className="transition-all duration-500"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center" aria-hidden="true">
          <span className="text-[17px] font-semibold tracking-[-0.01em] leading-tight tabular-nums text-ink">{value}</span>
          <span className="text-[11px] leading-tight tabular-nums text-ink-muted">{target}</span>
        </div>
      </div>
      <div className="mt-1.5 text-xs text-ink-muted" aria-hidden="true">
        {label}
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
    <div className="flex items-start justify-center gap-11">
      {visibility.calories && (
        <Ring
          percentage={caloriePercentage}
          color={STATUS[calorieStatus]}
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
        <Ring
          percentage={proteinPercentage}
          color={STATUS[proteinStatus]}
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
