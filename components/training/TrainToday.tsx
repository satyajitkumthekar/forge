/**
 * TrainToday - the Day view: one day in three parts, under its date (today
 * unless stepped to another), with nothing said twice. Food: one thin line of
 * calories and protein (not on a day still to come). Training: on today one
 * black button that names the workout (Start or Continue) with its ⋯ menu
 * (Move, Remove); on other days, and for any more of today's, quiet rows that
 * say where each stands; and the cardio habit on cardio days. Habits: the ones
 * due that day as tick boxes, ticked today and the 6 days before. "Add" (a
 * workout or a habit) sits under all three, and the coach's note for the
 * program under that. On a day with no workout: "Rest day" and what's next.
 */

import OverflowMenu from '@/components/ui/OverflowMenu';
import React, { useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import TodayFood from '@/components/training/TodayFood';
import type { TrainingRange, TrainingSession } from '@/types/training';
import { cardioTargetOn, dayShort, nextProgram, programOn, relativeDay, sessionState, STATE_LABELS } from '@/utils/training';
import { canTickOn, habitsDueOn, type DueHabit } from '@/utils/training-habits';
import { addedByClient, canAddWorkoutOn, canMoveOrRemove, type LinePart } from '@/utils/training-workout';

interface TrainTodayProps {
  range: TrainingRange;
  /** The day on screen */
  day: string;
  today: string;
  onOpen: (session: TrainingSession) => void;
  /** The day's workout, opened with its own Start (or Continue) button */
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
  // The black button is for today: the first of its workouts not yet done
  const main = day === today ? sessions.find((s) => s.status !== 'done') ?? null : null;
  const others = sessions.filter((s) => s !== main);
  const next = day >= today ? live.find((s) => s.session_date > day && s.status === 'planned') : undefined;
  const program = programOn(range.programs, day);
  const upcoming = program ? null : nextProgram(range.programs, day);
  const cardioTarget = cardioTargetOn(range.programs, day);
  const cardioLogged = range.cardio.find((c) => c.log_date === day)?.minutes ?? null;
  const habits = habitsDueOn(range.habits?.items ?? [], range.programs, range.habits?.ticks ?? [], day);

  return (
    <div>
      {day <= today && (
        <>
          <SectionTitle>Food</SectionTitle>
          <TodayFood key={day} date={day} today={today} />
        </>
      )}

      <SectionTitle>Training</SectionTitle>
      {sessions.length === 0 ? (
        <Card className="p-4">
          <div className="text-[15px] font-semibold text-ink">Rest day</div>
          {/* A day gone by is just a rest day: what came next is history */}
          {day >= today && (
            <p className="text-[13px] text-ink-muted mt-0.5">
              {next
                ? `Next: ${next.name} ${relativeDay(next.session_date, today) === 'Tomorrow' ? 'tomorrow' : `on ${relativeDay(next.session_date, today)}`}.`
                : upcoming
                  ? `${upcoming.name} starts ${dayShort(upcoming.start_date)}.`
                  : program
                    ? 'Nothing else planned in the next couple of weeks.'
                    : // A later day past the program's end is not "no program right now"
                      programOn(range.programs, today)
                      ? null
                      : 'No program right now. Your coach will set up the next one.'}
            </p>
          )}
        </Card>
      ) : (
        <div className="space-y-2.5">
          {main && <MainWorkout session={main} onOpen={onStart} menu={menuFor(main)} />}
          {others.map((session) => (
            <Card key={session.id} className="overflow-hidden">
              <SessionRow session={session} state={stateWord(session, today)} onOpen={onOpen} menu={menuFor(session)} />
            </Card>
          ))}
        </div>
      )}

      {(cardioTarget != null || cardioLogged != null) && (
        <Card className="mt-2.5 overflow-hidden">
          <CardioRow target={cardioTarget} logged={cardioLogged} disabled={day > today} onPress={() => onCardio(day, cardioTarget, cardioLogged)} />
        </Card>
      )}

      {habits.length > 0 && (
        <HabitsCard key={day} habits={habits} date={day} tickable={canTickOn(day, today)} ahead={day > today} onTick={onTickHabit} onRemove={onRemoveHabit} />
      )}

      {canAddWorkoutOn(day, today) && (
        <Button variant="text" onClick={() => onAddWorkout(day)} className="mt-1.5 px-0.5">
          <PlusIcon />
          Add
        </Button>
      )}

      {program?.notes && (
        <>
          <SectionTitle>From your coach</SectionTitle>
          <Card className="p-4">
            <p className="text-sm text-ink-soft whitespace-pre-line break-words">{program.notes}</p>
          </Card>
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

export function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="text-ink-muted shrink-0" aria-hidden="true">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h2 className="text-[13px] font-semibold text-ink mx-0.5 mt-3.5 mb-2">{children}</h2>;
}

/** The parts of a row's sub line, joined by " · ", "missed" in ochre */
export function LineParts({ parts }: { parts: LinePart[] }) {
  return (
    <>
      {parts.map((part, i) => (
        <React.Fragment key={i}>
          {i > 0 && ' · '}
          <span className={part.tone === 'warn' ? 'text-warn-text' : undefined}>{part.text}</span>
        </React.Fragment>
      ))}
    </>
  );
}

/** Where a workout stands, in a word; nothing for one still to do */
const stateWord = (session: TrainingSession, today: string): string | null => {
  const state = sessionState(session, today);
  return state === 'done' || state === 'in_progress' || state === 'missed' ? STATE_LABELS[state] : null;
};

/** Today's workout to do: one black button that names it, and its ⋯ menu */
function MainWorkout({ session, onOpen, menu }: { session: TrainingSession; onOpen: (s: TrainingSession) => void; menu?: React.ReactNode }) {
  const started = session.sets.length > 0;
  const empty = session.blocks.length === 0;
  return (
    <div className="flex items-center gap-1">
      <Button className="min-w-0 flex-1 py-2.5 leading-snug break-words" onClick={() => onOpen(session)}>
        {empty ? `Add exercises to ${session.name}` : started ? `Continue ${session.name}` : `Start ${session.name}`}
      </Button>
      {menu && <span className="shrink-0 -mr-2">{menu}</span>}
    </div>
  );
}

/** A workout as one quiet tappable row: the name, where it stands and a chevron */
function SessionRow({
  session,
  state,
  onOpen,
  menu,
}: {
  session: TrainingSession;
  state: string | null;
  onOpen: (s: TrainingSession) => void;
  menu?: React.ReactNode;
}) {
  return (
    <div className="flex items-center">
      <button
        type="button"
        onClick={() => onOpen(session)}
        className="min-w-0 flex-1 flex items-center gap-3 min-h-[56px] pl-4 pr-3 py-2.5 text-left hover:bg-paper-inset/50 active:bg-paper-inset transition-colors duration-150"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium text-ink break-words">{session.name}</span>
          {state && <span className={`block text-xs mt-0.5 ${state === STATE_LABELS.missed ? 'text-warn-text' : 'text-ink-muted'}`}>{state}</span>}
        </span>
        {!menu && <Chevron />}
      </button>
      {menu && <span className="shrink-0 mr-1.5">{menu}</span>}
    </div>
  );
}

/** The cardio habit for one day: minutes done, or the target and "tap when done" */
export function CardioRow({ target, logged, onPress, disabled }: { target: number | null; logged: number | null; onPress: () => void; disabled?: boolean }) {
  const done = logged != null;
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className="w-full flex items-center gap-3 min-h-[56px] px-4 py-2.5 text-left hover:bg-paper-inset/50 active:bg-paper-inset transition-colors duration-150 disabled:cursor-not-allowed disabled:hover:bg-transparent"
    >
      <TickBox on={done} round />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink">Cardio</span>
        <span className="block text-xs text-ink-muted tabular-nums mt-0.5">
          {done ? `${logged} min done${target ? ` · target ${target} min` : ''}` : disabled ? `${target} min` : `${target} min · tap when done`}
        </span>
      </span>
      <Chevron />
    </button>
  );
}

/** The 22px tick box: ink with a white tick when on, a pale outline when off */
export function TickBox({ on, round = false, size = 22 }: { on: boolean; round?: boolean; size?: 18 | 22 }) {
  const box = size === 22 ? 'h-[22px] w-[22px]' : 'h-[18px] w-[18px]';
  const corner = round ? 'rounded-full' : size === 22 ? 'rounded-[7px]' : 'rounded-[6px]';
  return (
    <span
      className={`${box} ${corner} shrink-0 flex items-center justify-center transition-colors duration-150 ${
        on ? 'bg-ink text-ink-on' : 'border-[1.5px] border-ink-faint text-transparent'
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
 * The habits due on the day, one tick box each. A tap shows at once and saves
 * straight away; if the save fails the box goes back and says why. Outside the
 * days a tick can be saved, the boxes only show what's there.
 */
function HabitsCard({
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
      <SectionTitle>Habits</SectionTitle>
      <Card className="overflow-hidden divide-y divide-line-divider">
        {habits.map((habit) => (
          <div key={idOf(habit)} className="flex items-center">
            <button
              type="button"
              role="checkbox"
              aria-checked={habit.done}
              aria-busy={pending.has(idOf(habit))}
              onClick={() => toggle(habit)}
              disabled={!tickable}
              className="min-w-0 flex-1 flex items-center gap-3 min-h-[50px] px-4 py-2 text-left hover:bg-paper-inset/50 active:bg-paper-inset transition-colors duration-150 disabled:cursor-default disabled:hover:bg-transparent"
            >
              <span className={ahead ? 'opacity-60' : undefined}>
                <TickBox on={habit.done} />
              </span>
              <span className="min-w-0 text-sm text-ink break-words">{habit.name}</span>
            </button>
            {habit.origin === 'client' && (
              <OverflowMenu
                accessibilityLabel={`More for ${habit.name}`}
                items={[{ label: 'Remove', destructive: true, onPress: () => onRemove(habit) }]}
                className="mr-1.5"
              />
            )}
          </div>
        ))}
      </Card>
      {error && (
        <p className="text-xs text-danger mx-0.5 mt-2.5" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
