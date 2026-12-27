/**
 * Workout-screen helpers for the client's Train tab: the plan line under an
 * exercise, which exercise is open and which are finished, set progress, the
 * best-set and top-set lines, how-to steps, the tempo in words, who may remove
 * what, the add-a-workout window, a workout row's quiet sub line and the
 * exercise picker's "last time" labels.
 *
 * Pure functions with type imports only, so `node --test
 * tests/training-workout.test.mjs` can load this file directly. The few small
 * helpers it shares with utils/training.ts (dates, kilograms, best set) are
 * repeated here for that reason; they follow the same rules.
 */

import type { WeightUnit } from './units';
import type {
  ClientProgram,
  ClientWorkout,
  Equipment,
  ExerciseKind,
  HistorySet,
  LoggedSet,
  ProgramContent,
  ProgressExercise,
  ProgressSession,
  SetChange,
  SetTarget,
  SupersetName,
  TargetNote,
  Tempo,
  TrainingSession,
  WorkoutBlock,
} from '@/types/training';

/** Most set rows one exercise shows, whatever was logged */
export const MAX_SET_ROWS = 50;

/** Clients add workouts from 6 days ago to 62 days ahead (training_add_workout_to_day) */
export const ADD_WINDOW = { back: 6, ahead: 62 } as const;

// ============================================
// SMALL SHARED BITS (as in utils/training.ts)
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

const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

const formatKg = (n: number): string => String(Math.round(n * 100) / 100);

/** A lifted weight in the unit on screen: "61.25" in kg, "135" in lbs (the
 *  same sum as utils/units.ts; a test keeps the two in step) */
const weightText = (kg: number, unit: WeightUnit): string =>
  unit === 'lbs' ? String(Math.round(kg * 2.2046226218 * 10) / 10) : formatKg(kg);

/** The Walking exercise, however it is described (the same rule as
 *  utils/training.ts; a test keeps the two in step) */
const WALK_NAME = /^(?:(?:incline|treadmill|outdoor|brisk)\s+)*walk(?:ing)?$/i;

/** A line that is just words (a walk): no sets or reps, the client ticks it done */
export function isTextOnly(line: { kind: ExerciseKind; name?: string | null }): boolean {
  return line.kind === 'time' && WALK_NAME.test((line.name ?? '').trim());
}

/** What the coach typed for a text-only line; one saved before it had a box reads as its minutes */
export function lineText(block: Pick<WorkoutBlock, 'sets'> & { text?: string | null }): string {
  if (typeof block.text === 'string') return block.text.trim();
  const seconds = block.sets[0]?.seconds;
  if (!seconds) return '';
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  if (min === 0) return `${sec} sec`;
  return sec ? `${min} min ${sec} sec` : `${min} min`;
}

/** Seconds saved when a text-only line with no time of its own is ticked: the
 *  server wants a number for a timed exercise, and no screen shows this one */
export const TEXT_ONLY_SECONDS = 60;

const formatSeconds = (s: number): string => (s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${pad(s % 60)}`);

type SetNumbers = { reps: number | null; weight_kg: number | null; seconds: number | null };

/** Heaviest weight then most reps; most reps; longest hold */
const score = (kind: ExerciseKind, set: SetNumbers): [number, number] =>
  kind === 'weight_reps' ? [Number(set.weight_kg ?? 0), set.reps ?? 0] : kind === 'reps' ? [set.reps ?? 0, 0] : [set.seconds ?? 0, 0];

function topSet<T extends SetNumbers>(kind: ExerciseKind, sets: T[]): T | null {
  let best: T | null = null;
  for (const set of sets) {
    if (!best) {
      best = set;
      continue;
    }
    const a = score(kind, set);
    const b = score(kind, best);
    if (a[0] - b[0] > 0 || (a[0] === b[0] && a[1] - b[1] > 0)) best = set;
  }
  return best;
}

// ============================================
// DATES IN WORDS
// ============================================

/** "Thursday 10 Dec" */
export const dayTitle = (ymd: string): string => {
  const [, m, d] = ymd.split('-').map(Number);
  return `${WEEKDAY_LONG[isoWeekday(ymd) - 1]} ${d} ${MONTH_SHORT[m - 1]}`;
};

/** "12 Nov", with the year when it isn't this year's: "12 Nov 2025" */
export const dayMonthOf = (ymd: string, today: string): string => {
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}${ymd.slice(0, 4) === today.slice(0, 4) ? '' : ` ${y}`}`;
};

// ============================================
// SETS IN WORDS
// ============================================

/** "100 kg × 5", "12 reps", "45s" */
export function setText(kind: ExerciseKind, set: SetNumbers, unit: WeightUnit = 'kg'): string {
  if (kind === 'time') return set.seconds != null ? formatSeconds(set.seconds) : '';
  const reps = set.reps ?? 0;
  const weight = set.weight_kg == null ? 0 : Number(set.weight_kg);
  if (kind === 'weight_reps' && weight > 0) return `${weightText(weight, unit)} ${unit} × ${reps}`;
  return plural(reps, 'rep');
}

/** "100 × 5", "12 reps", "45s": the short form for "Last time" and the picker */
export function shortSetText(kind: ExerciseKind, set: SetNumbers, unit: WeightUnit = 'kg'): string {
  if (kind === 'time') return set.seconds != null ? formatSeconds(set.seconds) : '';
  const reps = set.reps ?? 0;
  const weight = set.weight_kg == null ? 0 : Number(set.weight_kg);
  if (kind === 'weight_reps' && weight > 0) return `${weightText(weight, unit)} × ${reps}`;
  return plural(reps, 'rep');
}

/** "8–10", "8", or null for no rep target */
export function repsRange(t: SetTarget): string | null {
  const min = t.reps_min ?? null;
  const max = t.reps_max ?? null;
  if (min == null && max == null) return null;
  if (min == null) return `${max}`;
  if (max == null || max === min) return `${min}`;
  return `${min}–${max}`;
}

/** One value per set, in words; null when no set has one */
function targetPart(values: (string | null)[], unit: (joined: string, last: string) => string): string | null {
  const given = values.filter((v): v is string => v != null);
  if (given.length === 0) return null;
  const same = values.every((v) => v === values[0]);
  const joined = same ? given[0] : given.join(', ');
  return unit(joined, given[given.length - 1]);
}

