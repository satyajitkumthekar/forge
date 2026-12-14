/**
 * Progress helpers: what Progress, an exercise's page and the admin row show.
 *   - the five training numbers at the top of Progress (new bests are worked
 *     out here, from the same data the exercises come with)
 *   - each exercise's top set, its change and whether it's the best ever
 *   - the new bests along the way (a workout whose top set beat every
 *     earlier one; a first workout never counts)
 *   - the sets lined up workout after workout ("Set 1" to "Set N")
 *   - round numbers for the chart's side
 *   - the admin row's short sets ("80×8") and its one ↑ per exercise
 *
 * Pure functions with type imports only, so
 * `node --test tests/training-progress.test.mjs` loads this file directly.
 * The ranking of sets repeats setScore in utils/training.ts (heaviest weight
 * then most reps; most reps; longest hold), so "best" here is always the set
 * the workout screen calls best. Dates are YYYY-MM-DD strings, compared as
 * text and shifted on UTC midnights.
 */

import type { WeightUnit } from './units';
import type {
  ExerciseKind,
  HistorySet,
  ProgressExercise,
  ProgressSession,
  TrainingProgress,
  TrainingStats,
} from '@/types/training';

/** What a set holds, whichever kind of exercise it is */
export type SetNumbers = { reps: number | null; weight_kg: number | null; seconds: number | null };

// ============================================
// DATES AND WORDS
// ============================================

const pad = (n: number) => String(n).padStart(2, '0');

const toUTC = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

const isoWeekday = (ymd: string): number => {
  const day = new Date(toUTC(ymd)).getUTCDay();
  return day === 0 ? 7 : day;
};

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "3 Aug", with the year when it isn't today's year ("3 Aug 2025") */
export function dayMonthLabel(ymd: string, today: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}${ymd.slice(0, 4) === today.slice(0, 4) ? '' : ` ${y}`}`;
}

/** "Thu 10 Dec", with the year when it isn't today's year */
export const dayLabel = (ymd: string, today: string): string => `${WEEKDAY_SHORT[isoWeekday(ymd) - 1]} ${dayMonthLabel(ymd, today)}`;

/** The first day of today's month */
export const monthStart = (today: string): string => `${today.slice(0, 8)}01`;

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** 62.5 -> "62.5", 60 -> "60", 61.25 -> "61.25" */
const kgText = (n: number): string => String(Math.round(n * 100) / 100);

/** A lifted weight as the number on screen: 61.25 in kg, 135 in lbs (the same
 *  sum as utils/units.ts; a test keeps the two in step) */
export const weightValue = (kg: number, unit: WeightUnit = 'kg'): number =>
  unit === 'lbs' ? Math.round(kg * 2.2046226218 * 10) / 10 : Math.round(kg * 100) / 100;

const weightText = (kg: number, unit: WeightUnit): string => (unit === 'lbs' ? String(weightValue(kg, unit)) : kgText(kg));

/** 45 -> "45s", 90 -> "1:30" */
export const secondsText = (s: number): string => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${pad(s % 60)}`);

// ============================================
// SETS
// ============================================

/** Ranking for the best set: heaviest weight then most reps; most reps; longest hold */
export function setScore(kind: ExerciseKind, set: SetNumbers): [number, number] {
  if (kind === 'weight_reps') return [set.weight_kg ?? 0, set.reps ?? 0];
  if (kind === 'reps') return [set.reps ?? 0, 0];
  return [set.seconds ?? 0, 0];
}

export const compareScore = (a: [number, number], b: [number, number]): number => (a[0] - b[0]) || (a[1] - b[1]);

/** The best set of a list: the first one when several tie */
export function topSet<T extends SetNumbers>(kind: ExerciseKind, sets: T[]): T | null {
  let best: T | null = null;
  for (const set of sets) {
    if (!best || compareScore(setScore(kind, set), setScore(kind, best)) > 0) best = set;
  }
  return best;
}

const hasWeight = (set: SetNumbers): boolean => set.weight_kg != null && set.weight_kg > 0;

export type ValueUnit = 'kg' | 'reps' | 's';

/** What the chart draws for a set: its weight (its reps when it has no
 *  weight), its reps, or its seconds */
export function setValue(kind: ExerciseKind, set: SetNumbers): { value: number; unit: ValueUnit } {
  if (kind === 'time') return { value: set.seconds ?? 0, unit: 's' };
  if (kind === 'weight_reps' && hasWeight(set)) return { value: set.weight_kg as number, unit: 'kg' };
  return { value: set.reps ?? 0, unit: 'reps' };
}

