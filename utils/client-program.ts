/**
 * Coach-side helpers for a client's own program: where each phase stands,
 * copying a program or a workout with fresh ids, the plain-words sentences
 * shown before anything is saved, and the month calendar's days. Pure
 * functions with type imports only, so `node --test
 * tests/client-program.test.mjs` can load this file directly.
 *
 * The rules mirror supabase/migrations/20261211_client_programs.sql
 * (training__rebuild_schedule for phases, training_progress for "done").
 * Dates are YYYY-MM-DD strings; the date math runs on UTC midnights, as in
 * utils/training.ts (repeated here so this file has no runtime imports).
 */

import type {
  ClientProgram,
  ClientProgramChangePreview,
  ClientWorkout,
  HabitItem,
  ProgramContent,
  ProgramPhase,
  ReplacedProgram,
  SessionSummary,
  WorkoutBlock,
  WorkoutDraft,
} from '@/types/training';

// ============================================
// DATES AND WORDS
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
const daysBetween = (a: string, b: string): number => Math.round((toUTC(b) - toUTC(a)) / DAY_MS);

const isoWeekday = (ymd: string): number => {
  const day = new Date(toUTC(ymd)).getUTCDay();
  return day === 0 ? 7 : day;
};

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Sat 12 Dec" */
const dayShort = (ymd: string): string => {
  const [, m, d] = ymd.split('-').map(Number);
  return `${WEEKDAY_SHORT[isoWeekday(ymd) - 1]} ${d} ${MONTH_SHORT[m - 1]}`;
};