/** "1·0·3·1", with X for an explosive lift */
export const tempoCode = (t: Tempo): string => `${t.up}·${t.top}·${t.down}·${t.bottom}`;

/**
 * The plan in one quiet line, in the owner's words:
 * "3 sets · 8–10 reps · tempo 1·0·3·1", "3 sets · 8 reps · 60 kg",
 * "3 sets · 12, 10, 8 reps · 50, 55, 60 kg", "3 sets · 45s".
 */
export function planLine(
  block: Pick<WorkoutBlock, 'kind' | 'sets' | 'tempo' | 'drop_set' | 'drop_sets' | 'warm_ups' | 'rest_seconds'> & { name?: string | null; text?: string | null },
  unit: WeightUnit = 'kg'
): string {
  // A walk is its words, with no sets to count
  if (isTextOnly(block)) return lineText(block);
  const bits = [plural(block.sets.length, 'set')];
  if (block.kind === 'time') {
    const time = targetPart(
      block.sets.map((s) => (s.seconds != null ? formatSeconds(s.seconds) : null)),
      (joined) => joined
    );
    if (time) bits.push(time);
  } else {
    const reps = targetPart(block.sets.map(repsRange), (joined, last) => `${joined} ${last === '1' ? 'rep' : 'reps'}`);
    if (reps) bits.push(reps);
    if (block.kind === 'weight_reps') {
      const kg = targetPart(
        block.sets.map((s) => (s.weight_kg != null ? weightText(Number(s.weight_kg), unit) : null)),
        (joined) => `${joined} ${unit}`
      );
      if (kg) bits.push(kg);
    }
  }
  if (block.tempo) bits.push(`tempo ${tempoCode(block.tempo)}`);
  const warmUps = warmUpCount(block);
  if (warmUps) bits.push(plural(warmUps, 'warm-up'));
  const drops = dropSetNumbers(block).length;
  if (drops) bits.push(drops === 1 ? 'drop set' : `${drops} drop sets`);
  if (block.rest_seconds) bits.push(`rest ${restText(block.rest_seconds)}`);
  return bits.join(' · ');
}

// ============================================
// REST, SUPERSETS, DROP SETS AND WARM-UPS
// ============================================

/** A rest in the coach's words: "60 sec", "90 sec", "2 min", "2 min 30 sec" */
export function restText(seconds: number): string {
  if (seconds < 120) return `${seconds} sec`;
  const rest = seconds % 60;
  return rest ? `${Math.floor(seconds / 60)} min ${rest} sec` : `${seconds / 60} min`;
}

/**
 * Which sets of an exercise are drop sets, as set numbers from 1, in order.
 * Only weighted exercises have them. A workout saved before a set could be
 * picked marks the last set.
 */
export function dropSetNumbers(block: Pick<WorkoutBlock, 'sets' | 'drop_set' | 'drop_sets'> & { kind?: WorkoutBlock['kind'] }): number[] {
  const total = block.sets.length;
  if (total === 0 || (block.kind && block.kind !== 'weight_reps')) return [];
  if (Array.isArray(block.drop_sets)) {
    const picked = new Set(block.drop_sets.filter((n) => Number.isInteger(n) && n >= 1 && n <= total));
    return [...picked].sort((a, b) => a - b);
  }
  return block.drop_set === true ? [total] : [];
}

/** "the last set", "set 2", "sets 1 and 3", "sets 1, 2 and 3" */
export function dropSetWhere(numbers: number[], total: number): string {
  if (numbers.length === 1) return numbers[0] === total ? 'the last set' : `set ${numbers[0]}`;
  return `sets ${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]}`;
}

/** What a drop set asks for, in How to do it */
export const dropSetHow = (numbers: number[], total: number): string =>
  `Drop set on ${dropSetWhere(numbers, total)}: when you hit failure, drop to about half the weight and keep going to failure again, with no rest in between. Don't count the reps on the drop.`;

/** The usual case, a drop set on the last set */
export const DROP_SET_HOW = dropSetHow([1], 1);

/** The same in one short line, under the set itself */
export const DROP_SET_SHORT = 'Drop set: at failure, halve the weight and keep going.';

/** Most warm-up sets one exercise has */
export const WARM_UP_MAX = 2;

/** What every warm-up set asks for */
export const WARM_UP_REPS = '6–8';

/** How to do one, in a short line under the warm-up sets themselves */
export const WARM_UP_SHORT = 'Warm-up: nice and slow, no fatigue. Just feel your muscles.';

/** How many warm-up sets an exercise starts with. Only weighted ones have them. */
export function warmUpCount(block: Pick<WorkoutBlock, 'warm_ups'> & { kind?: WorkoutBlock['kind'] }): number {
  if (block.kind && block.kind !== 'weight_reps') return 0;
  const n = Number(block.warm_ups);
  return Number.isInteger(n) && n > 0 ? Math.min(n, WARM_UP_MAX) : 0;
}

/** The coach's steps up to the first set: 60% of its weight, or 30% and then 60% */
export const warmUpPercents = (count: number): number[] => (count >= 2 ? [30, 60] : count === 1 ? [60] : []);

/**
 * The weight for a warm-up set, as the number to load in the client's unit:
 * that share of the first set's weight, to the nearest 2.5 kg or 5 lbs. On a
 * light exercise, where that would be nothing or no lighter than the set
 * itself, it goes to the nearest half instead. Null when the weight isn't known.
 */
export function warmUpWeight(firstSetKg: number | null | undefined, percent: number, unit: WeightUnit = 'kg'): string | null {
  const full = firstSetKg == null ? 0 : Number(weightText(Number(firstSetKg), unit));
  if (!(full > 0)) return null;
  const share = (full * percent) / 100;
  const step = LIFT_STEPS[unit].small;
  const loaded = Math.round(share / step) * step;
  return String(loaded > 0 && loaded < full ? loaded : Math.round(share * 2) / 2 || 0.5);
}

/** What the warm-up asks for, in How to do it */
export const warmUpHow = (count: number): string =>
  `Warm-up: before your first set, ${
    count >= 2 ? 'do 2 sets, the first with 30% of its weight and the second with 60%' : 'do 1 set with 60% of its weight'
  }. 6 to 8 reps each time, nice and slow, without any fatigue. The point is to feel your muscles, not to exhaust them.`;

