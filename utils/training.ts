/**
 * Training helpers: pure functions shared by the Train tab, the logger and
 * the coach's builders. No React, no database, no runtime imports, so
 * `node --test tests/training.test.mjs` can load this file directly.
 *
 * Dates are YYYY-MM-DD strings; all date math here runs on UTC midnights,
 * which never shifts a day whatever the device's time zone.
 * The schedule mirrors training__schedule() in
 * supabase/migrations/20261209_training.sql: keep the two in step.
 */

import type { WeightUnit } from './units';
import type {
  ClientProgram,
  ExerciseKind,
  HistorySet,
  LoggedSet,
  ProgramContent,
  ProgressExercise,
  SetTarget,
  Tempo,
  TrainingSession,
  WorkoutBlock,
} from '@/types/training';

// ============================================
// LIBRARY CONSTANTS
// ============================================

export const BODY_PARTS = ['Chest', 'Back', 'Shoulders', 'Arms', 'Legs', 'Glutes', 'Core', 'Full body'] as const;
export const EQUIPMENT = ['Barbell', 'Dumbbell', 'Cable', 'Machine', 'Bodyweight', 'Kettlebell', 'Band', 'Other'] as const;

export const KIND_LABELS: Record<ExerciseKind, string> = {
  weight_reps: 'Weight and reps',
  reps: 'Reps only',
  time: 'Time',
};

export const LIMITS = {
  restMax: 900,
  nameMax: 80,
  instructionsMax: 2000,
  notesMax: 500,
  blocksMax: 30,
  setsMax: 20,
  repsMax: 1000,
  weightMax: 1000,
  secondsMax: 86400,
  tempoMax: 20,
  phasesMax: 6,
  weeksMax: 52,
  cardioMinutesMax: 600,
  lineTextMax: 200,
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

export const addDays = (ymd: string, n: number): string => fromUTC(toUTC(ymd) + n * DAY_MS);

/** Whole days from a to b (b - a) */
export const daysBetween = (a: string, b: string): number => Math.round((toUTC(b) - toUTC(a)) / DAY_MS);

/** 1 = Monday ... 7 = Sunday */
export const isoWeekday = (ymd: string): number => {
  const day = new Date(toUTC(ymd)).getUTCDay();
  return day === 0 ? 7 : day;
};

/** The Monday of the week holding this date */
export const weekStartOf = (ymd: string): string => addDays(ymd, 1 - isoWeekday(ymd));

export const weekDates = (weekStart: string): string[] => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const WEEKDAY_LETTER = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const parts = (ymd: string) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return { y, m, d };
};

/** "Wednesday 9 December" */
export const dayLong = (ymd: string): string => {
  const { m, d } = parts(ymd);
  return `${WEEKDAY_LONG[isoWeekday(ymd) - 1]} ${d} ${MONTH_LONG[m - 1]}`;
};

/** "Sat 12 Dec" (with the year when asked: "Thu 10 Dec 2026") */
export const dayShort = (ymd: string, withYear = false): string => {
  const { y, m, d } = parts(ymd);
  return `${WEEKDAY_SHORT[isoWeekday(ymd) - 1]} ${d} ${MONTH_SHORT[m - 1]}${withYear ? ` ${y}` : ''}`;
};

/** "12 Dec" */
export const dayMonth = (ymd: string): string => {
  const { m, d } = parts(ymd);
  return `${d} ${MONTH_SHORT[m - 1]}`;
};

/** "7 – 13 Dec", or "28 Dec – 3 Jan" across a month */
export const weekRangeLabel = (weekStart: string): string => {
  const end = addDays(weekStart, 6);
  const a = parts(weekStart);
  const b = parts(end);
  return a.m === b.m ? `${a.d} – ${b.d} ${MONTH_SHORT[b.m - 1]}` : `${a.d} ${MONTH_SHORT[a.m - 1]} – ${b.d} ${MONTH_SHORT[b.m - 1]}`;
};

/** "Today", "Tomorrow", "Yesterday", the weekday within the week either side, else "Sat 12 Dec" */
export const relativeDay = (ymd: string, today: string): string => {
  const diff = daysBetween(today, ymd);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return WEEKDAY_LONG[isoWeekday(ymd) - 1];
  return dayShort(ymd);
};

