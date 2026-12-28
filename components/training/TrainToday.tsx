/**
 * TrainToday - the Day view: one day under its date (today unless stepped to
 * another), with no cards. On top the food, calories and protein as two bars
 * (not on a day still to come). Under it one checklist with everything the day
 * holds: its workouts first, then cardio, then the habits, and "Add" (a workout
 * or a habit) at the end. A tap on a workout opens it, ready to log if it is
 * today's, and its box ticks by itself once the workout is finished. Move and
 * Remove are in its ⋯ menu. Habits are ticked here, today and the 6 days
 * before. The coach's note for the program sits under the list. A day with no
 * workout says "Rest day" and what's next.
 */

import OverflowMenu from '@/components/ui/OverflowMenu';
import React, { useState } from 'react';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import TodayFood from '@/components/training/TodayFood';
import type { TrainingRange, TrainingSession } from '@/types/training';
import { cardioTargetOn, dayShort, nextProgram, programOn, relativeDay } from '@/utils/training';
import { canTickOn, habitsDueOn, type DueHabit } from '@/utils/training-habits';
import { addedByClient, canAddWorkoutOn, canMoveOrRemove } from '@/utils/training-workout';

interface TrainTodayProps {
  range: TrainingRange;
  /** The day on screen */
  day: string;
  today: string;
  onOpen: (session: TrainingSession) => void;
  /** Today's workout, opened ready to log */
  onStart: (session: TrainingSession) => void;
  onMove: (session: TrainingSession) => void;
  /** Resolves true once it's off the day */
  onRemove: (session: TrainingSession) => Promise<boolean>;
  onAddWorkout: (date: string) => void;
  onCardio: (date: string, target: number | null, logged: number | null) => void;
  /** Ticks or unticks straight away; resolves with the problem in words if it didn't save */
  onTickHabit: (habit: DueHabit, date: string, done: boolean) => Promise<string | null>;
  /** Takes off a habit the client added themself */
  onRemoveHabit: (habit: DueHabit) => void;
}

export default function TrainToday({ range, day, today, onOpen, onStart, onMove, onRemove, onAddWorkout, onCardio, onTickHabit, onRemoveHabit }: TrainTodayProps) {
  const [confirmRemove, setConfirmRemove] = useState<TrainingSession | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const remove = async (session: TrainingSession) => {
    setConfirmRemove(null);
    setBusy(session.id);
    await onRemove(session);
    setBusy(null);
  };

  /** Move and Remove, for a workout nothing is logged on yet */
  const menuFor = (session: TrainingSession) =>
    canMoveOrRemove(session) ? (
      <OverflowMenu
        accessibilityLabel={`More for ${session.name}`}
        disabled={busy === session.id}
        items={[
          { label: 'Move', onPress: () => onMove(session) },
          { label: 'Remove', destructive: true, onPress: () => setConfirmRemove(session) },
        ]}
      />
    ) : null;

  const live = range.sessions.filter((s) => s.status !== 'removed');
  const sessions = live.filter((s) => s.session_date === day);
  const next = day >= today ? live.find((s) => s.session_date > day && s.status === 'planned') : undefined;
  const program = programOn(range.programs, day);
  const upcoming = program ? null : nextProgram(range.programs, day);
  const cardioTarget = cardioTargetOn(range.programs, day);
  const cardioLogged = range.cardio.find((c) => c.log_date === day)?.minutes ?? null;
  const habits = habitsDueOn(range.habits?.items ?? [], range.programs, range.habits?.ticks ?? [], day);

  /** A day with no workout, in one quiet line */
  const restLine = () => {
    // A day gone by is just a rest day: what came next is history
    if (day < today) return 'Rest day';
    if (next) {
      const when = relativeDay(next.session_date, today);
      return `Rest day. Next: ${next.name} ${when === 'Tomorrow' ? 'tomorrow' : `on ${when}`}.`;
    }
    if (upcoming) return `Rest day. ${upcoming.name} starts ${dayShort(upcoming.start_date)}.`;
    if (program) return 'Rest day. Nothing else planned in the next couple of weeks.';
    // A later day past the program's end is not "no program right now"
    return programOn(range.programs, today) ? 'Rest day' : 'No program right now. Your coach will set up the next one.';
  };

  return (
    <div>
      {day <= today && <TodayFood key={day} date={day} today={today} />}

      <SectionTitle>Checklist</SectionTitle>
      {sessions.length === 0 && <p className="py-2.5 text-[15px] text-ink-muted break-words">{restLine()}</p>}
      {sessions.map((session) => {
        const done = session.status === 'done';
        return (
          <CheckRow
            key={session.id}
            name={session.name}
            done={done}
            faint={day > today}
            note={done ? undefined : session.sets.length > 0 ? 'In progress' : session.blocks.length === 0 ? 'No exercises yet' : undefined}
            onClick={() => (day === today && !done ? onStart(session) : onOpen(session))}
            menu={menuFor(session)}
          />
        );
      })}
      {(cardioTarget != null || cardioLogged != null) && (
        <CheckRow
          name="Cardio"
          done={cardioLogged != null}
          faint={day > today}
          note={cardioLogged == null ? `${cardioTarget} min` : cardioTarget ? `${cardioLogged} of ${cardioTarget} min` : `${cardioLogged} min`}
          disabled={day > today}
          onClick={() => onCardio(day, cardioTarget, cardioLogged)}
        />
      )}
      {habits.length > 0 && (
        <HabitRows key={`habits-${day}`} habits={habits} date={day} tickable={canTickOn(day, today)} ahead={day > today} onTick={onTickHabit} onRemove={onRemoveHabit} />
      )}
      {canAddWorkoutOn(day, today) && (
        <button type="button" onClick={() => onAddWorkout(day)} className={`w-full ${ROW} text-[15px] text-ink-muted`}>
          <span className="w-[22px] shrink-0 flex justify-center">
            <PlusIcon />
          </span>
          Add
        </button>
      )}

      {program?.notes && (
        <>
          <SectionTitle>From your coach</SectionTitle>
          <p className="py-1.5 text-[15px] text-ink-soft whitespace-pre-line break-words">{program.notes}</p>
        </>
      )}

      <ConfirmDialog
        open={!!confirmRemove}
        title={`Remove ${confirmRemove?.name ?? 'this workout'}?`}
        message={
          confirmRemove && addedByClient(confirmRemove)
            ? "You added this workout, so removing it deletes it. This can't be undone."
            : 'It comes off your calendar and your coach sees it was removed. You can restore it from Calendar.'
        }
        confirmLabel="Remove"
        destructive
        onConfirm={() => confirmRemove && remove(confirmRemove)}
        onCancel={() => setConfirmRemove(null)}
      />
    </div>
  );
}