/** Most sets a client can take an exercise to (the server's limit for a workout) */
export const SETS_MAX = 20;

/**
 * The day's workout with one exercise's sets changed: a set added at the end
 * or deleted, marked as a drop set or not, a warm-up added or deleted.
 * `index` is the set's place from 0.
 *
 * It says exactly what training_change_sets does on the server, so the screen
 * can show a change before the answer comes. Deleting a set takes its logged
 * numbers with it and moves the ones after it up a place.
 */
export function changeSets<T extends Pick<TrainingSession, 'blocks' | 'sets' | 'status' | 'started_at'>>(
  session: T,
  blockKey: string,
  change: SetChange,
  index = 0
): T {
  const block = session.blocks.find((b) => b.key === blockKey);
  if (!block) return session;
  const withBlock = (next: WorkoutBlock) => session.blocks.map((b) => (b.key === blockKey ? next : b));

  if (change === 'warm_up_add' || change === 'warm_up_delete') {
    const count = warmUpCount(block);
    const now = change === 'warm_up_add' ? Math.min(WARM_UP_MAX, count + 1) : Math.max(0, count - 1);
    const { warm_ups: _was, ...rest } = block;
    return { ...session, blocks: withBlock(now ? { ...rest, warm_ups: now } : rest) };
  }

  // Sets once added on the screen alone may have been logged past the plan: they count as added
  const sets = [...block.sets];
  const drops = dropSetNumbers(block);
  const { added: _added, ...likeLast } = sets[sets.length - 1] ?? {};
  while (sets.length < rowCount(block, session.sets)) sets.push({ ...likeLast, added: true });

  if (change === 'add') {
    sets.push({ ...likeLast, added: true });
  } else if (change === 'delete') {
    sets.splice(index, 1);
  }
  const at = index + 1;
  const marked =
    change === 'drop_on'
      ? [...drops.filter((n) => n !== at), at].sort((a, b) => a - b)
      : change === 'drop_off'
        ? drops.filter((n) => n !== at)
        : change === 'delete'
          ? drops.filter((n) => n !== at).map((n) => (n > at ? n - 1 : n))
          : drops;
  const { drop_set: _old, drop_sets: _were, ...rest } = block;
  const next = { ...session, blocks: withBlock({ ...rest, sets, ...(marked.length ? { drop_sets: marked } : {}) }) };
  if (change !== 'delete') return next;
  const logged = session.sets
    .filter((s) => s.block_key !== blockKey || s.set_index !== index)
    .map((s) => (s.block_key === blockKey && s.set_index > index ? { ...s, set_index: s.set_index - 1 } : s));
  // Its last logged set gone: the workout is back to not started, as when that set is unticked
  const emptied = logged.length === 0 && session.sets.length > 0;
  return {
    ...next,
    sets: logged,
    ...(emptied ? { started_at: null, status: session.status === 'done' ? ('planned' as const) : session.status } : {}),
  };
}

export interface SupersetPlace {
  /** The keys of the exercises in it, in order */
  keys: string[];
  /** Where this exercise sits in it, from 0 */
  position: number;
}

/**
 * Where each exercise sits in a superset, by its key. A superset is two or
 * more exercises next to each other with the same superset id; one left on
 * its own (its partner was moved or removed) isn't in one.
 */
export function supersetPlaces(blocks: Pick<WorkoutBlock, 'key' | 'superset'>[]): Map<string, SupersetPlace> {
  const places = new Map<string, SupersetPlace>();
  let i = 0;
  while (i < blocks.length) {
    const id = blocks[i].superset;
    let j = i + 1;
    if (id) while (j < blocks.length && blocks[j].superset === id) j++;
    if (id && j - i >= 2) {
      const keys = blocks.slice(i, j).map((b) => b.key);
      keys.forEach((key, position) => places.set(key, { keys, position }));
    }
    i = j;
  }
  return places;
}

/** The blocks as they should be saved: a superset id only where there really is a superset */
export function tidySupersets<T extends Pick<WorkoutBlock, 'key' | 'superset'>>(blocks: T[]): T[] {
  const places = supersetPlaces(blocks);
  return blocks.map((b) => {
    if (places.has(b.key) || b.superset == null) return b;
    const { superset: _alone, ...rest } = b;
    return rest as T;
  });
}

/**
 * "Primary superset with Pull-up and Dip: one set of each in turn. Rest 2 min
 * 30 sec after every set, between the exercises too." `rest` is the rest in
 * words; without one it says "Rest after every set". `name` is what the
 * superset is called ("Primary"); one with no name is just "Superset with …".
 */
export function supersetSentence(names: string[], rest?: string | null, name?: string | null): string {
  const others = names.length <= 1 ? names[0] ?? '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${name ? `${name} superset` : 'Superset'} with ${others}: one set of each in turn. ${rest ? `Rest ${rest}` : 'Rest'} after every set, between the exercises too.`;
}

/** The line at the head of a superset's card: alternate, and how long to rest */
export function supersetHow(rest?: string | null): string {
  return `Alternate the exercises, one set of each in turn. ${rest ? `Rest ${rest}` : 'Rest'} after every set.`;
}

// ============================================
// THE SUPERSETS' NAMES: PRIMARY, SECONDARY, TERTIARY
// ============================================

/** The names, in the order the supersets come in a workout */
export const SUPERSET_NAMES: readonly SupersetName[] = ['primary', 'secondary', 'tertiary'];

const NAME_TEXT: Record<SupersetName, string> = { primary: 'Primary', secondary: 'Secondary', tertiary: 'Tertiary' };

/** Seconds to rest after every set of the superset with that name: 2 min 30 sec, 1 min 30 sec, 1 min */
export const NAMED_REST: Record<SupersetName, number> = { primary: 150, secondary: 90, tertiary: 60 };

/** What a superset is called on screen: "Primary", or "Superset" for one with no name */
export const supersetLabel = (name: SupersetName | null | undefined): string => (name ? NAME_TEXT[name] : 'Superset');

