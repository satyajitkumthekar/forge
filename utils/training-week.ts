/**
 * What a line of the Week view says. A workout sits on the day it has: once
 * it is begun, that is the day it was done, not the one it was planned for.
 * Pure rules for components/training/TrainWeek.tsx.
 */

import type { TrainingSession } from '../types/training';

type Session = Pick<TrainingSession, 'status' | 'sets' | 'session_date'>;

export type LineTag = { kind: 'done' | 'progress' | 'missed' | 'today' } | null;

export function lineTag(sessions: readonly Session[], day: string, today: string): LineTag {
  const live = sessions.filter((s) => s.status !== 'removed');
  if (live.length === 0) return null;
  if (live.some((s) => s.status !== 'done' && s.sets.length > 0)) return { kind: 'progress' };
  if (live.every((s) => s.status === 'done')) return { kind: 'done' };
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
  return new Set(each.map((tag) => tag?.kind)).size > 1 ? each : null;
}

/**
 * Whether starting this workout from the open day does it today: one of this
 * week's, nothing logged yet, sitting on another day. It moves to today only
 * when its first set is ticked, so opening it to look changes nothing.
 */
export function startsToday(session: Session, today: string): boolean {
  return session.status === 'planned' && session.sets.length === 0 && session.session_date !== today;
}
