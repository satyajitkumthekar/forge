/**
 * Weigh-in helpers: reading what someone typed, the change over a window and
 * the words for it. Pure functions, tested in tests/weight.test.mjs.
 *
 * Saved in kilograms, shown with one decimal in kg or lbs, one weigh-in per
 * day (YYYY-MM-DD local dates, the same 3 AM day as food). Date maths is done
 * in UTC on the date string alone, so it never shifts with the time zone.
 */

import type { WeightUnit } from './units';

export interface WeighIn {
  date: string;
  kg: number;
}

export const WEIGHT_MIN_KG = 20;
export const WEIGHT_MAX_KG = 300;
/** The same limits in whole pounds, just inside the kg ones */
export const WEIGHT_MIN_LBS = 45;
export const WEIGHT_MAX_LBS = 661;

/** The same number as utils/units.ts; a test keeps the two in step */
const LBS_PER_KG = 2.2046226218;

/**
 * How many decimals of a kilogram a weigh-in keeps, the same as the database
 * (weight_logs.weight_kg). Two hold every tenth of a pound exactly, so a
 * weight typed in lbs reads back as typed.
 */
export const BODY_KG_PLACES = 2;

const DAY_MS = 86_400_000;
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const toUTC = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

const pad = (n: number) => String(n).padStart(2, '0');

const fromUTC = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export const shiftDays = (ymd: string, n: number): string => fromUTC(toUTC(ymd) + n * DAY_MS);

/** "9 Nov" */
export const dayMonthLabel = (ymd: string): string => {
  const [, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}`;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** "72.4" or "72,4" to 72.4 (one decimal). null when it isn't a plain number. */
export function parseWeight(input: string): number | null {
  const s = input.trim().replace(',', '.');
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? round1(n) : null;
}

/** What's wrong with the typed weight, in plain words, or null when it can be saved */
export function weightProblem(input: string, unit: WeightUnit = 'kg'): string | null {
  if (input.trim() === '') return 'Enter your weight';
  const typed = parseWeight(input);
  if (typed === null) return `Enter a number, like ${unit === 'lbs' ? '159.6' : '72.4'}`;
  const [min, max] = unit === 'lbs' ? [WEIGHT_MIN_LBS, WEIGHT_MAX_LBS] : [WEIGHT_MIN_KG, WEIGHT_MAX_KG];
  if (typed < min || typed > max) return `Enter a weight between ${min} and ${max} ${unit}`;
  return null;
}

/** 72.4 to "72.4"; always one decimal, like a scale */
export const formatKg = (kg: number): string => kg.toFixed(1);

/** A body weight as the number on screen, one decimal: 72.4 (kg), 159.6 (lbs) */
export const weightIn = (kg: number, unit: WeightUnit = 'kg'): number => round1(unit === 'lbs' ? kg * LBS_PER_KG : kg);

/** "72.4" or "159.6": always one decimal, like a scale */
export const formatWeight = (kg: number, unit: WeightUnit = 'kg'): string => weightIn(kg, unit).toFixed(1);

/** "72.4 kg", "159.6 lbs" */
export const weightWords = (kg: number, unit: WeightUnit = 'kg'): string => `${formatWeight(kg, unit)} ${unit}`;

/**
 * A typed body weight (already read by parseWeight) as the kilograms to save.
 * One that reads the same as the weigh-in already saved keeps that exact
 * weight, so opening a day in either unit and saving again never shifts it.
 */
export function typedBodyKg(typed: number, unit: WeightUnit = 'kg', saved: number | null = null): number {
  if (saved != null && weightIn(saved, unit) === typed) return saved;
  if (unit === 'kg') return typed;
  const f = 10 ** BODY_KG_PLACES;
  return Math.round((typed / LBS_PER_KG) * f) / f;
}

/** A change in the unit on screen: the gap between the two weights as they
 *  are shown, so the numbers add up. */
export const changeDiff = (change: WeightChange, unit: WeightUnit = 'kg'): number =>
  round1(weightIn(change.to.kg, unit) - weightIn(change.from.kg, unit));

/** Oldest first, one per day (the later entry wins), numbers made numeric */
export function normalise(points: Array<{ date: string; kg: number | string }>): WeighIn[] {
  const byDate = new Map<string, number>();
  for (const p of points) {
    const kg = typeof p.kg === 'string' ? Number(p.kg) : p.kg;
    if (Number.isFinite(kg)) byDate.set(p.date, kg);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, kg]) => ({ date, kg }));
}

/** The weigh-in on exactly this day */
export function weighInOn(points: WeighIn[], date: string): WeighIn | null {
  return points.find((p) => p.date === date) ?? null;
}

/** The latest weigh-in before this day */
export function lastBefore(points: WeighIn[], date: string): WeighIn | null {
  let found: WeighIn | null = null;
  for (const p of points) {
    if (p.date < date) found = p;
    else break;
  }
  return found;
}

/** Weigh-ins from `days` days before `end` up to and including `end` */
export function windowed(points: WeighIn[], end: string, days: number): WeighIn[] {
  const start = shiftDays(end, -days);
  return points.filter((p) => p.date >= start && p.date <= end);
}

export interface WeightChange {
  from: WeighIn;
  to: WeighIn;
  /** to - from in kg as shown, one decimal: negative is down */
  diff: number;
}

/**
 * From the first weigh-in in the `days` before the latest one, to the latest.
 * null with fewer than two weigh-ins in that window.
 */
export function changeOver(points: WeighIn[], days: number): WeightChange | null {
  if (points.length < 2) return null;
  const to = points[points.length - 1];
  const inWindow = windowed(points, to.date, days);
  if (inWindow.length < 2) return null;
  const from = inWindow[0];
  return { from, to, diff: round1(weightIn(to.kg) - weightIn(from.kg)) };
}

/** "Down 1.2 kg since 9 Nov", "Up 0.4 kg since 9 Nov", "No change since 9 Nov" */
export function changeSentence(change: WeightChange, unit: WeightUnit = 'kg'): string {
  const since = `since ${dayMonthLabel(change.from.date)}`;
  const diff = changeDiff(change, unit);
  if (diff === 0) return `No change ${since}`;
  return `${diff < 0 ? 'Down' : 'Up'} ${formatKg(Math.abs(diff))} ${unit} ${since}`;
}

/** "down 1.4 kg in 30 days", "up 0.4 kg in 30 days", "no change in 30 days" */
export function changeInDays(change: WeightChange, days: number, unit: WeightUnit = 'kg'): string {
  const diff = changeDiff(change, unit);
  if (diff === 0) return `no change in ${days} days`;
  return `${diff < 0 ? 'down' : 'up'} ${formatKg(Math.abs(diff))} ${unit} in ${days} days`;
}

/** Table form: "↓1.4", "↑0.4", "±0" */
export function changeShort(diff: number): string {
  if (diff === 0) return '±0';
  return `${diff < 0 ? '↓' : '↑'}${formatKg(Math.abs(diff))}`;
}

/** For TrendChart: one point per weigh-in, labelled "72.4 kg" */
export function chartPoints(points: WeighIn[], unit: WeightUnit = 'kg'): Array<{ date: string; value: number; label: string }> {
  return points.map((p) => ({ date: p.date, value: weightIn(p.kg, unit), label: weightWords(p.kg, unit) }));
}