/** A named superset's rest in words: "2 min 30 sec", "1 min 30 sec", "1 min" */
export function namedRestText(name: SupersetName): string {
  const seconds = NAMED_REST[name];
  const min = Math.floor(seconds / 60);
  const sec = seconds % 60;
  return [min ? `${min} min` : '', sec ? `${sec} sec` : ''].filter(Boolean).join(' ');
}

/**
 * The name of the superset each line is in, by its key (null = no name).
 *
 * The names follow the order of the workout: its first superset is Primary,
 * its second Secondary, its third Tertiary. A line on its own, a walk and any
 * superset after the third have none. Nothing is saved for this: the names
 * are read off the supersets every time, so a workout saved long ago has
 * them too, and moving or ungrouping a superset renames the rest by itself.
 */
export function supersetNames(blocks: Pick<WorkoutBlock, 'key' | 'superset'>[]): Map<string, SupersetName | null> {
  const out = new Map<string, SupersetName | null>();
  const places = supersetPlaces(blocks);
  let supersets = 0;
  for (const block of blocks) {
    const place = places.get(block.key);
    if (place?.position === 0) supersets++;
    out.set(block.key, place && supersets <= SUPERSET_NAMES.length ? SUPERSET_NAMES[supersets - 1] : null);
  }
  return out;
}

export interface WorkoutRun {
  /** The superset's name, or null for lines that are in no named superset */
  name: SupersetName | null;
  /** The keys of its lines, in order */
  keys: string[];
}

/**
 * The workout as the client's screen lays it out: each named superset on its
 * own, and the lines between them (walks, single exercises, a superset with
 * no name) together.
 */
export function workoutRuns(blocks: Pick<WorkoutBlock, 'key' | 'superset'>[]): WorkoutRun[] {
  const names = supersetNames(blocks);
  const runs: WorkoutRun[] = [];
  for (const block of blocks) {
    const name = names.get(block.key) ?? null;
    const last = runs[runs.length - 1];
    if (last && last.name === name) last.keys.push(block.key);
    else runs.push({ name, keys: [block.key] });
  }
  return runs;
}

/**
 * Seconds to rest after a set of this line: its superset's rest when the
 * superset has a name, its own rest otherwise, or null when it has neither.
 */
export function restSecondsFor(block: Pick<WorkoutBlock, 'rest_seconds'>, name: SupersetName | null | undefined): number | null {
  if (name) return NAMED_REST[name];
  const own = Number(block.rest_seconds);
  return Number.isFinite(own) && own > 0 ? own : null;
}

/** A timer's face: "0:45", "2:30", "1:02:10" */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** "1s up, no pause at the top, 3s down, 1s pause at the bottom": up, the top, down, the bottom */
export function tempoSentence(t: Tempo): string {
  const up = t.up === 'X' ? 'explosive up' : `${t.up}s up`;
  const top = t.top === 0 ? 'no pause at the top' : `${t.top}s pause at the top`;
  const down = `${t.down}s down`;
  const bottom = t.bottom === 0 ? 'no pause at the bottom' : `${t.bottom}s pause at the bottom`;
  return [up, top, down, bottom].join(', ');
}

/** "Best set 100 kg × 8 on 12 Nov" (the best before this workout), or "First time doing this one" */
export function bestLine(
  kind: ExerciseKind,
  best: (SetNumbers & { date: string }) | null | undefined,
  today: string,
  unit: WeightUnit = 'kg'
): string {
  if (!best) return 'First time doing this one';
  const text = setText(kind, best, unit);
  return text ? `Best set ${text} on ${dayMonthOf(best.date, today)}` : 'First time doing this one';
}

// ============================================
// THE TARGET, IN WORDS
// ============================================

const TO_FAILURE = 'Go to failure on every set.';

/** The coach's jumps to the next weight: the small one under `from` or for a
 *  weight held in one hand, the big one from `from` up */
const LIFT_STEPS = { kg: { small: 2.5, big: 5, from: 30 }, lbs: { small: 5, big: 10, from: 65 } };

/** A dumbbell, a kettlebell, or one arm at a time: the number is what one hand lifts */
const oneHanded = (name: string | null | undefined, equipment: Equipment | null | undefined): boolean =>
  equipment === 'Dumbbell' || equipment === 'Kettlebell' || /dumbbell|kettlebell|\b(one|single)[ -](arm|hand)/i.test(name ?? '');

/** One step up from a weight (two when `double`), stepping in the client's own
 *  unit so the number is one they can load; back in kg */
function stepUp(heldKg: number, unit: WeightUnit, oneHand: boolean, double: boolean): number {
  const { small, big, from } = LIFT_STEPS[unit];
  const held = Number(weightText(heldKg, unit));
  const to = held + (!oneHand && held >= from ? big : small) * (double ? 2 : 1);
  return unit === 'lbs' ? to / 2.2046226218 : to;
}

/** Weights are kept to two decimals, so this is "the same weight" */
const sameWeight = (a: number, b: number): boolean => Math.abs(a - b) < 0.005;

/**
 * What to do with the weight today, as one line above the sets, for an
 * exercise the coach turned the target on for (weighted exercises only).
 * One of two things, both ending in the coach's "Go to failure on every set.":
 *
 *   "Stay at 22.5 kg until you breach 10 reps."
 *   "Go up to 25 kg. If a set drops under 8 reps, do the rest at 22.5 kg."
 *
 * The weight to go up to is one the client has already tried or the coach
 * planned; otherwise it is one step up (LIFT_STEPS): the small step under
 * 30 kg or for a weight held in one hand, the big one from 30 kg. Two steps
 * when last time every set was 2 or more reps past the top.
 *
 * Nothing is stored: the line is read off what the client has lifted, every
 * time. `workouts` is every earlier workout that counts for this exercise,
 * oldest first (the caller picks them: the same workout, in this program).
 *
 * The weight held is the heaviest the client has done every set at, in one
 * workout. It never comes down by itself: a lighter day, or fewer reps,
 * changes nothing. Going heavier is earned at that weight by every set at
 * the top of the rep range, or by one set past the top with the rest in
 * range, and once earned it stays earned. From then the line says to go up,
 * until a workout has every set at the new weight, which then becomes the
 * weight held. No rep goals per set. A first time has no line (null), and so
 * does a plan with a different weight on each set.
 */
