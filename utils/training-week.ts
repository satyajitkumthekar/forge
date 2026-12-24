/**
 * Which line of the Week view a workout sits on, and what that line says.
 * Pure rules for components/training/TrainWeek.tsx.
 */

import type { TrainingSession } from '../types/training';

type Session = Pick<TrainingSession, 'status' | 'sets' | 'planned_date' | 'session_date'>;

/**
 * A workout done (or begun) on another day of the week stays on the line of
 * the day it was planned for. One only moved goes where it was moved.
 */
export function weekLine(session: Session, days: readonly string[]): string {
  const worked = session.status === 'done' || session.sets.length > 0;
  return worked && days.includes(session.planned_date) ? session.planned_date : session.session_date;
}

/** `on` is the day it was done, when that isn't the line's own day */
export type LineTag = { kind: 'done'; on: string | null } | { kind: 'progress' | 'missed' | 'today' } | null;

export function lineTag(sessions: readonly Session[], day: string, today: string): LineTag {
  const live = sessions.filter((s) => s.status !== 'removed');
  if (live.length === 0) return null;
  if (live.some((s) => s.status !== 'done' && s.sets.length > 0)) return { kind: 'progress' };
  if (live.every((s) => s.status === 'done')) {
    return { kind: 'done', on: live.find((s) => s.session_date !== day)?.session_date ?? null };
  }
  if (day < today) return { kind: 'missed' };
  return day === today ? { kind: 'today' } : null;
}

/**
 * A line can hold two workouts, one done and one still to do. Then each says
 * for itself (in the order given, removed ones left out); null when one word,
 * or none, does for the whole line.
 */
export function splitTags(sessions: readonly Session[], day: string, today: string): LineTag[] | null {
  const live = sessions.filter((s) => s.status !== 'removed');
  if (live.length < 2) return null;
  const each = live.map((s) => {
    const tag = lineTag([s], day, today);
    return tag?.kind === 'done' || tag?.kind === 'progress' ? tag : null;
  });
  return new Set(each.map((tag) => JSON.stringify(tag))).size > 1 ? each : null;
}

/** Done or begun on this date, whichever day's line it sits on */
export function trainedOn(sessions: readonly Session[], date: string): boolean {
  return sessions.some((s) => s.session_date === date && s.status !== 'removed' && (s.status === 'done' || s.sets.length > 0));
}

/**
 * Whether starting this workout from the open day does it today: one of this
 * week's, nothing logged yet, sitting on another day. It moves to today only
 * when its first set is ticked, so opening it to look changes nothing.
 */
export function startsToday(session: Session, today: string): boolean {
  return session.status === 'planned' && session.sets.length === 0 && session.session_date !== today;
}
