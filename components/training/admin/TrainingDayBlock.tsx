/**
 * TrainingDayBlock - a day's training in an open client row on the Admin
 * page, under the food:
 *   - each workout with its state (Done, In progress, Missed, Planned;
 *     struck through when removed), "Added by Priya" for one the client
 *     added, and for logged workouts every exercise with its sets (one ↑ per
 *     exercise) and the ones not logged yet in one line. Once the client's
 *     progress is in, each exercise shows its last three workouts, this one
 *     on top.
 *   - "Rest day" on a program day without a workout
 *   - cardio
 *   - the habits due, "2 of 3", each with its tick box (a missed one
 *     outlined in ochre)
 * Exercise names open that exercise's progress (onOpenExercise).
 */

import React from 'react';
import SessionSetsList from '@/components/training/SessionSetsList';
import type { TrainingProgress, TrainingSession } from '@/types/training';
import type { DueHabit } from '@/utils/training-habits';
import { plural, sessionState, totalSets } from '@/utils/training';

interface TrainingDayBlockProps {
  /** The day this column shows */
  date: string;
  today: string;
  sessions: TrainingSession[];
  cardioLogged: number | null;
  cardioTarget: number | null;
  /** The habits due that day, each with its tick */
  habits: DueHabit[];
  /** A program covers the day, so a day without a workout is a rest day */
  inProgram: boolean;
  /** The client's first name ("Added by Priya"); "the client" when unknown */
  clientName: string | null;
  onOpenExercise?: (exerciseId: string, name: string) => void;
  /** The client's progress: the workouts before each one shown */
  progress?: TrainingProgress | null;
}

/** Whether there's anything to show for the day */
export const hasTrainingDay = (p: Pick<TrainingDayBlockProps, 'sessions' | 'cardioLogged' | 'cardioTarget' | 'habits' | 'inProgram'>) =>
  p.sessions.length > 0 || p.cardioLogged != null || p.cardioTarget != null || p.habits.length > 0 || p.inProgram;

function Workout({
  session,
  today,
  who,
  clientName,
  onOpenExercise,
  progress,
}: {
  session: TrainingSession;
  today: string;
  who: string;
  clientName: string | null;
  onOpenExercise?: (exerciseId: string, name: string) => void;
  progress?: TrainingProgress | null;
}) {
  const state = sessionState(session, today);
  const removed = state === 'removed';
  const label = removed
    ? session.removed_by_client
      ? `Removed by ${who}`
      : 'Removed'
    : state === 'done'
      ? 'Done'
      : state === 'in_progress'
        ? 'In progress'
        : state === 'missed'
          ? 'Missed'
          : 'Planned';
  const tone = state === 'missed' ? 'text-warn-text' : state === 'done' || state === 'in_progress' ? 'text-ink' : 'text-ink-muted';

  const added = session.origin === 'client';
  const logged = session.sets.length;
  const target = totalSets(session.blocks);
  const note: string[] = [];
  if (added) note.push(`Added by ${who}`);
  if (state === 'done') {
    note.push(added || logged > target ? plural(logged, 'set') : `${logged} of ${plural(target, 'set')}`);
  } else if (state === 'in_progress') {
    note.push(added || logged > target ? `${plural(logged, 'set')} so far` : `${logged} of ${plural(target, 'set')} so far`);
  } else if (!removed) {
    note.push(session.blocks.length === 0 ? 'No exercises yet' : `${plural(session.blocks.length, 'exercise')} · ${plural(target, 'set')}`);
  }

  return (
    <div className="mb-2 animate-fade-in">
      <div className="flex items-baseline justify-between gap-1.5">
        <span className={`text-xs font-semibold leading-[1.3] break-words min-w-0 ${removed ? 'text-ink-muted line-through' : 'text-ink'}`}>
          {session.name}
        </span>
        <span className={`text-[11px] whitespace-nowrap ${tone}`}>{label}</span>
      </div>
      {note.length > 0 && <div className="text-[11px] text-ink-muted">{note.join(' · ')}</div>}
      {!removed && logged > 0 && (
        <div className="mt-[5px]">
          <SessionSetsList session={session} compact onOpenExercise={onOpenExercise} clientName={clientName} progress={progress} />
        </div>
      )}
    </div>
  );
}

function TickBox({ done, missed }: { done: boolean; missed: boolean }) {
  return (
    <span
      role="img"
      aria-label={done ? 'Done' : missed ? 'Not done' : 'Not yet'}
      className={`mt-[2px] w-[13px] h-[13px] rounded-[4px] shrink-0 flex items-center justify-center ${
        done ? 'bg-ink' : missed ? 'border-[1.5px] border-warn' : 'border-[1.5px] border-line-strong'
      }`}
    >
      {done && (
        <svg width="9" height="9" viewBox="0 0 24 24" className="text-ink-on" fill="none" stroke="currentColor" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      )}
    </span>
  );
}

export default function TrainingDayBlock({
  date,
  today,
  sessions,
  cardioLogged,
  cardioTarget,
  habits,
  inProgram,
  clientName,
  onOpenExercise,
  progress,
}: TrainingDayBlockProps) {
  if (!hasTrainingDay({ sessions, cardioLogged, cardioTarget, habits, inProgram })) return null;
  const who = clientName || 'the client';
  const past = date < today;
  const done = habits.filter((h) => h.done).length;

  return (
    <div>
      {sessions.length === 0 && inProgram && <div className="text-xs font-semibold text-ink mb-2">Rest day</div>}
      {sessions.map((session) => (
        <Workout key={session.id} session={session} today={today} who={who} clientName={clientName} onOpenExercise={onOpenExercise} progress={progress} />
      ))}

      {(cardioLogged != null || cardioTarget != null) && (
        <div className={`text-[11px] tabular-nums ${cardioLogged != null ? 'text-ink' : 'text-ink-muted'}`}>
          {cardioLogged != null ? `Cardio ${cardioLogged} min ✓` : `Cardio ${cardioTarget} min ${past ? 'not ticked' : 'planned'}`}
        </div>
      )}

      {habits.length > 0 && (
        <div className="mt-2">
          <div className="text-[11px] text-ink-muted">{date > today ? 'Habits' : `Habits · ${done} of ${habits.length}`}</div>
          {habits.map((habit) => (
            <div
              key={`${habit.client_program_id}:${habit.key}`}
              className={`flex items-start gap-1.5 mt-1 text-xs leading-[1.35] ${habit.done ? 'text-ink' : 'text-ink-muted'}`}
            >
              <TickBox done={habit.done} missed={!habit.done && past} />
              <span className="min-w-0 break-words">{habit.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