export function targetNote(
  block: Pick<WorkoutBlock, 'kind' | 'sets' | 'auto_target'> & { name?: string | null },
  workouts: { sets: HistorySet[] }[] | null | undefined,
  unit: WeightUnit = 'kg',
  equipment?: Equipment | null
): string | null {
  if (block.auto_target !== true || block.kind !== 'weight_reps') return null;
  // A set the client added today is not part of the plan
  const plan = block.sets.filter((s) => !s.added);
  if (plan.length === 0) return null;
  const planned = plan.length;
  const tops = plan.map((s) => s.reps_max ?? s.reps_min ?? null);
  const bottoms = plan.map((s) => s.reps_min ?? s.reps_max ?? null);
  if (tops.some((t) => t == null)) return null;
  const planWeights = plan.map((s) => Number(s.weight_kg ?? 0));
  if (!planWeights.every((w) => sameWeight(w, planWeights[0]))) return null;
  const planWeight = planWeights[0];

  // Each workout as the sets that count: the plan's set numbers, with a weight and reps
  const weightOf = (s: HistorySet) => Number(s.weight_kg ?? 0);
  const done = (workouts ?? [])
    .map((w) => w.sets.filter((s) => s.set_index >= 0 && s.set_index < planned && s.reps != null && weightOf(s) > 0))
    .filter((sets) => sets.length > 0);
  if (done.length === 0) return null;
  const last = done[done.length - 1];
  const everySet = (sets: HistorySet[]) => new Set(sets.map((s) => s.set_index)).size >= planned;
  const lightest = (sets: HistorySet[]) => Math.min(...sets.map(weightOf));
  const heaviest = (sets: HistorySet[]) => Math.max(...sets.map(weightOf));

  // The weight held: the most that every set of one workout was done at.
  // With no whole workout yet, the lightest of last time.
  let held = 0;
  for (const sets of done) {
    if (everySet(sets)) held = Math.max(held, lightest(sets));
  }
  if (held === 0) held = lightest(last);
  const above = (w: number) => w > held && !sameWeight(w, held);

  // Earned at the weight held: every set at the top, or one past it with the rest in range
  const earned = done.some((sets) => {
    if (!everySet(sets) || above(heaviest(sets)) || lightest(sets) < held - 0.005) return false;
    const atTop = sets.every((s) => (s.reps ?? 0) >= (tops[s.set_index] ?? 0));
    const onePast = sets.some((s) => (s.reps ?? 0) > (tops[s.set_index] ?? 0)) && sets.every((s) => (s.reps ?? 0) >= (bottoms[s.set_index] ?? 0));
    return atTop || onePast;
  });

  // A heavier weight already tried (the latest one), or planned by the coach
  let tried = 0;
  for (let i = done.length - 1; i >= 0 && tried === 0; i--) {
    if (above(heaviest(done[i]))) tried = heaviest(done[i]);
  }
  const next = Math.max(tried, above(planWeight) ? planWeight : 0);

  const kg = (n: number) => `${weightText(n, unit)} ${unit}`;
  const oneRange = tops.every((t) => t === tops[0]) && bottoms.every((b) => b === bottoms[0]);
  if (!earned && !above(heaviest(last)) && !above(planWeight)) {
    return `Stay at ${kg(held)} until you breach ${oneRange ? plural(tops[0] ?? 0, 'rep') : 'the top of the rep range'}. ${TO_FAILURE}`;
  }
  const under = oneRange ? `under ${plural(bottoms[0] ?? 0, 'rep')}` : 'under its rep range';
  // Well past it: last time every set was at the weight held, 2 or more over the top
  const smashed =
    everySet(last) &&
    !above(heaviest(last)) &&
    lightest(last) >= held - 0.005 &&
    last.every((s) => (s.reps ?? 0) >= (tops[s.set_index] ?? 0) + 2);
  const to = next > 0 ? next : stepUp(held, unit, oneHanded(block.name, equipment), smashed);
  return `Go up to ${kg(to)}. If a set drops ${under}, do the rest at ${kg(held)}. ${TO_FAILURE}`;
}

/** Where an exercise's target stands across a program's workouts: on every
 *  weighted line of it, on none, or on some (set per workout in the builder) */
export type TargetState = 'on' | 'off' | 'mixed';

export interface ProgramTarget {
  exercise_id: string;
  name: string;
  state: TargetState;
}

/** A line that can carry a target: a weighted exercise (not a walk's text) */
const takesTarget = (b: Pick<WorkoutBlock, 'kind' | 'name'>): boolean => b.kind === 'weight_reps' && !isTextOnly({ kind: b.kind, name: b.name });

/**
 * The weighted exercises of a program's workouts, each once, in the order
 * they come, with where its target stands. For the coach's list of target
 * switches (Progress).
 */
export function programTargets(workouts: { blocks: WorkoutBlock[] }[]): ProgramTarget[] {
  const seen = new Map<string, { name: string; on: number; lines: number }>();
  for (const workout of workouts) {
    for (const block of workout.blocks) {
      if (!takesTarget(block)) continue;
      const entry = seen.get(block.exercise_id) ?? { name: block.name, on: 0, lines: 0 };
      entry.lines += 1;
      if (block.auto_target === true) entry.on += 1;
      seen.set(block.exercise_id, entry);
    }
  }
  return [...seen].map(([exercise_id, e]) => ({
    exercise_id,
    name: e.name,
    state: e.on === 0 ? 'off' : e.on === e.lines ? 'on' : 'mixed',
  }));
}

/**
 * The same workouts with the target switched for some exercises (exercise id
 * to on or off): every weighted line of that exercise, in every workout.
 * Lines of other exercises, and workouts without those exercises, come back
 * as they were. Off is saved as no auto_target at all, like the builder.
 */
export function withTargets<T extends { blocks: WorkoutBlock[] }>(workouts: T[], changes: ReadonlyMap<string, boolean>): T[] {
  return workouts.map((workout) => {
    let touched = false;
    const blocks = workout.blocks.map((block) => {
      const want = changes.get(block.exercise_id);
      if (want === undefined || !takesTarget(block) || (block.auto_target === true) === want) return block;
      touched = true;
      const { auto_target: _was, ...rest } = block;
      if (want) return { ...rest, auto_target: true };
      // Off takes the written words with it
      const { target_note: _note, ...plain } = rest;
      return plain;
    });
    return touched ? { ...workout, blocks } : workout;
  });
}