// ============================================
// CALENDAR
// ============================================

/** It opens on this many days back and ahead. Back goes further, one week at a time; ahead doesn't. */
export const DAYS_BACK = 7;
export const DAYS_AHEAD = 7;

export interface CalendarWeek {
  /** Its Monday */
  start: string;
  /** The days of it that are shown: the first and last week can be cut short */
  dates: string[];
}

/** The days from one to another, in weeks that start on Monday */
export function calendarWeeks(from: string, to: string): CalendarWeek[] {
  const weeks: CalendarWeek[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const start = weekStartOf(date);
    const last = weeks[weeks.length - 1];
    if (last?.start === start) last.dates.push(date);
    else weeks.push({ start, dates: [date] });
  }
  return weeks;
}

/** What a week near today is called; null further back, where its dates say it */
export function weekName(start: string, today: string): string | null {
  const current = weekStartOf(today);
  if (start === current) return 'This week';
  if (start === addDays(current, 7)) return 'Next week';
  return start === addDays(current, -7) ? 'Last week' : null;
}

/** The server hands over up to 62 days at a time, so a long look back is asked for in pieces */
const PIECE_DAYS = 56;
export function inPieces(from: string, to: string): { from: string; to: string }[] {
  const pieces: { from: string; to: string }[] = [];
  for (let start = from; start <= to; start = addDays(start, PIECE_DAYS)) {
    const end = addDays(start, PIECE_DAYS - 1);
    pieces.push({ from: start, to: end < to ? end : to });
  }
  return pieces;
}

// ============================================
// PROGRAMS AND SCHEDULING
// ============================================

export const programWeeks = (content: ProgramContent): number =>
  content.phases.reduce((sum, phase) => sum + (Number(phase.weeks) || 0), 0);

export const trainingDaysInPhase = (phase: { days: (string | null)[] }): number =>
  phase.days.filter((day) => !!day).length;

/** Each chosen weekday comes up exactly once a week, so this never depends on the start date */
export const programWorkoutCount = (content: ProgramContent): number =>
  content.phases.reduce((sum, phase) => sum + (Number(phase.weeks) || 0) * trainingDaysInPhase(phase), 0);

export interface ScheduledDay {
  date: string;
  /** 1-based, counted from the start date */
  week: number;
  /** 0-based */
  phase: number;
  workoutId: string;
}

/**
 * Every workout day a program produces from a start date. Week k is the 7
 * days from start + 7(k-1); phases run back to back.
 */
export function scheduleProgram(content: ProgramContent, start: string): ScheduledDay[] {
  const out: ScheduledDay[] = [];
  let weeksBefore = 0;
  content.phases.forEach((phase, phaseIndex) => {
    const weeks = Number(phase.weeks) || 0;
    for (let offset = weeksBefore * 7; offset < (weeksBefore + weeks) * 7; offset++) {
      const date = addDays(start, offset);
      const workoutId = phase.days[isoWeekday(date) - 1];
      if (workoutId) out.push({ date, week: Math.floor(offset / 7) + 1, phase: phaseIndex, workoutId });
    }
    weeksBefore += weeks;
  });
  return out;
}

export interface AssignmentPreview {
  count: number;
  first: string | null;
  last: string | null;
  /** Last day of the program */
  end: string;
  weeks: number;
}

export function assignmentPreview(content: ProgramContent, start: string): AssignmentPreview {
  const days = scheduleProgram(content, start);
  const weeks = programWeeks(content);
  return {
    count: days.length,
    first: days[0]?.date ?? null,
    last: days[days.length - 1]?.date ?? null,
    end: addDays(start, weeks * 7 - 1),
    weeks,
  };
}

/** "8 weeks · 4 days a week · 32 workouts" (phases: "12 weeks · 2 phases · 44 workouts") */
export function programSummary(content: ProgramContent): string {
  const weeks = programWeeks(content);
  const count = programWorkoutCount(content);
  const bits = [plural(weeks, 'week')];
  if (content.phases.length > 1) bits.push(`${content.phases.length} phases`);
  else bits.push(`${plural(trainingDaysInPhase(content.phases[0] ?? { days: [] }), 'day')} a week`);
  bits.push(plural(count, 'workout'));
  return bits.join(' · ');
}

