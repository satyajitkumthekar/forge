/**
 * TrainToday - the client's day (mockup screen 2): the date and "Week 9 of
 * 12", today's workout as the one card with the black button (Start workout
 * or Continue), any other workouts of the day as quiet rows, "Add",
 * the cardio habit on cardio days, and the habits due today as tick boxes.
 * A workout not started yet has a ⋯ menu with Move and Remove.
 * Below: workouts missed earlier this week (tap to open; the workout offers
 * "Do it today"), the program's notes and a note when the program ends soon.
 * On a day with no workout: "Rest day" and what's next.
 */

import OverflowMenu from '@/components/ui/OverflowMenu';
import React, { useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import type { TrainingRange, TrainingSession } from '@/types/training';
import {
  cardioTargetOn,
  dayShort,
  nextProgram,
  plural,
  programOn,
  relativeDay,
  weekOfLabel,
  weekStartOf,
} from '@/utils/training';
import { habitsDueOn, type DueHabit } from '@/utils/training-habits';
import { addedByClient, canMoveOrRemove, dayTitle, sessionLineParts, setProgress, type LinePart } from '@/utils/training-workout';

interface TrainTodayProps {
  range: TrainingRange;
  today: string;
  onOpen: (session: TrainingSession) => void;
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

export default function TrainToday({ range, today, onOpen, onMove, onRemove, onAddWorkout, onCardio, onTickHabit, onRemoveHabit }: TrainTodayProps) {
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
  const todays = live.filter((s) => s.session_date === today);
  // The one card with the black button: the first of today's not yet done
  const main = todays.find((s) => s.status !== 'done') ?? null;
  const others = todays.filter((s) => s !== main);
  const weekStart = weekStartOf(today);
  const missed = live.filter(
    (s) => s.session_date >= weekStart && s.session_date < today && s.status === 'planned' && s.sets.length === 0
  );
  const next = live.find((s) => s.session_date > today && s.status === 'planned');
  const program = programOn(range.programs, today);
  const upcoming = program ? null : nextProgram(range.programs, today);
  const cardioTarget = cardioTargetOn(range.programs, today);
  const cardioLogged = range.cardio.find((c) => c.log_date === today)?.minutes ?? null;
  const habits = habitsDueOn(range.habits?.items ?? [], range.programs, range.habits?.ticks ?? [], today);

  return (
    <div className="animate-fade-in">
      <div className="text-xs text-ink-muted mx-0.5 mb-2">
        {dayTitle(today)}
        {program ? ` · ${weekOfLabel(program, today)}` : ''}
      </div>

      {todays.length === 0 ? (
        <Card className="p-4">
          <div className="text-[15px] font-semibold text-ink">Rest day</div>
          <p className="text-[13px] text-ink-muted mt-0.5">
            {next
              ? `Next: ${next.name} ${relativeDay(next.session_date, today) === 'Tomorrow' ? 'tomorrow' : `on ${relativeDay(next.session_date, today)}`}.`
              : upcoming
                ? `${upcoming.name} starts ${dayShort(upcoming.start_date)}.`
                : program
                  ? 'Nothing else planned in the next couple of weeks.'
                  : 'No program right now. Your coach will set up the next one.'}
          </p>
          {next && (
            <Button variant="text" size="sm" onClick={() => onOpen(next)} className="-mb-2.5">
              Look at {next.name}
            </Button>
          )}
        </Card>
      ) : (
        <div className="space-y-2.5">
          {main && <MainCard session={main} today={today} onOpen={onOpen} menu={menuFor(main)} />}
          {others.map((session) => (
            <Card key={session.id} className="overflow-hidden animate-entry-in">
              <SessionRow session={session} parts={sessionLineParts(session, today)} onOpen={onOpen} menu={menuFor(session)} />
            </Card>
          ))}
        </div>
      )}

      <Button variant="text" onClick={() => onAddWorkout(today)} className="mt-1 px-0.5">
        <PlusIcon />
        Add
      </Button>

      {(cardioTarget != null || cardioLogged != null) && (
        <Card className="mt-2.5 overflow-hidden">
          <CardioRow target={cardioTarget} logged={cardioLogged} onPress={() => onCardio(today, cardioTarget, cardioLogged)} />
        </Card>
      )}

      {habits.length > 0 && <HabitsCard habits={habits} date={today} onTick={onTickHabit} onRemove={onRemoveHabit} />}

      {missed.length > 0 && (
        <>
          <SectionTitle>Missed this week</SectionTitle>
          <Card className="overflow-hidden divide-y divide-line-divider">
            {missed.map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                parts={[
                  { text: 'Missed', tone: 'warn' },
                  { text: relativeDay(session.session_date, today) === 'Yesterday' ? 'yesterday' : dayShort(session.session_date) },
                  { text: session.blocks.length ? plural(session.blocks.length, 'exercise') : 'no exercises yet' },
                ]}
                onOpen={onOpen}
                menu={menuFor(session)}
              />
            ))}
          </Card>
        </>
      )}

      {program?.notes && (
        <>
          <SectionTitle>From your coach</SectionTitle>
          <Card className="p-4">
            <p className="text-sm text-ink-soft whitespace-pre-line break-words">{program.notes}</p>
          </Card>
        </>
      )}

      {program && <EndsNote end={program.end_date} today={today} />}

      <ConfirmDialog
        open={!!confirmRemove}
        title={`Remove ${confirmRemove?.name ?? 'this workout'}?`}
        message={
          confirmRemove && addedByClient(confirmRemove)
            ? "You added this workout, so removing it deletes it. This can't be undone."
            : 'It comes off your calendar and your coach sees it was removed. You can restore it from Week.'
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

/** Today's workout to do: the name, how far along, the exercises and the one black button */
function MainCard({
  session,
  today,
  onOpen,
  menu,
}: {
  session: TrainingSession;
  today: string;
  onOpen: (s: TrainingSession) => void;
  menu?: React.ReactNode;
}) {
  const started = session.sets.length > 0;
  const sets = session.blocks.reduce((sum, b) => sum + b.sets.length, 0);
  const progress = setProgress(session.blocks, session.sets);
  const empty = session.blocks.length === 0;
  const sub = [
    session.origin === 'client' ? 'Added by you' : null,
    empty ? 'no exercises yet' : `${plural(session.blocks.length, 'exercise')} · ${plural(sets, 'set')}`,
  ].filter((x): x is string => !!x);
  const subText = sub.join(' · ');
  return (
    <Card className="p-4 animate-entry-in">
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 text-[15px] font-semibold text-ink break-words">{session.name}</span>
        {started && <span className="shrink-0 text-xs text-ink-muted pt-0.5">In progress</span>}
        {menu && <span className="shrink-0 -mt-2.5 -mr-2.5">{menu}</span>}
      </div>
      <div className="text-xs text-ink-muted tabular-nums mt-0.5">{subText.charAt(0).toUpperCase() + subText.slice(1)}</div>
      {started && progress.total > 0 && (
        <>
          <div className="h-[3px] rounded-full bg-paper-deep mt-3 overflow-hidden">
            <div className="h-full bg-ink" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
          <div className="text-xs text-ink-muted tabular-nums mt-1.5">
            {progress.done} of {plural(progress.total, 'set')} done
          </div>
        </>
      )}
      {!empty && <p className="text-xs text-ink-muted leading-[1.45] mt-2.5 break-words">{session.blocks.map((b) => b.name).join(' · ')}</p>}
      <Button fullWidth className="mt-3.5" onClick={() => onOpen(session)}>
        {empty ? 'Add exercises' : started ? 'Continue' : session.session_date < today ? 'Open workout' : 'Start workout'}
      </Button>
    </Card>
  );
}

/** A workout as one quiet tappable row: the name, its sub line and a chevron */
function SessionRow({
  session,
  parts,
  onOpen,
  menu,
}: {
  session: TrainingSession;
  parts: LinePart[];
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
          <span className="block text-xs text-ink-muted tabular-nums mt-0.5">
            <LineParts parts={parts} />
          </span>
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
          {done ? `${logged} min done${target ? ` · target ${target} min` : ''}` : `${target} min · tap when done`}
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
        on ? 'bg-ink text-white' : 'border-[1.5px] border-line-strong text-transparent'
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
 * The habits due today, one tick box each. A tap shows at once and saves
 * straight away; if the save fails the box goes back and says why.
 */
function HabitsCard({
  habits,
  date,
  onTick,
  onRemove,
}: {
  habits: DueHabit[];
  date: string;
  onTick: TrainTodayProps['onTickHabit'];
  onRemove: TrainTodayProps['onRemoveHabit'];
}) {
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const done = habits.filter((h) => h.done).length;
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
      <div className="flex items-baseline justify-between mx-0.5 mt-3.5 mb-2">
        <h2 className="text-[13px] font-semibold text-ink">Habits</h2>
        <span className="text-xs text-ink-muted tabular-nums">
          {done} of {habits.length} done
        </span>
      </div>
      <Card className="overflow-hidden divide-y divide-line-divider">
        {habits.map((habit) => (
          <div key={idOf(habit)} className="flex items-center">
            <button
              type="button"
              role="checkbox"
              aria-checked={habit.done}
              aria-busy={pending.has(idOf(habit))}
              onClick={() => toggle(habit)}
              className="min-w-0 flex-1 flex items-center gap-3 min-h-[50px] px-4 py-2 text-left hover:bg-paper-inset/50 active:bg-paper-inset transition-colors duration-150"
            >
              <TickBox on={habit.done} />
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

function EndsNote({ end, today }: { end: string; today: string }) {
  const left = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
  if (left > 6 || left < 0) return null;
  return (
    <p className="text-xs text-ink-muted text-center pt-4">
      {left === 0 ? 'Your program ends today.' : `Your program ends ${relativeDay(end, today) === 'Tomorrow' ? 'tomorrow' : `on ${dayShort(end)}`}.`}
    </p>
  );
}