// ============================================
// A TARGET IN THE COACH'S WORDS
// ============================================

/** Longest target the coach can type */
export const TARGET_NOTE_MAX = 220;

/** A written target while it still stands: written for this client, and no
 *  workout with the exercise since the one it was written after. `lastDone` is
 *  the day of the client's latest earlier workout with the exercise. */
export function liveTargetNote(
  note: TargetNote | null | undefined,
  userId: string,
  lastDone: string | null | undefined
): TargetNote | null {
  if (!note || !note.text || note.for !== userId) return null;
  return lastDone && lastDone > (note.after ?? '') ? null : note;
}

/** The written target each exercise of a program carries for this client, by
 *  exercise id (the latest one saved, when lines differ). One that came along
 *  with a copied workout is someone else's and is left out. */
export function programNotes(workouts: { blocks: WorkoutBlock[] }[], userId: string): Map<string, TargetNote> {
  const out = new Map<string, TargetNote>();
  for (const workout of workouts) {
    for (const block of workout.blocks) {
      const note = block.target_note;
      if (!note || note.for !== userId || !takesTarget(block) || block.auto_target !== true) continue;
      const seen = out.get(block.exercise_id);
      if (!seen || note.on > seen.on) out.set(block.exercise_id, note);
    }
  }
  return out;
}

/**
 * The same workouts with written targets saved or cleared (exercise id to the
 * note, or null), on every weighted line of the exercise. A saved note turns
 * the target on; clearing one leaves the switch as it was, so the worked-out
 * line comes back.
 */
export function withTargetNotes<T extends { blocks: WorkoutBlock[] }>(
  workouts: T[],
  notes: ReadonlyMap<string, TargetNote | null>
): T[] {
  return workouts.map((workout) => {
    let touched = false;
    const blocks = workout.blocks.map((block) => {
      const note = notes.get(block.exercise_id);
      if (note === undefined || !takesTarget(block) || (note === null && !block.target_note)) return block;
      touched = true;
      const { target_note: _was, ...rest } = block;
      return note ? { ...rest, auto_target: true, target_note: note } : rest;
    });
    return touched ? { ...workout, blocks } : workout;
  });
}

/** What a coach's target for one exercise goes by */
export interface TargetContext {
  /** The line of the workout the client is due to do next */
  block: WorkoutBlock;
  /** The earlier workouts the automatic line reads, oldest first */
  past: ProgressSession[];
  /** The day they last did the exercise, in any workout; null if never */
  lastDone: string | null;
}

/**
 * The same reading of an exercise the client's workout screen makes, for the
 * coach's Progress: of the workouts that hold it, the one done longest ago is
 * next; its automatic line goes by that workout's days since the program
 * began, or by last time when there are none. `sessions` are the client's
 * workouts with the exercise, oldest first. Null if no weighted line holds it.
 */
export function targetContext(
  exerciseId: string,
  workouts: { name: string; blocks: WorkoutBlock[] }[],
  sessions: ProgressSession[],
  programStart: string
): TargetContext | null {
  const lastOf = (name: string) => sessions.filter((s) => s.workout === name).at(-1)?.date ?? '';
  const holding = workouts
    .map((w) => ({ name: w.name, block: w.blocks.find((b) => b.exercise_id === exerciseId && takesTarget(b)) }))
    .filter((w): w is { name: string; block: WorkoutBlock } => !!w.block);
  if (holding.length === 0) return null;
  const next = holding.reduce((a, b) => (lastOf(b.name) < lastOf(a.name) ? b : a));
  const here = sessions.filter((s) => s.workout === next.name && s.date >= programStart);
  return {
    block: next.block,
    past: here.length > 0 ? here : sessions.slice(-1),
    lastDone: sessions.at(-1)?.date ?? null,
  };
}

/** How many of the latest workouts go to the AI for one exercise */
const ASK_WORKOUTS = 6;

/** One exercise as the AI is asked about it: names, plan and numbers only */
export function targetAsk(
  exerciseId: string,
  name: string,
  context: TargetContext,
  sessions: ProgressSession[],
  lastNote: TargetNote | null | undefined,
  unit: WeightUnit,
  equipment?: Equipment | null
) {
  return {
    exercise_id: exerciseId,
    name,
    plan: planLine(context.block, unit),
    usual_line: targetNote({ ...context.block, auto_target: true }, context.past, unit, equipment),
    ...(lastNote ? { last_written_target: { text: lastNote.text, on: lastNote.on } } : {}),
    workouts: sessions.slice(-ASK_WORKOUTS).map((s) => ({
      date: s.date,
      workout: s.workout,
      sets: [...s.sets].sort((a, b) => a.set_index - b.set_index).map((set) => setText('weight_reps', set, unit)),
    })),
  };
}

// ============================================
// THE EXERCISE LIST
// ============================================

type Block = Pick<WorkoutBlock, 'key' | 'kind' | 'sets'> & { name?: string | null; text?: string | null };

/** A line as the counters read it (kind and name tell a walk from the rest) */
type CountedBlock = Pick<WorkoutBlock, 'key' | 'sets'> & { kind?: ExerciseKind; name?: string | null };

/** Rows the set table shows: its sets, never fewer than the sets logged. A walk is one tick. Warm-ups aren't counted. */
export function rowCount(block: CountedBlock, sets: LoggedSet[]): number {
  if (block.kind && isTextOnly({ kind: block.kind, name: block.name })) return 1;
  const loggedMax = sets.filter((s) => s.block_key === block.key).reduce((m, s) => Math.max(m, s.set_index + 1), 0);
  return Math.min(MAX_SET_ROWS, Math.max(block.sets.length, loggedMax));
}

export interface BlockProgress {
  /** Sets ticked */
  logged: number;
  /** Rows in its table */
  rows: number;
  /** Every row ticked */
  finished: boolean;
}

export function blockProgress(block: CountedBlock, sets: LoggedSet[]): BlockProgress {
  const rows = rowCount(block, sets);
  const done = new Set(sets.filter((s) => s.block_key === block.key && s.set_index < rows).map((s) => s.set_index));
  return { logged: done.size, rows, finished: rows > 0 && done.size >= rows };
}