/** A set in full, for the exercise page: "100 kg × 5", "12 reps", "45s" */
export function setLong(kind: ExerciseKind, set: SetNumbers, unit: WeightUnit = 'kg'): string {
  if (kind === 'time') return set.seconds != null ? secondsText(set.seconds) : '';
  if (kind === 'weight_reps' && hasWeight(set)) return `${weightText(set.weight_kg as number, unit)} ${unit} × ${set.reps ?? 0}`;
  return plural(set.reps ?? 0, 'rep');
}

/** A set in a list: "100 × 5", "12 reps", "45s" */
export function setShort(kind: ExerciseKind, set: SetNumbers, unit: WeightUnit = 'kg'): string {
  if (kind === 'weight_reps' && hasWeight(set)) return `${weightText(set.weight_kg as number, unit)} × ${set.reps ?? 0}`;
  return setLong(kind, set, unit);
}

/** A set in the admin row: "80×8", "12" (reps only), "60s" */
export function setCompact(kind: ExerciseKind, set: SetNumbers, unit: WeightUnit = 'kg'): string {
  if (kind === 'time') return set.seconds != null ? secondsText(set.seconds) : '';
  if (kind === 'weight_reps' && hasWeight(set)) return `${weightText(set.weight_kg as number, unit)}×${set.reps ?? 0}`;
  return `${set.reps ?? 0}`;
}

/** A cell of the sets table: the number, then the rest in a lighter tone
 *  ("100" " × 5"). Reps-only cells are just the reps; timed ones the time. */
export function setCell(kind: ExerciseKind, set: SetNumbers, unit: WeightUnit = 'kg'): { main: string; rest: string } {
  if (kind === 'time') return { main: set.seconds != null ? secondsText(set.seconds) : '', rest: '' };
  if (kind === 'weight_reps' && hasWeight(set)) return { main: weightText(set.weight_kg as number, unit), rest: ` × ${set.reps ?? 0}` };
  if (kind === 'weight_reps') return { main: `${set.reps ?? 0}`, rest: ' reps' };
  return { main: `${set.reps ?? 0}`, rest: '' };
}

/** Whether a workout's top set for an exercise beat the top set last time
 *  (the admin row shows one ↑ per exercise for it) */
export function topBeatLastTime(kind: ExerciseKind, sets: SetNumbers[], lastSets: SetNumbers[] | null | undefined): boolean {
  const mine = topSet(kind, sets);
  const before = lastSets && lastSets.length > 0 ? topSet(kind, lastSets) : null;
  return !!mine && !!before && compareScore(setScore(kind, mine), setScore(kind, before)) > 0;
}

// ============================================
// WORKOUT AFTER WORKOUT
// ============================================

export interface WorkoutTop {
  session: ProgressSession;
  top: HistorySet;
  value: number;
  unit: ValueUnit;
  /** Its top set beat the best set of every earlier workout. A first
   *  workout never counts. */
  newBest: boolean;
}

