/**
 * Day Status - classifies a day's calorie total against the user's targets.
 * Thresholds copied EXACTLY from Track's getCalorieColor (app/(tabs)/index.tsx)
 * so the calendar and the Track gradient always agree.
 *
 * Also a day's protein (the Admin grid's rule, getProteinColor in
 * components/admin/helpers.ts) and the small heat maps on Progress: the last
 * few weeks, one square a day, and how many days landed on each colour.
 *
 * Pure functions with no imports, so `node --test tests/day-status.test.mjs`
 * loads this file directly. Dates are YYYY-MM-DD strings, compared as text
 * and shifted on UTC midnights.
 */

export type DayStatus = 'good' | 'warn' | 'alert' | 'danger' | 'empty';

export function getDayStatus(
  totalCalories: number,
  targetCalories: number,
  maintenanceCalories: number
): DayStatus {
  if (totalCalories === 0 || targetCalories === 0) return 'empty';

  const isDeficit = targetCalories < maintenanceCalories;
  const isSurplus = targetCalories > maintenanceCalories;

  const diff = totalCalories - targetCalories;
  const percentDiff = (diff / targetCalories) * 100;

  const isAligned = (isDeficit && diff < 0) || (isSurplus && diff > 0);

  const absDiff = Math.abs(percentDiff);
  if (isAligned) {
    if (absDiff <= 10) return 'good';   // on target
    if (absDiff <= 20) return 'warn';   // 10-20%
    if (absDiff <= 30) return 'alert';  // 20-30%
    return 'danger';                    // >30%
  }

  if (absDiff <= 5) return 'good';
  return 'danger';
}

/**
 * A day's protein against the target: within 10% under (or over) is on
 * target, then 20%, 30% and beyond. Eating more protein is never off.
 */
export function getProteinStatus(totalProtein: number, targetProtein: number): DayStatus {
  if (totalProtein === 0 || targetProtein === 0) return 'empty';
  const percentBelow = ((targetProtein - totalProtein) / targetProtein) * 100;
  if (percentBelow <= 10) return 'good';
  if (percentBelow <= 20) return 'warn';
  if (percentBelow <= 30) return 'alert';
  return 'danger';
}

// ============================================
// THE SMALL HEAT MAPS
// ============================================

export interface DayTotals {
  calories: number;
  protein: number;
}

/** Each day's calories and protein, summed from its foods */
export function totalsByDay(
  entries: Array<{ entry_date: string; calories: number | null; protein: number | null }>
): Record<string, DayTotals> {
  const out: Record<string, DayTotals> = {};
  for (const entry of entries) {
    const day = (out[entry.entry_date] ??= { calories: 0, protein: 0 });
    day.calories += Number(entry.calories) || 0;
    day.protein += Number(entry.protein) || 0;
  }
  return out;
}

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const toUTC = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUTC = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

/** A square on a heat map: a finished day's colour, today (still open) or a day to come */
export type HeatStatus = DayStatus | 'today' | 'future';

export interface HeatMap {
  /** One row a week, Monday first; the last row holds today */
  weeks: Array<Array<{ date: string; status: HeatStatus }>>;
  /** Finished days on each colour. Today is left out: the day isn't over. */
  counts: Record<DayStatus, number>;
  from: string;
  to: string;
}

/** The first day a heat map of `weeks` weeks shows: the Monday of its first row */
export function heatStart(today: string, weeks: number): string {
  const monday = toUTC(today) - ((new Date(toUTC(today)).getUTCDay() + 6) % 7) * DAY_MS;
  return fromUTC(monday - (weeks - 1) * 7 * DAY_MS);
}

/**
 * The last `weeks` weeks as rows of seven days, each finished day coloured
 * by `statusOf`, with the days counted per colour.
 */
export function heatMap(today: string, weeks: number, statusOf: (date: string) => DayStatus): HeatMap {
  const from = heatStart(today, weeks);
  const counts: Record<DayStatus, number> = { good: 0, warn: 0, alert: 0, danger: 0, empty: 0 };
  const rows: HeatMap['weeks'] = [];
  for (let w = 0; w < weeks; w++) {
    const row: HeatMap['weeks'][number] = [];
    for (let d = 0; d < 7; d++) {
      const date = fromUTC(toUTC(from) + (w * 7 + d) * DAY_MS);
      if (date > today) row.push({ date, status: 'future' });
      else if (date === today) row.push({ date, status: 'today' });
      else {
        const status = statusOf(date);
        counts[status] += 1;
        row.push({ date, status });
      }
    }
    rows.push(row);
  }
  return { weeks: rows, counts, from, to: today };
}