/** "5 of 17 sets done" across the workout: rows ticked out of rows shown */
export function setProgress(blocks: CountedBlock[], sets: LoggedSet[]): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const block of blocks) {
    const p = blockProgress(block, sets);
    done += p.logged;
    total += p.rows;
  }
  return { done, total };
}

/** The exercise to open first: the first one not finished, or null when all are */
export function firstUnfinished(blocks: Pick<WorkoutBlock, 'key' | 'sets'>[], sets: LoggedSet[]): string | null {
  return blocks.find((b) => !blockProgress(b, sets).finished)?.key ?? null;
}

/** After one finishes: the next unfinished exercise below it, else the first one above it, else null */
export function nextUnfinished(
  blocks: Pick<WorkoutBlock, 'key' | 'sets'>[],
  sets: LoggedSet[],
  afterKey: string
): string | null {
  const at = blocks.findIndex((b) => b.key === afterKey);
  const order = at < 0 ? blocks : [...blocks.slice(at + 1), ...blocks.slice(0, at)];
  return order.find((b) => !blockProgress(b, sets).finished)?.key ?? null;
}

/** A finished exercise, folded: "Top set 100 kg × 5 · 4 of 4 sets" */
export function finishedLine(block: Block, sets: LoggedSet[], unit: WeightUnit = 'kg'): string {
  if (isTextOnly(block)) return 'Done';
  const mine = sets.filter((s) => s.block_key === block.key);
  const { logged, rows } = blockProgress(block, sets);
  const count = `${logged} of ${plural(rows, 'set')}`;
  const top = topSet(block.kind, mine);
  const text = top ? setText(block.kind, top, unit) : '';
  return text ? `Top set ${text} · ${count}` : count;
}

/** A folded exercise that isn't finished: its plan, and how far it got if started */
export function foldedLine(
  block: Pick<WorkoutBlock, 'key' | 'kind' | 'sets' | 'tempo' | 'drop_set' | 'drop_sets' | 'warm_ups' | 'rest_seconds'> & { name?: string | null; text?: string | null },
  sets: LoggedSet[],
  unit: WeightUnit = 'kg'
): string {
  const { logged, rows } = blockProgress(block, sets);
  const plan = planLine(block, unit);
  if (isTextOnly(block)) return plan;
  return logged > 0 ? `${plan} · ${logged} of ${rows} done` : plan;
}

/**
 * The library's how-to text as numbered steps: one step per line, with any
 * numbering or bullets the writer typed taken off (the screen numbers them).
 * Text written as one paragraph becomes a step per sentence (a full stop,
 * then a space and a capital, so "1.5 kg" stays whole).
 */
export function howToSteps(text: string | null | undefined): string[] {
  const lines = (text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^(?:\d{1,2}[.):]|[-•*–])\s+/, '').trim())
    .filter((line) => line.length > 0);
  if (lines.length !== 1) return lines;
  // Written without a "look behind" in the pattern on purpose: iPhones on iOS
  // older than 16.4 cannot load a script that contains one, so the whole app
  // would open blank for them. The one line has no line break in it, so a
  // line break is a safe place holder for where to cut.
  return lines[0]
    .replace(/([.!?])\s+(?=[A-Z])/g, '$1\n')
    .split('\n')
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

/** How to do it in the coach's three parts. Any of them may be missing. */
export interface HowTo {
  /** Where the body and the weight go, as steps */
  technique: string[];
  /** The speed and the pauses, on one line */
  tempo: string | null;
  /** Where the mind goes during the rep */
  attention: string | null;
}

export type HowToPart = 'technique' | 'tempo' | 'attention';

/** Room for each part, so the three together fit the library's one how-to text */
export const HOW_TO_MAX: Record<HowToPart, number> = { technique: 900, tempo: 120, attention: 900 };

const HOW_TO_LABEL = /^\s*(technique|tempo|attention)\s*:\s*/i;

/**
 * The library's how-to text as the three parts the coach writes. It is kept as
 * one text: a line starting "Technique:", "Tempo:" or "Attention:" opens that
 * part and the lines under it belong to it. Text with no such line is all
 * technique, which is how every exercise was written before the three parts.
 */
export function howToFields(text: string | null | undefined): Record<HowToPart, string> {
  const lines: Record<HowToPart, string[]> = { technique: [], tempo: [], attention: [] };
  let part: HowToPart = 'technique';
  for (const raw of (text ?? '').split(/\r?\n/)) {
    const label = raw.match(HOW_TO_LABEL);
    if (label) part = label[1].toLowerCase() as HowToPart;
    const rest = (label ? raw.slice(label[0].length) : raw).trim();
    if (rest) lines[part].push(rest);
  }
  return { technique: lines.technique.join('\n'), tempo: lines.tempo.join(' '), attention: lines.attention.join('\n') };
}

/** The three parts as the workout screen shows them: technique as steps */
export function howToParts(text: string | null | undefined): HowTo {
  const fields = howToFields(text);
  return { technique: howToSteps(fields.technique), tempo: fields.tempo || null, attention: fields.attention || null };
}

/**
 * The three parts written back as the one how-to text, blank parts left out.
 * Technique alone is kept as plain text, the way it was always written.
 */