/** "Cardio 30 min · Mon, Thu" */
export function cardioSummary(content: ProgramContent): string | null {
  const cardio = content.cardio;
  if (!cardio) return null;
  const days = [...cardio.days].sort((a, b) => a - b).map((d) => WEEKDAY_SHORT[d - 1]);
  return `Cardio ${cardio.minutes} min · ${days.join(', ')}`;
}

/** A program that ended before it began (end < start) never counts */
export const isLiveProgram = (program: ClientProgram): boolean => program.end_date >= program.start_date;

/** Over, for the coach: its days have passed, or it was ended early and today
 *  is its last day (it keeps today when something was already logged today).
 *  The client still has it for the rest of today */
export const isOverProgram = (program: ClientProgram, today: string): boolean =>
  program.end_date < today ||
  (program.end_date === today && program.end_date < addDays(program.start_date, programWeeks(program.content) * 7 - 1));

/** The program running on a date, if any */
export function programOn(programs: ClientProgram[], date: string): ClientProgram | null {
  const matches = programs.filter((p) => isLiveProgram(p) && p.start_date <= date && date <= p.end_date);
  matches.sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
  return matches[0] ?? null;
}

/** The next program to start after a date */
export function nextProgram(programs: ClientProgram[], date: string): ClientProgram | null {
  const upcoming = programs.filter((p) => isLiveProgram(p) && p.start_date > date);
  upcoming.sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  return upcoming[0] ?? null;
}

export const programWeekOf = (program: ClientProgram, date: string): number =>
  Math.floor(daysBetween(program.start_date, date) / 7) + 1;

/** "Week 3 of 8" (the planned length, even if the program was ended early) */
export const weekOfLabel = (program: ClientProgram, date: string): string =>
  `Week ${programWeekOf(program, date)} of ${programWeeks(program.content)}`;

/** Minutes of cardio planned for a date, or null when it isn't a cardio day */
export function cardioTargetOn(programs: ClientProgram[], date: string): number | null {
  // More than one program can run at once: the newest one with cardio on this day counts
  const weekday = isoWeekday(date);
  const running = programs
    .filter((p) => isLiveProgram(p) && p.start_date <= date && date <= p.end_date && p.content.cardio?.days.includes(weekday))
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1));
  return running[0]?.content.cardio?.minutes ?? null;
}

// ============================================
// NUMBERS
// ============================================