// ============================================
// PIECES
// ============================================

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** A small header in clay: with no cards it is what parts the page */
function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[13px] leading-[18px] font-medium text-clay-text mt-7 mb-1">{children}</h2>;
}

const ROW =
  'flex items-center gap-[13px] min-h-[46px] py-2 text-left rounded-ctrl active:opacity-70 transition-opacity duration-150 disabled:cursor-default disabled:active:opacity-100';

interface CheckRowProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'name'> {
  name: string;
  done: boolean;
  /** A day still to come: the box is faint */
  faint?: boolean;
  /** A few quiet words at the far end, like "30 min" */
  note?: string;
  menu?: React.ReactNode;
}

/** One line of the checklist: a box, the name, struck through once it's done, and its ⋯ menu */
function CheckRow({ name, done, faint = false, note, menu, ...button }: CheckRowProps) {
  return (
    <div className="flex items-center">
      <button type="button" className={`min-w-0 flex-1 ${ROW}`} {...button}>
        <span className={faint ? 'opacity-60' : undefined}>
          <TickBox on={done} clay />
        </span>
        <span className={`min-w-0 flex-1 text-base leading-snug break-words ${done ? 'text-ink-muted line-through decoration-1' : 'text-ink'}`}>{name}</span>
        {done && button.role !== 'checkbox' && <span className="sr-only">Completed</span>}
        {note && <span className="shrink-0 text-[13px] text-ink-muted tabular-nums">{note}</span>}
      </button>
      {menu && <span className="shrink-0 -mr-3 opacity-50">{menu}</span>}
    </div>
  );
}

/** The 22px tick box: ink (or clay) with a tick when on, a pale outline when off */
export function TickBox({ on, clay = false, size = 22 }: { on: boolean; clay?: boolean; size?: 18 | 22 }) {
  const box = size === 22 ? 'h-[22px] w-[22px]' : 'h-[18px] w-[18px]';
  const corner = size === 22 ? 'rounded-[7px]' : 'rounded-[6px]';
  return (
    <span
      className={`${box} ${corner} shrink-0 flex items-center justify-center transition-colors duration-150 ${
        on ? `${clay ? 'bg-clay' : 'bg-ink'} text-ink-on` : 'border-[1.5px] border-ink-faint text-transparent'
      }`}
      aria-hidden="true"
    >
      <svg width={size === 22 ? 13 : 11} height={size === 22 ? 13 : 11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </span>
  );
}

/**
 * The habits due on the day, a line each. A tap shows at once and saves
 * straight away; if the save fails the box goes back and says why. Outside the
 * days a tick can be saved, the boxes only show what's there.
 */
function HabitRows({
  habits,
  date,
  tickable,
  ahead,
  onTick,
  onRemove,
}: {
  habits: DueHabit[];
  date: string;
  tickable: boolean;
  /** A day still to come: the boxes are faint */
  ahead: boolean;
  onTick: TrainTodayProps['onTickHabit'];
  onRemove: TrainTodayProps['onRemoveHabit'];
}) {
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const idOf = (h: DueHabit) => `${h.client_program_id}:${h.key}`;

  const toggle = async (habit: DueHabit) => {
    const id = idOf(habit);
    if (pending.has(id)) return;
    setPending((prev) => new Set(prev).add(id));
    setError(null);
    const problem = await onTick(habit, date, !habit.done);
    setPending((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (problem) setError(problem);
  };

  return (
    <>
      {habits.map((habit) => (
        <CheckRow
          key={idOf(habit)}
          name={habit.name}
          done={habit.done}
          faint={ahead}
          role="checkbox"
          aria-checked={habit.done}
          aria-busy={pending.has(idOf(habit))}
          onClick={() => toggle(habit)}
          disabled={!tickable}
          menu={
            habit.origin === 'client' && (
              <OverflowMenu accessibilityLabel={`More for ${habit.name}`} items={[{ label: 'Remove', destructive: true, onPress: () => onRemove(habit) }]} />
            )
          }
        />
      ))}
      {error && (
        <p className="text-xs text-danger py-1.5" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
