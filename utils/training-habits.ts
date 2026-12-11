/**
 * Habit helpers: which habits are due on a day, a day's ticks, the counts over
 * the last 28 days, and the habit editor's checks. Pure functions with type
 * imports only, so `node --test tests/training-habits.test.mjs` can load this
 * file directly.
 *
 * The rules mirror supabase/migrations/20261211_client_programs.sql:
 *   due on a date   the program is live (end on or after start) and covers the
 *                   date, the date is on or after the habit's from and before
 *                   its until, and the date's weekday (1 = Monday ... 7 =
 *                   Sunday) is one of its days
 *   tickable        due, and from 6 days ago to today (training_tick_habit)
 *   28-day counts   training_progress stats.habits: per habit name, the days
 *                   it was due in the last 28 (today counts once ticked) and
 *                   how many of them were ticked
 * Dates are YYYY-MM-DD strings; the date math runs on UTC midnights, as in
 * utils/training.ts (repeated here so this file has no runtime imports).
 */

import type { ClientHabit, ClientProgram, HabitItem, HabitTick, ProgramHabit } from '@/types/training';

export const HABIT_LIMITS = {
  /** Running habits per program */
  perProgram: 10,
  nameMax: 60,
  /** Ticks reach back this many days before today */
  tickDaysBack: 6,
  /** Progress counts habits over this many days, today included */
  windowDays: 28,
} as const;

// ============================================
// DATES
// ============================================

const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');

const toUTC = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

const fromUTC = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

const addDays = (ymd: string, n: number): string => fromUTC(toUTC(ymd) + n * DAY_MS);

const isoWeekday = (ymd: string): number => {
  const day = new Date(toUTC(ymd)).getUTCDay();
  return day === 0 ? 7 : day;
};

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// ============================================
// IDS
// ============================================

/**
 * A fresh uuid for a new habit or a new program workout (a WorkoutDraft).
 * The server takes only uuids for these, unlike exercise keys, so where
 * crypto.randomUUID is missing this builds an RFC 4122 version 4 one.
 */
export function newUuid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

// ============================================
// DUE DAYS AND TICKS
// ============================================

type ProgramDates = Pick<ClientProgram, 'id' | 'start_date' | 'end_date'>;

/** A habit's schedule. Without from (a library program's), it counts from
 *  the program's start. */
export interface HabitSchedule {
  days: number[];
  from?: string | null;
  until?: string | null;
}

/** Whether a habit is due on a date */
export function habitDueOn(habit: HabitSchedule, program: Pick<ClientProgram, 'start_date' | 'end_date'>, date: string): boolean {
  if (program.end_date < program.start_date) return false;
  if (date < program.start_date || date > program.end_date) return false;
  if (date < (habit.from ?? program.start_date)) return false;
  if (habit.until && date >= habit.until) return false;
  return habit.days.includes(isoWeekday(date));
}

/** Whether there's a tick for this program habit on this day */
export const isTicked = (ticks: HabitTick[], clientProgramId: string, habitKey: string, date: string): boolean =>
  ticks.some(
    (t) => t.client_program_id === clientProgramId && t.log_date === date && t.habit_key?.toLowerCase() === habitKey.toLowerCase()
  );

/** Whether there's a tick for this hand-added habit on this day */
export const isHandTicked = (ticks: HabitTick[], clientHabitId: string, date: string): boolean =>
  ticks.some((t) => t.client_habit_id === clientHabitId && t.log_date === date);

/** Hand-added habits in the shape a range lists them (until = the day after the last) */
export const habitItemsOfClientHabits = (habits: ClientHabit[]): HabitItem[] =>
  habits.map((h) => ({
    client_program_id: null,
    key: null,
    client_habit_id: h.id,
    origin: h.origin,
    name: h.name,
    days: h.days,
    from: h.start_date,
    until: addDays(h.end_date, 1),
  }));

/** Whether the client may tick (or untick) a habit on this day: today or the 6 days before */
export const canTickOn = (date: string, today: string): boolean =>
  date <= today && date >= addDays(today, -HABIT_LIMITS.tickDaysBack);

export interface DueHabit {
  /** Null for a habit added by hand */
  client_program_id: string | null;
  /** The program habit's key, or the hand-added habit's id */
  key: string;
  /** Set for a habit added by hand */
  client_habit_id: string | null;
  /** Who it came from: a program, or added by hand by the coach or the client */
  origin: 'program' | 'coach' | 'client';
  name: string;
  done: boolean;
}