export function howToText(parts: Record<HowToPart, string>): string {
  const tidy = (text: string) =>
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join('\n');
  const technique = tidy(parts.technique);
  const tempo = tidy(parts.tempo).replace(/\n/g, ' ');
  const attention = tidy(parts.attention);
  if (!tempo && !attention) return technique;
  return [
    technique && `Technique: ${technique}`,
    tempo && `Tempo: ${tempo}`,
    attention && `Attention: ${attention}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * What the client reads. A workout line can have its own How to do it
 * (`how_to`): the parts the coach changed for that one workout, in the same
 * labelled text as the library's. The line's own part wins where it has one,
 * the exercise's usual part shows otherwise. Coach notes are gone: nothing
 * reads a line's old `notes`.
 */
export function howToForLine(usual: string | null | undefined, own: string | null | undefined): Record<HowToPart, string> {
  const library = howToFields(usual);
  const mine = howToFields(own);
  return {
    technique: mine.technique || library.technique,
    tempo: mine.tempo || library.tempo,
    attention: mine.attention || library.attention,
  };
}

/**
 * The line's own text to save: only the parts that differ from the usual
 * ones, each under its label. A part left alone (null), emptied, or typed
 * back to the usual words follows the exercise, so it isn't kept.
 */
export function ownHowToText(edited: Record<HowToPart, string | null>, usual: Record<HowToPart, string>): string {
  const tidy = (text: string) =>
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join('\n');
  const kept = (part: HowToPart) => {
    const mine = tidy(edited[part] ?? '');
    return mine && mine !== tidy(usual[part]) ? mine : '';
  };
  const technique = kept('technique');
  const tempo = kept('tempo').replace(/\n/g, ' ');
  const attention = kept('attention');
  return [
    technique && `Technique: ${technique}`,
    tempo && `Tempo: ${tempo}`,
    attention && `Attention: ${attention}`,
  ]
    .filter(Boolean)
    .join('\n');
}

// ============================================
// WHAT THE CLIENT MAY CHANGE
// ============================================

/** A workout the client put on their calendar themself */
export const addedByClient = (session: Pick<TrainingSession, 'origin'>): boolean => session.origin === 'client';

/**
 * Whether the client may swap or delete this exercise: any exercise of the
 * day's workout with none of its sets ticked (training_swap_exercise,
 * training_remove_exercise).
 */
export function canChangeBlock(session: Pick<TrainingSession, 'status' | 'sets'>, block: Pick<WorkoutBlock, 'key'>): boolean {
  if (session.status === 'removed') return false;
  return !session.sets.some((s) => s.block_key === block.key);
}

/** "Goblet Squat replaces Deadlift. Leg Curl is removed.": what Finish asks to
 *  keep in the workout. Empty when nothing was swapped or deleted. */
export function changeWords(session: Pick<TrainingSession, 'changes' | 'blocks'>): string {
  const names = new Map(session.blocks.map((b) => [b.key, b.name]));
  return (session.changes ?? [])
    .map((c) => {
      const now = c.to == null ? null : names.get(c.to);
      return now ? `${now} replaces ${c.name}.` : `${c.name} is removed.`;
    })
    .join(' ');
}

/** Planned and nothing ticked: it can still move to another day or come off the calendar */
export const canMoveOrRemove = (session: Pick<TrainingSession, 'status' | 'sets'>): boolean =>
  session.status === 'planned' && session.sets.length === 0;

/** Whether the client may add a workout on this day: 6 days ago to 62 days ahead */
export const canAddWorkoutOn = (date: string, today: string): boolean =>
  date >= addDays(today, -ADD_WINDOW.back) && date <= addDays(today, ADD_WINDOW.ahead);

// ============================================
// ROWS AND HEADERS
// ============================================

export interface LinePart {
  text: string;
  /** Drawn in the "needs a look" ochre */
  tone?: 'warn';
}

/**
 * A workout row's sub line, as parts joined by " · ":
 * "Added by you · done · 9 sets", "In progress · 5 of 17 sets",
 * "Missed · 5 exercises · 17 sets", "5 exercises · 17 sets", "No exercises yet".
 * The first part starts with a capital.
 */
export function sessionLineParts(
  session: Pick<TrainingSession, 'origin' | 'status' | 'session_date' | 'blocks' | 'sets'>,
  today: string
): LinePart[] {
  const parts: LinePart[] = [];
  if (session.origin === 'client') parts.push({ text: 'Added by you' });
  const started = session.sets.length > 0;
  if (session.status === 'removed') parts.push({ text: 'removed' });
  else if (session.status === 'done') parts.push({ text: 'done' });
  else if (started) parts.push({ text: 'in progress' });
  else if (session.session_date < today) parts.push({ text: 'missed', tone: 'warn' });

  if (session.status === 'done') {
    parts.push({ text: plural(session.sets.length, 'set') });
  } else if (session.blocks.length === 0) {
    parts.push({ text: 'no exercises yet' });
  } else if (started && session.status !== 'removed') {
    const { done, total } = setProgress(session.blocks, session.sets);
    parts.push({ text: `${done} of ${plural(total, 'set')}` });
  } else {
    const total = session.blocks.reduce((sum, b) => sum + b.sets.length, 0);
    parts.push({ text: `${plural(session.blocks.length, 'exercise')} · ${plural(total, 'set')}` });
  }

  return parts.map((part, i) => (i === 0 ? { ...part, text: part.text.charAt(0).toUpperCase() + part.text.slice(1) } : part));
}

/** "Week 9 of 12" for a workout in a program, from its week number (or its day) */
export function sessionWeekLabel(
  session: Pick<TrainingSession, 'client_program_id' | 'week_number' | 'session_date'>,
  programs: Pick<ClientProgram, 'id' | 'start_date' | 'content'>[]
): string | null {
  const program = programs.find((p) => p.id === session.client_program_id);
  if (!program) return null;
  const weeks = program.content.phases.reduce((sum, phase) => sum + (Number(phase.weeks) || 0), 0);
  const week =
    session.week_number ?? Math.floor((toUTC(session.session_date) - toUTC(program.start_date)) / DAY_MS / 7) + 1;
  if (!weeks || week < 1) return null;
  return `Week ${week} of ${weeks}`;
}

// ============================================
// THE EXERCISE PICKER
// ============================================

/** The body-part chips, in the order clients look for them */
export const PICKER_PARTS = ['Legs', 'Glutes', 'Back', 'Chest', 'Shoulders', 'Arms', 'Core', 'Full body'] as const;

/**
 * "last time 100 × 5" per exercise id: the top set of the latest workout
 * that logged it (training_progress lists each exercise's workouts oldest first).
 */
export function lastTimeLabels(
  exercises: Pick<ProgressExercise, 'exercise_id' | 'kind' | 'sessions'>[],
  unit: WeightUnit = 'kg'
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const exercise of exercises) {
    for (let i = exercise.sessions.length - 1; i >= 0; i--) {
      const top = topSet(exercise.kind, exercise.sessions[i].sets);
      const text = top ? shortSetText(exercise.kind, top, unit) : '';
      if (text) {
        out[exercise.exercise_id] = `last time ${text}`;
        break;
      }
    }
  }
  return out;
}

/** "Leg curl", "Leg curl and Hip thrust", "Leg curl, Hip thrust and Plank" */
export function namesList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