/** Each workout's top set, oldest first, with the ones that set a new best */
export function workoutTops(exercise: Pick<ProgressExercise, 'kind' | 'sessions'>): WorkoutTop[] {
  const sessions = [...exercise.sessions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const out: WorkoutTop[] = [];
  let best: [number, number] | null = null;
  for (const session of sessions) {
    const top = topSet(exercise.kind, session.sets);
    if (!top) continue;
    const score = setScore(exercise.kind, top);
    const beat = best === null || compareScore(score, best) > 0;
    out.push({ session, top, ...setValue(exercise.kind, top), newBest: best !== null && beat });
    if (beat) best = score;
  }
  return out;
}

/** The days a view covers: a program's dates, or every day (null) */
export type DateWindow = { from: string; to: string } | null;

const within = (date: string, window: DateWindow): boolean => !window || (date >= window.from && date <= window.to);

/** The current program's dates (what "This program" covers), or null */
export function programPeriod(progress: Pick<TrainingProgress, 'current_program'>): DateWindow {
  const program = progress.current_program;
  return program ? { from: program.start_date, to: program.end_date } : null;
}

/**
 * The days an exercise's pop-up covers: the current program's when the
 * exercise is part of it and was done in it, else every day (null).
 */
export function programPeriodFor(
  progress: Pick<TrainingProgress, 'current_program' | 'program_exercise_ids'>,
  exercise: Pick<ProgressExercise, 'exercise_id' | 'sessions'>
): DateWindow {
  const period = programPeriod(progress);
  if (!period || !progress.program_exercise_ids.includes(exercise.exercise_id)) return null;
  return exercise.sessions.some((s) => within(s.date, period)) ? period : null;
}

export interface ExerciseSummary {
  /** The workouts in the window, oldest first */
  workouts: WorkoutTop[];
  latest: WorkoutTop;
  /** From the first workout in the window to the latest, in their unit.
   *  null with a single workout, or when one has a weight and the other not. */
  change: number | null;
  unit: ValueUnit;
  /** Workouts ever, in or out of the window */
  total: number;
  /** The best set ever, from every workout (the first time it was reached) */
  best: WorkoutTop;
  /** The latest workout's top set is the best ever (or equals it) */
  latestIsBest: boolean;
}

/** An exercise's numbers in a window, or null when it has no workout there */
export function exerciseSummary(exercise: Pick<ProgressExercise, 'kind' | 'sessions'>, window: DateWindow): ExerciseSummary | null {
  const all = workoutTops(exercise);
  const workouts = all.filter((w) => within(w.session.date, window));
  if (workouts.length === 0) return null;
  const first = workouts[0];
  const latest = workouts[workouts.length - 1];
  const change = workouts.length > 1 && first.unit === latest.unit ? Math.round((latest.value - first.value) * 100) / 100 : null;
  let best = all[0];
  for (const w of all) {
    if (compareScore(setScore(exercise.kind, w.top), setScore(exercise.kind, best.top)) > 0) best = w;
  }
  const latestIsBest = compareScore(setScore(exercise.kind, latest.top), setScore(exercise.kind, best.top)) >= 0;
  return { workouts, latest, change, unit: latest.unit, total: all.length, best, latestIsBest };
}

/**
 * The top set of the last few workouts as plain numbers, oldest first, for
 * the small line beside an exercise. It ends at the latest workout shown and
 * keeps to that workout's unit (a bodyweight workout among weighted ones is
 * left out). Fewer than two leaves nothing to draw.
 */
export function sparkValues(exercise: Pick<ProgressExercise, 'kind' | 'sessions'>, summary: Pick<ExerciseSummary, 'latest' | 'unit'>, count = 10): number[] {
  const upTo = workoutTops(exercise).filter((w) => w.session.date <= summary.latest.session.date && w.unit === summary.unit);
  const values = upTo.slice(-count).map((w) => w.value);
  return values.length >= 2 ? values : [];
}

/** `amount` is already in the unit on screen (see shownChange) */
const amountText = (amount: number, unit: ValueUnit, weightUnit: WeightUnit): string =>
  unit === 'kg' ? `${kgText(amount)} ${weightUnit}` : unit === 's' ? `${amount}s` : plural(amount, 'rep');

/**
 * How far the top set moved, in the unit on screen. In lbs it is the gap
 * between the two weights as they are shown, so the numbers add up.
 */
export function shownChange(summary: Pick<ExerciseSummary, 'workouts' | 'change' | 'unit'>, weightUnit: WeightUnit = 'kg'): number | null {
  if (summary.change === null || summary.unit !== 'kg' || weightUnit === 'kg') return summary.change;
  const first = summary.workouts[0];
  const latest = summary.workouts[summary.workouts.length - 1];
  return Math.round((weightValue(latest.value, weightUnit) - weightValue(first.value, weightUnit)) * 10) / 10;
}

/** For a row in Progress: "↑ 7.5 kg", "↓ 2 reps", "↑ 15s", "same as at the
 *  start", "first time" (one workout; "first time this program" when there
 *  were workouts before it), or "" when it can't be said */
export function changeLabel(
  summary: Pick<ExerciseSummary, 'workouts' | 'change' | 'unit' | 'total'>,
  inProgram = false,
  weightUnit: WeightUnit = 'kg'
): string {
  if (summary.workouts.length === 1) return inProgram && summary.total > 1 ? 'first time this program' : 'first time';
  const change = shownChange(summary, weightUnit);
  if (change === null) return '';
  if (change === 0) return 'same as at the start';
  return `${change > 0 ? '↑' : '↓'} ${amountText(Math.abs(change), summary.unit, weightUnit)}`;
}

/**
 * The line under the top set on an exercise's page:
 *   "↑ 7.5 kg this program · best ever"
 *   "↑ 12.5 kg since 15 Oct · best ever 102.5 kg × 5 on Thu 12 Nov"
 *   "Same as at the start · best ever", "First time this program"
 * inProgram: the window is the current program's dates.
 */
export function exerciseNote(
  summary: ExerciseSummary,
  kind: ExerciseKind,
  inProgram: boolean,
  today: string,
  weightUnit: WeightUnit = 'kg'
): string {
  const parts: string[] = [];
  const change = shownChange(summary, weightUnit);
  if (summary.workouts.length === 1) {
    parts.push(inProgram && summary.total > 1 ? 'first time this program' : 'first time');
  } else if (change === 0) {
    parts.push('same as at the start');
  } else if (change !== null) {
    const amount = `${change > 0 ? '↑' : '↓'} ${amountText(Math.abs(change), summary.unit, weightUnit)}`;
    parts.push(inProgram ? `${amount} this program` : `${amount} since ${dayMonthLabel(summary.workouts[0].session.date, today)}`);
  }
  // A very first workout is trivially the best; say it only once there's history
  if (summary.latestIsBest) {
    if (summary.total > 1) parts.push('best ever');
  } else {
    parts.push(`best ever ${setLong(kind, summary.best.top, weightUnit)} on ${dayLabel(summary.best.session.date, today)}`);
  }
  const text = parts.join(' · ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface SetTableRow {
  sessionId: string;
  date: string;
  workout: string;
  /** One per column, Set 1 first; null where no set was logged */
  cells: (HistorySet | null)[];
  /** The column of the workout's top set (the first, when several tie) */
  top: number;
  newBest: boolean;
}

/**
 * Every workout in the window, newest first, with its sets lined up by set
 * number so a column reads one set down the workouts. A skipped set leaves a
 * gap. If a workout logged the same set number twice (the exercise was in it
 * twice), its sets simply follow each other.
 */
export function setTable(exercise: Pick<ProgressExercise, 'kind' | 'sessions'>, window: DateWindow): { columns: number; rows: SetTableRow[] } {
  const rows = workoutTops(exercise)
    .filter((w) => within(w.session.date, window))
    .map((w): SetTableRow => {
      const sets = w.session.sets;
      const indexes = sets.map((s) => s.set_index);
      const byNumber =
        new Set(indexes).size === indexes.length && indexes.every((i) => Number.isInteger(i) && i >= 0 && i < 50);
      let cells: (HistorySet | null)[];
      if (byNumber) {
        const at = new Map(sets.map((s) => [s.set_index, s]));
        cells = Array.from({ length: Math.max(...indexes) + 1 }, (_, i) => at.get(i) ?? null);
      } else {
        cells = [...sets];
      }
      return {
        sessionId: w.session.session_id,
        date: w.session.date,
        workout: w.session.workout,
        cells,
        top: cells.indexOf(w.top),
        newBest: w.newBest,
      };
    });
  const columns = Math.max(1, ...rows.map((r) => r.cells.length));
  for (const row of rows) {
    while (row.cells.length < columns) row.cells.push(null);
  }
  return { columns, rows: rows.reverse() };
}

// ============================================
// THE CHART'S ROUND NUMBERS
// ============================================

function niceStep(raw: number, integer: boolean): number {
  const power = Math.pow(10, Math.floor(Math.log10(raw)));
  const steps = integer ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  for (const s of steps) {
    const step = s * power;
    if (step >= raw - 1e-9) return integer ? Math.max(1, Math.round(step)) : step;
  }
  return 10 * power;
}

/**
 * Round numbers for the side of a chart, from at or below min to at or above
 * max, about `count` of them ("90, 95, 100"). integer: reps and seconds,
 * never a half.
 */
export function niceTicks(min: number, max: number, options: { count?: number; integer?: boolean } = {}): number[] {
  const { count = 3, integer = false } = options;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (lo === hi) {
    const spread = Math.abs(lo) >= 10 ? Math.abs(lo) * 0.05 : 1;
    lo -= spread;
    hi += spread;
  }
  const step = niceStep((hi - lo) / Math.max(1, count - 1), integer);
  const first = Math.floor(lo / step + 1e-9) * step;
  const last = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = first; v <= last + step / 1000; v += step) ticks.push(Math.round(v * 1000) / 1000);
  return ticks;
}

// ============================================
// THE NUMBERS AT THE TOP OF PROGRESS
// ============================================

export interface StatTile {
  label: string;
  value: string;
  sub: string;
}

/**
 * Five of the six numbers (body weight comes from the weigh-ins):
 * Workouts done, This month, On plan, Streak and New bests. Without stats
 * (an older server) the server's four show a dash.
 */
export function trainingTiles(stats: TrainingStats | null | undefined, today: string): StatTile[] {
  const month = MONTH_LONG[Number(today.slice(5, 7)) - 1];
  const none = '–';
  return [
    {
      label: 'Workouts done',
      value: stats ? String(stats.done_total) : none,
      sub: stats?.first_date ? `since ${dayMonthLabel(stats.first_date, today)}` : 'none yet',
    },
    {
      label: 'This month',
      value: stats ? String(stats.this_month) : none,
      sub: `${stats?.this_month === 1 ? 'workout' : 'workouts'} in ${month}`,
    },
    {
      label: 'Streak',
      value: stats ? plural(stats.streak_weeks, 'week') : none,
      sub: 'at least one workout a week',
    },
  ];
}

/** A habit over the last 4 weeks: "22 of 28 days" */
export const habitCountLabel = (done: number, due: number): string => `${done} of ${plural(due, 'day')}`;