/** "12 Dec" */
const dayMonth = (ymd: string): string => {
  const [, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}`;
};

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "a", "a and b", "a, b and c" */
export function listJoin(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "Priya's" */
export const possessive = (name: string): string => `${name}'s`;

/** "every day", "on weekdays", "on weekends", "on Mon, Wed and Fri" */
export function daysPhrase(days: number[]): string {
  const sorted = [...new Set(days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  if (sorted.length === 7) return 'every day';
  if (sorted.join(',') === '1,2,3,4,5') return 'on weekdays';
  if (sorted.join(',') === '6,7') return 'on weekends';
  return `on ${listJoin(sorted.map((d) => WEEKDAY_SHORT[d - 1]))}`;
}

/** "Friday 11 Dec" */
export function dayTitle(ymd: string): string {
  const [, m, d] = ymd.split('-').map(Number);
  return `${WEEKDAY_LONG[isoWeekday(ymd) - 1]} ${d} ${MONTH_SHORT[m - 1]}`;
}

/** "Mon 12 Oct to Sun 3 Jan" */
export const dateSpan = (from: string, to: string): string => `${dayShort(from)} to ${dayShort(to)}`;

/** "3 Aug to 11 Oct" */
export const shortSpan = (from: string, to: string): string => `${dayMonth(from)} to ${dayMonth(to)}`;

// ============================================
// PHASES
// ============================================

export type PhaseState = 'finished' | 'now' | 'upcoming' | 'skipped';

export interface PhaseInfo {
  index: number;
  name: string | null;
  weeks: number;
  /** The program weeks it covers, 1-based */
  firstWeek: number;
  lastWeek: number;
  /** Its first and last day by the schedule */
  start: string;
  end: string;
  /**
   * finished   its last day is before today: it stays as it was
   * now        today falls in it: it can't be removed or cut shorter than weekNow
   * upcoming   it hasn't begun (every phase of a program that hasn't started)
   * skipped    it begins after the program's end (ended early): it won't run
   */
  state: PhaseState;
  /** The current phase only: the week of the phase today is in (1-based) */
  weekNow: number | null;
}

/**
 * Where each phase stands today. Matches the server's checks: once a program
 * has started, finished phases can't change and the current one must keep
 * at least weekNow weeks.
 */
export function phasePlan(program: Pick<ClientProgram, 'content' | 'start_date' | 'end_date'>, today: string): PhaseInfo[] {
  const started = program.start_date <= today;
  let weeksBefore = 0;
  return program.content.phases.map((phase, index) => {
    const weeks = Number(phase.weeks) || 0;
    const start = addDays(program.start_date, weeksBefore * 7);
    const end = addDays(start, weeks * 7 - 1);
    let state: PhaseState = 'upcoming';
    let weekNow: number | null = null;
    if (start > program.end_date) state = 'skipped';
    else if (started && end < today) state = 'finished';
    else if (started && start <= today) {
      state = 'now';
      weekNow = Math.floor(daysBetween(start, today) / 7) + 1;
    }
    const info: PhaseInfo = {
      index,
      name: phase.name?.trim() || null,
      weeks,
      firstWeek: weeksBefore + 1,
      lastWeek: weeksBefore + weeks,
      start,
      end,
      state,
      weekNow,
    };
    weeksBefore += weeks;
    return info;
  });
}

/** "Phase 2 · Strength · weeks 7 to 12 · now" */
export function phaseTitle(info: PhaseInfo): string {
  const bits = [`Phase ${info.index + 1}`];
  if (info.name) bits.push(info.name);
  bits.push(info.firstWeek === info.lastWeek ? `week ${info.firstWeek}` : `weeks ${info.firstWeek} to ${info.lastWeek}`);
  if (info.state === 'finished') bits.push('finished');
  else if (info.state === 'now') bits.push('now');
  else if (info.state === 'skipped') bits.push("won't run");
  return bits.join(' · ');
}

/** "Mon Lower B · Tue Upper A · Thu Lower A", or "Rest all week" */
export function phaseDaysLine(phase: Pick<ProgramPhase, 'days'>, nameOf: (id: string) => string): string {
  const bits = phase.days.map((id, d) => (id ? `${WEEKDAY_SHORT[d]} ${nameOf(id)}` : null)).filter((b): b is string => !!b);
  return bits.length ? bits.join(' · ') : 'Rest all week';
}

/** The day a program would end with its full schedule */
export const naturalEnd = (content: ProgramContent, start: string): string =>
  addDays(start, content.phases.reduce((sum, p) => sum + (Number(p.weeks) || 0), 0) * 7 - 1);

/** Workouts a program's schedule puts on the calendar from the start (every chosen weekday comes up once a week) */
export const scheduledCount = (content: ProgramContent): number =>
  content.phases.reduce((sum, p) => sum + (Number(p.weeks) || 0) * p.days.filter(Boolean).length, 0);

/** How many different workouts the schedule uses */
export const distinctWorkouts = (content: ProgramContent): number =>
  new Set(content.phases.flatMap((p) => p.days.filter((d): d is string => !!d).map((d) => d.toLowerCase()))).size;

/** "phase 2 only", "phases 1 and 3 only", "not on the schedule", or null when every phase uses it */
export function workoutPhasesNote(content: ProgramContent, workoutId: string): string | null {
  const id = workoutId.toLowerCase();
  const used = content.phases
    .map((p, i) => (p.days.some((d) => !!d && d.toLowerCase() === id) ? i : -1))
    .filter((i) => i >= 0);
  if (used.length === 0) return 'not on the schedule';
  if (used.length === content.phases.length) return null;
  return `phase${used.length > 1 ? 's' : ''} ${listJoin(used.map((i) => String(i + 1)))} only`;
}

// ============================================
// COPIES (every new thing gets a fresh uuid from newId)
// ============================================

const coachBlocks = (blocks: WorkoutBlock[]): WorkoutBlock[] =>
  blocks.map((b) => {
    const { added_by_client: _client, ...rest } = b;
    return rest;
  });

/** A program workout as the editor sends it back (same id) */
export const draftOf = (w: Pick<ClientWorkout, 'id' | 'name' | 'instructions' | 'blocks' | 'source_workout_id'>): WorkoutDraft => ({
  id: w.id,
  name: w.name,
  instructions: w.instructions,
  blocks: coachBlocks(w.blocks),
  source_workout_id: w.source_workout_id,
});

/** A copy of any workout (library, another client's) as a new program workout */
export const copyAsDraft = (
  w: { name: string; instructions: string | null; blocks: WorkoutBlock[] },
  sourceWorkoutId: string | null,
  newId: () => string
): WorkoutDraft => ({
  id: newId(),
  name: w.name,
  instructions: w.instructions,
  blocks: coachBlocks(w.blocks),
  source_workout_id: sourceWorkoutId,
});

/**
 * A program and its workouts copied for a new client program ("Use again",
 * another client's program): every workout gets a new id, the days point
 * at the new ids, and only running habits come along, each under a new key
 * (an ended habit would start again). Days whose workout isn't in the list
 * become rest days.
 */
export function copyProgram(
  content: ProgramContent,
  workouts: ClientWorkout[],
  newId: () => string
): { content: ProgramContent; workouts: WorkoutDraft[] } {
  const ids = new Map<string, string>();
  const drafts = workouts.map((w) => {
    const draft = copyAsDraft(w, w.source_workout_id, newId);
    ids.set(w.id.toLowerCase(), draft.id);
    return draft;
  });
  return {
    content: {
      phases: content.phases.map((p) => ({
        name: p.name?.trim() || null,
        weeks: p.weeks,
        days: p.days.map((d) => (d ? ids.get(d.toLowerCase()) ?? null : null)),
      })),
      cardio: content.cardio ? { minutes: content.cardio.minutes, days: [...content.cardio.days].sort((a, b) => a - b) } : null,
      habits: (content.habits ?? [])
        .filter((h) => !h.until)
        .map((h) => ({ key: newId(), name: h.name, days: [...h.days].sort((a, b) => a - b) })),
    },
    workouts: drafts,
  };
}

// ============================================
// SENTENCES BEFORE SAVING
// ============================================

/**
 * What saving changes to a client's program will do, from the server's dry
 * run: "Saving updates 24 upcoming workouts from today. Past and started
 * workouts stay as they are."
 */
export function changeSentence(
  preview: ClientProgramChangePreview,
  opts: { firstName: string; endDate: string }
): string {
  const parts: string[] = [];
  if (preview.refreshed > 0) parts.push(`updates ${plural(preview.refreshed, 'upcoming workout')}`);
  if (preview.added > 0) parts.push(parts.length ? `adds ${preview.added}` : `adds ${plural(preview.added, 'workout')}`);
  if (preview.removed > 0) parts.push(parts.length ? `takes ${preview.removed} off` : `takes ${plural(preview.removed, 'workout')} off`);

  const out: string[] = [];
  if (parts.length) out.push(`Saving ${listJoin(parts)} from today. Past and started workouts stay as they are.`);
  else out.push(`Nothing on ${possessive(opts.firstName)} calendar changes.`);
  if (preview.unlinked > 0) {
    const one = preview.unlinked === 1;
    out.push(
      `${plural(preview.unlinked, 'workout')} ${opts.firstName} added ${one ? 'leaves' : 'leave'} the program and ${one ? 'stays on its day' : 'stay on their days'}.`
    );
  }
  if (preview.end_date !== opts.endDate) out.push(`The program now ends ${dayShort(preview.end_date)}.`);
  return out.join(' ');
}

/** Habit changes in an edit, in words ("Creatine starts today. Stretch 10 min stops today; its ticks stay.") */
export function habitChangeSentence(
  before: { key: string; name: string }[],
  after: { key: string; name: string }[],
  start: string,
  today: string
): string | null {
  const beforeKeys = new Set(before.map((h) => h.key.toLowerCase()));
  const afterKeys = new Set(after.map((h) => h.key.toLowerCase()));
  const added = after.filter((h) => !beforeKeys.has(h.key.toLowerCase())).map((h) => h.name.trim());
  const removed = before.filter((h) => !afterKeys.has(h.key.toLowerCase())).map((h) => h.name);
  const out: string[] = [];
  if (added.length) {
    out.push(`${listJoin(added)} ${added.length === 1 ? 'starts' : 'start'} ${start > today ? `on ${dayShort(start)}` : 'today'}.`);
  }
  if (removed.length) {
    out.push(
      start > today
        ? `${listJoin(removed)} ${removed.length === 1 ? 'is' : 'are'} taken out.`
        : `${listJoin(removed)} ${removed.length === 1 ? 'stops' : 'stop'} today; earlier ticks stay.`
    );
  }
  return out.length ? out.join(' ') : null;
}

/**
 * What creating a program will do: "Runs Mon 4 Jan to Sun 28 Mar, 60
 * workouts. It starts after the current program ends, so nothing is
 * replaced."
 */
export function newProgramSentence(
  preview: { sessions: number; end_date: string; replaces: ReplacedProgram[]; removes: number; unlinks?: number },
  opts: { start: string; firstName: string; follows?: string | null }
): string {
  const out = [
    `Runs ${dateSpan(opts.start, preview.end_date)}, ${preview.sessions > 0 ? plural(preview.sessions, 'workout') : 'with no workouts on the calendar'}.`,
  ];
  if (preview.replaces.length > 0) {
    const names = listJoin(preview.replaces.map((r) => r.name));
    const removes =
      preview.removes > 0
        ? `${plural(preview.removes, 'upcoming workout')} ${preview.removes === 1 ? 'comes' : 'come'} off ${possessive(opts.firstName)} calendar`
        : 'nothing upcoming comes off the calendar';
    out.push(`It replaces ${names} from ${dayShort(opts.start)}: ${removes}. Done and started workouts stay.`);
    const unlinks = preview.unlinks ?? 0;
    if (unlinks > 0) {
      out.push(`${plural(unlinks, 'workout')} ${opts.firstName} added ${unlinks === 1 ? 'stays on its day' : 'stay on their days'}.`);
    }
  } else if (opts.follows) {
    out.push(`It starts after ${opts.follows} ends, so nothing is replaced.`);
  }
  return out.join(' ');
}

// ============================================
// DONE AND TO COME (light session rows)
// ============================================

/** Done: finished, or a past day with at least one set ticked (as Progress counts it) */
export const isDoneSummary = (s: Pick<SessionSummary, 'status' | 'set_count' | 'session_date'>, today: string): boolean =>
  s.status === 'done' || (s.status !== 'removed' && s.set_count > 0 && s.session_date < today);

/**
 * "31 of 36 done so far": the program's own workouts (its schedule and the
 * coach's additions) due by today. Today counts once done; one the client
 * removed counts as missed; one a coach removed doesn't count; what the
 * client added doesn't count.
 */
export function programDoneSoFar(sessions: SessionSummary[], programId: string, today: string): { done: number; due: number } {
  let done = 0;
  let due = 0;
  for (const s of sessions) {
    if (s.client_program_id !== programId || s.origin === 'client') continue;
    if (s.status === 'removed' && !s.removed_by_client) continue;
    const finished = isDoneSummary(s, today);
    if (s.session_date > today || (s.session_date === today && !finished)) continue;
    due += 1;
    if (finished) done += 1;
  }
  return { done, due };
}

/** Per program workout: its upcoming, not-started days in the program (schedule and coach) */
export function toComeByWorkout(sessions: SessionSummary[], programId: string, today: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of sessions) {
    if (s.client_program_id !== programId || s.origin === 'client' || !s.client_workout_id) continue;
    if (s.status !== 'planned' || s.set_count > 0 || s.session_date < today) continue;
    const id = s.client_workout_id.toLowerCase();
    out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

// ============================================
// THE MONTH CALENDAR
// ============================================

/** "2026-12-01" for any day in December 2026 */
export const monthOf = (ymd: string): string => `${ymd.slice(0, 7)}-01`;

/** The first of the month n months away */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = y * 12 + (m - 1) + n;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`;
}

/** "December 2026" */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTH_LONG[m - 1]} ${y}`;
}

/** Six Monday-first weeks: 42 days covering the month */
export function monthGrid(month: string): string[] {
  const first = monthOf(month);
  const start = addDays(first, 1 - isoWeekday(first));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export type DayWorkoutState = 'done' | 'started' | 'planned' | 'missed' | 'removed';

/** How a workout shows on the month: a black dot when done, outlined when planned, ochre when missed */
export function dayWorkoutState(s: Pick<SessionSummary, 'status' | 'set_count' | 'session_date'>, today: string): DayWorkoutState {
  if (s.status === 'removed') return 'removed';
  if (isDoneSummary(s, today)) return 'done';
  if (s.set_count > 0) return 'started';
  if (s.session_date < today) return 'missed';
  return 'planned';
}

/** The habits of the client's live programs, as the habit helpers take them */
export function habitItemsOf(programs: ClientProgram[]): HabitItem[] {
  return programs
    .filter((p) => p.end_date >= p.start_date)
    .flatMap((p) =>
      (p.content.habits ?? []).map((h) => ({
        client_program_id: p.id,
        key: h.key,
        name: h.name,
        days: h.days,
        from: h.from ?? p.start_date,
        until: h.until ?? null,
      }))
    );
}
