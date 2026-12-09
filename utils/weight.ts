/**
 * Weigh-in helpers: reading what someone typed, the change over a window and
 * the words for it. Pure functions, tested in tests/weight.test.mjs.
 *
 * Kilograms only, one decimal, one weigh-in per day (YYYY-MM-DD local dates,
 * the same 3 AM day as food). Date maths is done in UTC on the date string
 * alone, so it never shifts with the time zone.
 */

export interface WeighIn {
  date: string;
  kg: number;
}

export const WEIGHT_MIN_KG = 20;
export const WEIGHT_MAX_KG = 300;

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
export function weightProblem(input: string): string | null {
  if (input.trim() === '') return 'Enter your weight';
  const kg = parseWeight(input);
  if (kg === null) return 'Enter a number, like 72.4';
  if (kg < WEIGHT_MIN_KG || kg > WEIGHT_MAX_KG) {
    return `Enter a weight between ${WEIGHT_MIN_KG} and ${WEIGHT_MAX_KG} kg`;
  }
  return null;
}

/** 72.4 to "72.4"; always one decimal, like a scale */
export const formatKg = (kg: number): string => kg.toFixed(1);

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
  /** to - from, one decimal: negative is down */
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
  return { from, to, diff: round1(to.kg - from.kg) };
}

/** "Down 1.2 kg since 9 Nov", "Up 0.4 kg since 9 Nov", "No change since 9 Nov" */
export function changeSentence(change: WeightChange): string {
  const since = `since ${dayMonthLabel(change.from.date)}`;
  if (change.diff === 0) return `No change ${since}`;
  return `${change.diff < 0 ? 'Down' : 'Up'} ${formatKg(Math.abs(change.diff))} kg ${since}`;
}

/** "down 1.4 kg in 30 days", "up 0.4 kg in 30 days", "no change in 30 days" */
export function changeInDays(change: WeightChange, days: number): string {
  if (change.diff === 0) return `no change in ${days} days`;
  return `${change.diff < 0 ? 'down' : 'up'} ${formatKg(Math.abs(change.diff))} kg in ${days} days`;
}

/** Table form: "↓1.4", "↑0.4", "±0" */
export function changeShort(diff: number): string {
  if (diff === 0) return '±0';
  return `${diff < 0 ? '↓' : '↑'}${formatKg(Math.abs(diff))}`;
}

/** For TrendChart: one point per weigh-in, labelled "72.4 kg" */
export function chartPoints(points: WeighIn[]): Array<{ date: string; value: number; label: string }> {
  return points.map((p) => ({ date: p.date, value: p.kg, label: `${formatKg(p.kg)} kg` }));
}