/** "62.5", "62,5", "60" or ".5" to a number with at most 2 decimals; anything else is null */
export function parseDecimal(input: string): number | null {
  const s = input.trim().replace(',', '.');
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

/** A whole number, or null */
export function parseWhole(input: string): number | null {
  const s = input.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/** 62.5 -> "62.5", 60 -> "60", 61.25 -> "61.25" */
export const formatKg = (n: number): string => String(Math.round(n * 100) / 100);

/** A lifted weight in the unit on screen: "61.25" in kg, "135" in lbs (the
 *  same sum as utils/units.ts; a test keeps the two in step) */
export const weightText = (kg: number, unit: WeightUnit = 'kg'): string =>
  unit === 'lbs' ? String(Math.round(kg * 2.2046226218 * 10) / 10) : formatKg(kg);

/**
 * A typed weight back to kilograms (two decimals, as the server keeps it).
 * One that reads the same as a weight already known (the saved set, the
 * target) keeps that exact weight, so seeing a weight in lbs and saving again
 * never shifts it. In kg nothing is changed. (utils/units.ts liftKg.)
 */
export function typedWeightKg(typed: number, unit: WeightUnit = 'kg', known: Array<number | null | undefined> = []): number {
  if (unit === 'kg') return typed;
  const shown = Math.round(typed * 10) / 10;
  for (const kg of known) {
    if (kg != null && Math.round(Number(kg) * 2.2046226218 * 10) / 10 === shown) return Number(kg);
  }
  return Math.round((typed / 2.2046226218) * 100) / 100;
}

/** 45 -> "45s", 90 -> "1:30", 3600 -> "60:00" */
export const formatSeconds = (s: number): string =>
  s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${pad(s % 60)}`;

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// ============================================
// TARGETS, SETS AND TEMPO IN WORDS
// ============================================

/** "8", "8-10", or null when there is no rep target */
export function repsText(t: SetTarget): string | null {
  const min = t.reps_min ?? null;
  const max = t.reps_max ?? null;
  if (min == null && max == null) return null;
  if (min == null) return `${max}`;
  if (max == null || max === min) return `${min}`;
  return `${min}-${max}`;
}

/** The single number a set's reps should be, when the target isn't a range */
export function singleReps(t: SetTarget): number | null {
  const min = t.reps_min ?? null;
  const max = t.reps_max ?? null;
  if (min != null && (max == null || max === min)) return min;
  if (min == null && max != null) return max;
  return null;
}

/** "8-10 reps @ 60 kg", "8 reps", "60 kg", "45s", or "" for no target */
export function targetText(kind: ExerciseKind, t: SetTarget, unit: WeightUnit = 'kg'): string {
  if (kind === 'time') return t.seconds != null ? formatSeconds(t.seconds) : '';
  const reps = repsText(t);
  const bits: string[] = [];
  if (reps) bits.push(`${reps} reps`);
  if (kind === 'weight_reps' && t.weight_kg != null) bits.push(reps ? `@ ${weightText(t.weight_kg, unit)} ${unit}` : `${weightText(t.weight_kg, unit)} ${unit}`);
  return bits.join(' ');
}

/** "12 @ 50", "8-10", "45s": the compact form used when sets differ */
function shortTarget(kind: ExerciseKind, t: SetTarget, unit: WeightUnit): string {
  if (kind === 'time') return t.seconds != null ? formatSeconds(t.seconds) : 'open';
  const reps = repsText(t) ?? 'open';
  if (kind === 'weight_reps' && t.weight_kg != null) return `${reps} @ ${weightText(t.weight_kg, unit)}`;
  return reps;
}

const sameTarget = (a: SetTarget, b: SetTarget) =>
  (a.reps_min ?? null) === (b.reps_min ?? null) &&
  (a.reps_max ?? null) === (b.reps_max ?? null) &&
  (a.weight_kg ?? null) === (b.weight_kg ?? null) &&
  (a.seconds ?? null) === (b.seconds ?? null);

export const allSetsSame = (sets: SetTarget[]): boolean => sets.every((s) => sameTarget(s, sets[0]));

/** The Walking exercise, however it is described: "Walking", "Incline walk",
 *  "Treadmill walking". Not a carry or a drill that only has "walk" in its name. */
const WALK_NAME = /^(?:(?:incline|treadmill|outdoor|brisk)\s+)*walk(?:ing)?$/i;

/**
 * A line that is just words. A walk has no sets or reps, so the coach types
 * what to do in one plain box and the client ticks it done. Every other
 * exercise keeps its sets.
 */
export function isTextOnly(line: { kind: ExerciseKind; name?: string | null }): boolean {
  return line.kind === 'time' && WALK_NAME.test((line.name ?? '').trim());
}

/** The Running exercise, however it is described: "Running", "Easy run", "Treadmill jog" */
const RUN_NAME = /^(?:(?:incline|treadmill|outdoor|easy|slow|long|tempo|interval|zone 2|z2)\s+)*(?:run(?:ning)?|jog(?:ging)?)$/i;

/** A run's time is typed in minutes; every other timed exercise (a plank, a stretch) in seconds */
export function inMinutes(line: { kind: ExerciseKind; name?: string | null } | null | undefined): boolean {
  return line?.kind === 'time' && RUN_NAME.test((line.name ?? '').trim());
}

/** A saved time as its box shows it: 2400 is "40" for a run, "2400" for anything else */
export const timeBoxText = (seconds: number, minutes: boolean): string =>
  minutes ? String(Math.round((seconds / 60) * 100) / 100) : String(seconds);

/** What a time box holds, in seconds as it is saved; null when it isn't a number */
export function typedSeconds(raw: string, minutes: boolean): number | null {
  if (!minutes) return parseWhole(raw);
  const n = parseDecimal(raw);
  return n == null ? null : Math.round(n * 60);
}

/** "10 min", "1 min 30 sec", "45 sec" */
function minutesWords(seconds: number): string {
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  if (min === 0) return `${sec} sec`;
  return sec ? `${min} min ${sec} sec` : `${min} min`;
}

/**
 * The words of a text-only line: what the coach typed. A line saved before it
 * had a box reads as its minutes ("10 min"), so nothing the coach set is lost.
 */
export function lineText(block: Pick<WorkoutBlock, 'sets'> & { text?: string | null }): string {
  if (typeof block.text === 'string') return block.text.trim();
  const seconds = block.sets[0]?.seconds;
  return seconds ? minutesWords(seconds) : '';
}

/** A line as the summaries read it: its kind and sets, and for a text-only line its name and words */
type SummaryBlock = Pick<WorkoutBlock, 'kind' | 'sets'> & { name?: string | null; text?: string | null };

/** "3 sets × 8-10 reps @ 60 kg"; pyramids: "3 sets: 12 @ 50, 10 @ 55, 8 @ 60"; a text-only line: its words */
export function blockSummary(block: SummaryBlock, unit: WeightUnit = 'kg'): string {
  if (isTextOnly(block)) return lineText(block);
  const n = block.sets.length;
  if (n === 0) return 'No sets';
  if (allSetsSame(block.sets)) {
    const target = targetText(block.kind, block.sets[0], unit);
    return target ? `${plural(n, 'set')} × ${target}` : plural(n, 'set');
  }
  const after = block.kind === 'weight_reps' && block.sets.some((s) => s.weight_kg != null) ? ` ${unit}` : '';
  return `${plural(n, 'set')}: ${block.sets.map((s) => shortTarget(block.kind, s, unit)).join(', ')}${after}`;
}

/** "62.5 × 8", "10 reps", "45s" */
export function formatSet(
  kind: ExerciseKind,
  set: { reps: number | null; weight_kg: number | null; seconds: number | null },
  unit: WeightUnit = 'kg'
): string {
  if (kind === 'time') return set.seconds != null ? formatSeconds(set.seconds) : '';
  if (kind === 'weight_reps' && set.weight_kg != null && set.weight_kg > 0) return `${weightText(set.weight_kg, unit)} × ${set.reps ?? 0}`;
  return `${set.reps ?? 0} reps`;
}

/** "1·0·3·1", with X for an explosive lift */
export const tempoCode = (t: Tempo): string => `${t.up}·${t.top}·${t.down}·${t.bottom}`;

/** "1s up, no pause at the top, 3s down, 1s pause at the bottom" */
export function tempoWords(t: Tempo): string {
  const up = t.up === 'X' ? 'explosive up' : `${t.up}s up`;
  const top = t.top === 0 ? 'no pause at the top' : `${t.top}s pause at the top`;
  const down = `${t.down}s down`;
  const bottom = t.bottom === 0 ? 'no pause at the bottom' : `${t.bottom}s pause at the bottom`;
  const text = [up, top, down, bottom].join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ============================================
// SESSIONS
// ============================================

export type SessionState = 'done' | 'in_progress' | 'today' | 'missed' | 'planned' | 'removed';

export function sessionState(session: Pick<TrainingSession, 'status' | 'session_date' | 'sets'>, today: string): SessionState {
  if (session.status === 'removed') return 'removed';
  if (session.status === 'done') return 'done';
  if (session.sets.length > 0) return 'in_progress';
  if (session.session_date === today) return 'today';
  if (session.session_date < today) return 'missed';
  return 'planned';
}

/**
 * Whether starting this workout from the Calendar does it today: nothing
 * logged yet, sitting on another day. It moves to today only when its first
 * set is ticked, so opening it to look changes nothing.
 */
export function startsToday(session: Pick<TrainingSession, 'status' | 'sets' | 'session_date'>, today: string): boolean {
  return session.status === 'planned' && session.sets.length === 0 && session.session_date !== today;
}

export const STATE_LABELS: Record<SessionState, string> = {
  done: 'Done',
  in_progress: 'In progress',
  today: 'Today',
  missed: 'Missed',
  planned: 'Planned',
  removed: 'Removed',
};

/** Sets a line asks for: a walk is one tick, however it was saved */
const plannedSets = (block: Pick<WorkoutBlock, 'kind' | 'name' | 'sets'>): number => (isTextOnly(block) ? 1 : block.sets.length);

export const totalSets = (blocks: WorkoutBlock[]): number => blocks.reduce((sum, b) => sum + plannedSets(b), 0);

/** How many target sets have no logged set yet (extra sets are counted as done) */
export function unloggedSetCount(session: Pick<TrainingSession, 'blocks' | 'sets'>): number {
  let missing = 0;
  for (const block of session.blocks) {
    for (let i = 0; i < plannedSets(block); i++) {
      if (!session.sets.some((s) => s.block_key === block.key && s.set_index === i)) missing++;
    }
  }
  return missing;
}

/** Ranking for "best set": heaviest weight then most reps; most reps; longest time */
export function setScore(kind: ExerciseKind, set: { reps: number | null; weight_kg: number | null; seconds: number | null }): [number, number] {
  if (kind === 'weight_reps') return [set.weight_kg ?? 0, set.reps ?? 0];
  if (kind === 'reps') return [set.reps ?? 0, 0];
  return [set.seconds ?? 0, 0];
}

export const compareScore = (a: [number, number], b: [number, number]): number => (a[0] - b[0]) || (a[1] - b[1]);

export function bestSet<T extends { reps: number | null; weight_kg: number | null; seconds: number | null }>(kind: ExerciseKind, sets: T[]): T | null {
  let best: T | null = null;
  for (const set of sets) {
    if (!best || compareScore(setScore(kind, set), setScore(kind, best)) > 0) best = set;
  }
  return best;
}

export interface NewBest {
  name: string;
  kind: ExerciseKind;
  set: LoggedSet;
}

/** Exercises where this workout beat the best set before it (first times don't count) */
export function newBests(session: Pick<TrainingSession, 'blocks' | 'sets' | 'history'>): NewBest[] {
  const out: NewBest[] = [];
  const seen = new Set<string>();
  for (const block of session.blocks) {
    if (seen.has(block.exercise_id)) continue;
    seen.add(block.exercise_id);
    const prior = session.history[block.exercise_id]?.best;
    if (!prior) continue;
    const mine = bestSet(block.kind, session.sets.filter((s) => s.exercise_id === block.exercise_id));
    if (mine && compareScore(setScore(block.kind, mine), setScore(block.kind, prior)) > 0) {
      out.push({ name: block.name, kind: block.kind, set: mine });
    }
  }
  return out;
}

/** What a set was last time: the same set number, else the last set done */
export function lastTimeFor(history: { sets: HistorySet[] } | null | undefined, setIndex: number): HistorySet | null {
  if (!history || history.sets.length === 0) return null;
  return history.sets.find((s) => s.set_index === setIndex) ?? history.sets[history.sets.length - 1];
}

/** Whether a logged set beat last time's (the same set number, else the last set done) */
export function beatLastTime(
  kind: ExerciseKind,
  set: { set_index: number; reps: number | null; weight_kg: number | null; seconds: number | null },
  last: { sets: HistorySet[] } | null | undefined
): boolean {
  const before = lastTimeFor(last, set.set_index);
  if (!before) return false;
  return compareScore(setScore(kind, set), setScore(kind, before)) > 0;
}

export type SetEntry = { reps: number | null; weight_kg: number | null; seconds: number | null };

/**
 * Turn what the client typed into the set to save. A blank box means "the
 * number it shows": last time's for that set when there was one (`last`),
 * else the target when it is a single number. With neither (a first time
 * with a range like 8-10, or no target) the real number has to be typed.
 */
export function resolveSetEntry(
  kind: ExerciseKind,
  target: SetTarget | undefined,
  /** `kg` is the weight box as typed, in the unit on screen */
  typed: { reps: string; kg: string; seconds: string },
  unit: WeightUnit = 'kg',
  /** The weight the box may already be showing (the saved set) */
  known: Array<number | null | undefined> = [],
  /** What this set was last time: the numbers its blank boxes show */
  last: Partial<SetEntry> | null = null,
  /** The time box is in minutes (a run) */
  minutes = false
): { ok: true; set: SetEntry } | { ok: false; error: string } {
  const t = target ?? {};
  if (kind === 'time') {
    const raw = typed.seconds.trim();
    const seconds = raw ? typedSeconds(raw, minutes) : last?.seconds ?? t.seconds ?? null;
    if (raw && seconds == null) return { ok: false, error: minutes ? 'Minutes should be a number, like 40 or 32.5.' : 'Seconds should be a whole number.' };
    if (seconds == null) return { ok: false, error: minutes ? 'Type the minutes you ran.' : 'Type the seconds you held.' };
    if (seconds < 1 || seconds > LIMITS.secondsMax) return { ok: false, error: minutes ? 'Minutes should be between 1 and 1440.' : 'Seconds should be between 1 and 86400.' };
    return { ok: true, set: { reps: null, weight_kg: null, seconds } };
  }

  const rawReps = typed.reps.trim();
  const reps = rawReps ? parseWhole(rawReps) : last?.reps ?? singleReps(t);
  if (rawReps && reps == null) return { ok: false, error: 'Reps should be a whole number.' };
  if (reps == null) return { ok: false, error: 'Type the reps you did.' };
  if (reps > LIMITS.repsMax) return { ok: false, error: 'Reps go up to 1000.' };

  if (kind === 'reps') return { ok: true, set: { reps, weight_kg: null, seconds: null } };

  const rawKg = typed.kg.trim();
  const shown = rawKg ? parseDecimal(rawKg) : null;
  if (rawKg && shown == null) return { ok: false, error: `Weight should be a number, like ${unit === 'lbs' ? '135' : '62.5'}.` };
  const weight = shown != null ? typedWeightKg(shown, unit, [...known, t.weight_kg]) : last?.weight_kg ?? t.weight_kg ?? null;
  if (weight != null && weight > LIMITS.weightMax) return { ok: false, error: `Weight goes up to ${unit === 'lbs' ? '2200 lbs' : '1000 kg'}.` };
  return { ok: true, set: { reps, weight_kg: weight, seconds: null } };
}

// ============================================
// PROGRESS
// ============================================

export interface ProgressPoint {
  date: string;
  /** Top weight (weight and reps), most reps (reps only) or longest hold (time) */
  value: number;
  label: string;
}

export function progressPoints(exercise: ProgressExercise): ProgressPoint[] {
  return exercise.sessions
    .map((session) => {
      const top = bestSet(exercise.kind, session.sets);
      if (!top) return null;
      const value =
        exercise.kind === 'weight_reps'
          ? top.weight_kg != null && top.weight_kg > 0 ? top.weight_kg : top.reps ?? 0
          : exercise.kind === 'reps' ? top.reps ?? 0 : top.seconds ?? 0;
      return { date: session.date, value, label: formatSet(exercise.kind, top) };
    })
    .filter((p): p is ProgressPoint => p !== null);
}

/** The best set ever logged for an exercise, as "62.5 × 8" */
export function bestEverLabel(exercise: ProgressExercise): string | null {
  const all = exercise.sessions.flatMap((s) => s.sets);
  const top = bestSet(exercise.kind, all);
  return top ? formatSet(exercise.kind, top) : null;
}

// ============================================
// BUILDER CHECKS (the server checks the same rules; these word them early)
// ============================================

/** A fresh, unique key for an exercise inside a workout */
export function newBlockKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const inRange = (n: number | null | undefined, lo: number, hi: number) => n == null || (n >= lo && n <= hi);

export function workoutProblem(name: string, blocks: WorkoutBlock[]): string | null {
  if (!name.trim()) return 'Give the workout a name.';
  if (name.trim().length > LIMITS.nameMax) return 'Workout names can be up to 80 characters.';
  if (blocks.length === 0) return 'Add at least one exercise.';
  if (blocks.length > LIMITS.blocksMax) return 'A workout can hold up to 30 exercises.';
  for (const block of blocks) {
    if (block.sets.length < 1 || block.sets.length > LIMITS.setsMax) return `${block.name}: give it 1 to 20 sets.`;
    if ((block.notes ?? '').length > LIMITS.notesMax) return `${block.name}: notes can be up to 500 characters.`;
    if ((block.how_to ?? '').length > LIMITS.instructionsMax) return `${block.name}: How to do it can be up to 2,000 characters.`;
    for (const set of block.sets) {
      if (!inRange(set.reps_min, 0, LIMITS.repsMax) || !inRange(set.reps_max, 0, LIMITS.repsMax)) return `${block.name}: reps go up to 1000.`;
      if (set.reps_min != null && set.reps_max != null && set.reps_max < set.reps_min) return `${block.name}: a rep range goes from the lower number to the higher one.`;
      if (!inRange(set.weight_kg, 0, LIMITS.weightMax)) return `${block.name}: weight goes up to 1000 kg.`;
      if (!inRange(set.seconds, 0, LIMITS.secondsMax)) return `${block.name}: time goes up to 86400 seconds.`;
    }
    if (block.tempo) {
      const { up, top, down, bottom } = block.tempo;
      const ok = (v: number) => Number.isInteger(v) && v >= 0 && v <= LIMITS.tempoMax;
      if (!(up === 'X' || ok(up)) || !ok(top) || !ok(down) || !ok(bottom)) return `${block.name}: tempo takes whole seconds from 0 to 20, or X for Up.`;
    }
  }
  return null;
}

/**
 * The first problem with a program, in the server's words, or null. A
 * program needs a training day, cardio or a running habit (one with no
 * until date; ended habits don't count).
 */
export function programProblem(name: string, content: ProgramContent): string | null {
  if (!name.trim()) return 'Give the program a name.';
  if (name.trim().length > LIMITS.nameMax) return 'Program names can be up to 80 characters.';
  if (content.phases.length < 1 || content.phases.length > LIMITS.phasesMax) return 'A program has 1 to 6 phases.';
  for (const phase of content.phases) {
    if (!Number.isInteger(phase.weeks) || phase.weeks < 1 || phase.weeks > LIMITS.weeksMax) return 'Each phase runs for 1 to 52 weeks.';
  }
  if (programWeeks(content) > LIMITS.weeksMax) return 'A program can run for up to 52 weeks in total.';
  const cardio = content.cardio;
  if (cardio) {
    if (!Number.isInteger(cardio.minutes) || cardio.minutes < 1 || cardio.minutes > LIMITS.cardioMinutesMax) return 'Cardio needs a number of minutes from 1 to 600.';
    if (cardio.days.length === 0) return 'Pick at least one cardio day.';
  }
  const habits = (content.habits ?? []).filter((h) => !h.until).length;
  if (programWorkoutCount(content) === 0 && !cardio && habits === 0) return 'Pick at least one training day, or add cardio or a habit.';
  return null;
}

// ============================================
// ERRORS
// ============================================

/**
 * Words for an error from a training call. The server's own messages are
 * written for people (they come back as code P0001); anything else gets a
 * plain fallback. Nothing is retried quietly: the caller shows this.
 */
/**
 * A library holds one thing per name: the words to show when a name is
 * already used by another workout, program or habit there (capitals and
 * extra spaces don't make a name different), or null when it's free.
 */
export function nameTakenProblem(kind: 'workout' | 'program' | 'habit', name: string, others: Iterable<string>): string | null {
  const clean = (v: string) => v.trim().replace(/\s+/g, ' ').toLowerCase();
  const mine = clean(name);
  for (const other of others) {
    if (clean(other) === mine) return `You already have a ${kind} called ${other.trim()}. Give this one a different name.`;
  }
  return null;
}

/** An error the screens show in its own words (as the server's refusals are) */
export const sayError = (message: string): Error => Object.assign(new Error(message), { code: 'P0001' });

export function trainingErrorMessage(err: unknown, fallback = "That didn't save. Try again."): string {
  const e = (err ?? {}) as { code?: string; message?: string };
  const message = typeof e.message === 'string' ? e.message : '';
  if (/failed to fetch|network ?error|network request failed|load failed/i.test(message)) {
    return "Couldn't reach the server. Check your connection and try again.";
  }
  if (e.code === '42501' || /access denied|row-level security|permission denied/i.test(message)) {
    return "You don't have access to that.";
  }
  if (e.code === '23505') return 'That name is already taken in the library.';
  if (e.code === 'P0001' && message) return message;
  return fallback;
}

// ============================================
// Who sees the Program part
// ============================================

/** 'checking' until the app has heard back about this person */
export type ProgramAccess = 'yes' | 'no' | 'checking';

/**
 * Whether this person may open the Program part. The owner shows it client
 * by client from the user table in Admin (user_profiles.program_enabled, off
 * by default); staff always see their own. `checked` is false until the
 * account type and the switch have both answered, so a first open on a new
 * phone waits instead of turning the person away.
 */
export function programAccess(flags: { staff: boolean; enabled: boolean; checked: boolean }): ProgramAccess {
  if (flags.staff || flags.enabled) return 'yes';
  return flags.checked ? 'no' : 'checking';
}