/** The habits due on a date, in the order the server lists them, each with its tick */
export function habitsDueOn(items: HabitItem[], programs: ProgramDates[], ticks: HabitTick[], date: string): DueHabit[] {
  const byId = new Map(programs.map((p) => [p.id, p]));
  const out: DueHabit[] = [];
  for (const item of items) {
    if (item.client_habit_id) {
      // Added by hand: due on its weekdays from "from" to the day before "until"
      if (date < item.from || (item.until && date >= item.until) || !item.days.includes(isoWeekday(date))) continue;
      out.push({
        client_program_id: null,
        key: item.client_habit_id,
        client_habit_id: item.client_habit_id,
        origin: item.origin ?? 'coach',
        name: item.name,
        done: isHandTicked(ticks, item.client_habit_id, date),
      });
      continue;
    }
    if (!item.client_program_id || !item.key) continue;
    const program = byId.get(item.client_program_id);
    if (!program || !habitDueOn(item, program, date)) continue;
    out.push({
      client_program_id: item.client_program_id,
      key: item.key,
      client_habit_id: null,
      origin: 'program',
      name: item.name,
      done: isTicked(ticks, item.client_program_id, item.key, date),
    });
  }
  return out;
}

/** A day's habits: how many of the ones due are ticked */
export function habitDayCounts(
  items: HabitItem[],
  programs: ProgramDates[],
  ticks: HabitTick[],
  date: string
): { done: number; due: number } {
  const due = habitsDueOn(items, programs, ticks, date);
  return { done: due.filter((h) => h.done).length, due: due.length };
}

export interface HabitCount {
  name: string;
  /** Days ticked */
  done: number;
  /** Days due (today counts once ticked) */
  due: number;
}

const byName = (a: HabitCount, b: HabitCount): number => {
  const la = a.name.toLowerCase();
  const lb = b.name.toLowerCase();
  if (la !== lb) return la < lb ? -1 : 1;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
};

/**
 * Per habit name over the last 28 days, today included: how many days it was
 * due (today only once ticked) and how many of those were ticked. A habit
 * whose days changed is two entries with one name, so they count together.
 * Matches training_progress stats.habits when the items and ticks cover the
 * 28 days (getRange(userId, addDays(today, -27), today)).
 */
export function habitCounts(items: HabitItem[], programs: ProgramDates[], ticks: HabitTick[], today: string): HabitCount[] {
  const first = addDays(today, -(HABIT_LIMITS.windowDays - 1));
  const byId = new Map(programs.map((p) => [p.id, p]));
  const counts = new Map<string, HabitCount>();
  for (const item of items) {
    const hand = item.client_habit_id ?? null;
    // Hand-added habits count only when they repeat (more than one day)
    if (hand && !(item.until && addDays(item.from, 1) < item.until)) continue;
    const program = item.client_program_id ? byId.get(item.client_program_id) : undefined;
    if (!hand && (!program || !item.key)) continue;
    for (let date = first; date <= today; date = addDays(date, 1)) {
      const due = hand
        ? date >= item.from && !(item.until && date >= item.until) && item.days.includes(isoWeekday(date))
        : habitDueOn(item, program!, date);
      if (!due) continue;
      const done = hand ? isHandTicked(ticks, hand, date) : isTicked(ticks, item.client_program_id!, item.key!, date);
      if (date === today && !done) continue;
      const row = counts.get(item.name) ?? { name: item.name, done: 0, due: 0 };
      row.due += 1;
      if (done) row.done += 1;
      counts.set(item.name, row);
    }
  }
  return [...counts.values()].sort(byName);
}

// ============================================
// THE HABIT EDITOR
// ============================================

/** A habit as editors show and send it */
export interface HabitDraft {
  key: string;
  name: string;
  days: number[];
}

/**
 * The habits an editor shows and sends back: the running ones, without the
 * server's dates. Ended ones stay on the server, out of sight. Use this when
 * copying a program too: an ended habit sent to a new program would start
 * again.
 */
export function editableHabits(habits: ProgramHabit[] | null | undefined): HabitDraft[] {
  return (habits ?? [])
    .filter((h) => !h.until)
    .map((h) => ({ key: h.key, name: h.name, days: [...h.days].sort((a, b) => a - b) }));
}

/** The first problem with an editor's habits, in the server's words, or null */
export function habitsProblem(habits: HabitDraft[]): string | null {
  for (const h of habits) {
    const name = h.name.trim();
    if (name.length < 1 || name.length > HABIT_LIMITS.nameMax) return 'Give each habit a name of up to 60 characters.';
    if (h.days.length < 1 || h.days.length > 7) return 'Pick at least one day for each habit.';
    if (h.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7) || new Set(h.days).size !== h.days.length) {
      return 'The habit days are not in the right format.';
    }
  }
  if (habits.length > HABIT_LIMITS.perProgram) return 'A program can have up to 10 habits.';
  return null;
}

/** "Every day", "Weekdays", "Weekends", or "Mon, Wed, Fri" */
export function habitDaysLabel(days: number[]): string {
  const sorted = [...new Set(days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  if (sorted.length === 7) return 'Every day';
  if (sorted.join(',') === '1,2,3,4,5') return 'Weekdays';
  if (sorted.join(',') === '6,7') return 'Weekends';
  return sorted.map((d) => WEEKDAY_SHORT[d - 1]).join(', ');
}
