/**
 * TrainWeek - Monday to Sunday in one card. Today is open: calories and
 * protein, the workout's black button with its ⋯ (Move, Remove) and the day's
 * habits. The other days are one faint line each, and a tap opens that day the
 * same way, so any workout of this week can be done there and then. It counts
 * as done today and stays on its own line ("Done Wed"). One day is open at a
 * time. Only today's habits can be ticked here. This week and next week only,
 * and next week is for looking. A removed workout the coach planned stays on
 * its day, with Undo for a few seconds and then Restore.
 */

import React, { useEffect, useRef, useState } from 'react';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import Stepper from '@/components/training/Stepper';
import TodayFood from '@/components/training/TodayFood';
import { Chevron, LineParts } from '@/components/training/TrainToday';
import Button from '@/components/ui/Button';
import OverflowMenu from '@/components/ui/OverflowMenu';
import { Skeleton } from '@/components/ui/Skeleton';
import type { TrainingRange, TrainingSession } from '@/types/training';
import {
  addDays,
  cardioTargetOn,
  dayLong,
  dayMonth,
  programOn,
  weekDates,
  weekOfLabel,
  weekRangeLabel,
  weekStartOf,
  WEEKDAY_LONG,
  WEEKDAY_SHORT,
} from '@/utils/training';
import { habitsDueOn, type DueHabit } from '@/utils/training-habits';
import { lineTag, startsToday, weekLine } from '@/utils/training-week';
import { addedByClient, canMoveOrRemove, sessionLineParts } from '@/utils/training-workout';

interface TrainWeekProps {
  range: TrainingRange | null;
  weekStart: string;
  today: string;
  onWeekChange: (weekStart: string) => void;
  /** Opens a workout as it stands */
  onOpen: (session: TrainingSession) => void;
  /** Opens another day's workout to be done today */
  onStart: (session: TrainingSession) => void;
  onMove: (session: TrainingSession) => void;
  /** Removes (the coach's) or deletes (one the client added); false if it failed */
  onRemove: (session: TrainingSession) => Promise<boolean>;
  onRestore: (session: TrainingSession) => Promise<void>;
  onCardio: (date: string, target: number | null, logged: number | null) => void;
  /** Ticks or unticks straight away; resolves with the problem in words if it didn't save */
  onTickHabit: (habit: DueHabit, date: string, done: boolean) => Promise<string | null>;
  /** Takes off a habit the client added themself */
  onRemoveHabit: (habit: DueHabit) => void;
}

interface Day {
  date: string;
  /** Monday is 0 */
  index: number;
  sessions: TrainingSession[];
  habits: DueHabit[];
  cardio: { target: number | null; logged: number | null } | null;
}

const habitKey = (h: DueHabit) => `${h.client_program_id}:${h.key}`;

export default function TrainWeek({
  range,
  weekStart,
  today,
  onWeekChange,
  onOpen,
  onStart,
  onMove,
  onRemove,
  onRestore,
  onCardio,
  onTickHabit,
  onRemoveHabit,
}: TrainWeekProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<TrainingSession | null>(null);
  const [justRemoved, setJustRemoved] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [habitErrors, setHabitErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!justRemoved) return;
    const timer = setTimeout(() => setJustRemoved(null), 6000);
    return () => clearTimeout(timer);
  }, [justRemoved]);

  const currentWeek = weekStartOf(today);
  const nextWeek = addDays(currentWeek, 7);
  const thisWeek = weekStart === currentWeek;
  const dates = weekDates(weekStart);
  /** The day that is open: the one tapped, else today */
  const open = picked && dates.includes(picked) ? picked : thisWeek ? today : null;

  const days: Day[] = !range
    ? []
    : dates.map((date, index) => {
        const target = cardioTargetOn(range.programs, date);
        const logged = range.cardio.find((c) => c.log_date === date)?.minutes ?? null;
        return {
          date,
          index,
          sessions: range.sessions.filter((s) => weekLine(s, dates) === date),
          habits: habitsDueOn(range.habits?.items ?? [], range.programs, range.habits?.ticks ?? [], date),
          cardio: target != null || logged != null ? { target, logged } : null,
        };
      });

  // One habit all week gets its own column of boxes; more are counted per day
  const names = new Set(days.flatMap((d) => [...d.habits.map((h) => h.name), ...(d.cardio ? ['Cardio'] : [])]));
  const column = names.size === 1 ? [...names][0] : null;

  // Another day's workout just got finished: back to today
  const openSessions = days.find((d) => d.date === open)?.sessions ?? [];
  const toDo = openSessions.filter((s) => s.status === 'planned').length;
  const finished = openSessions.some((s) => s.status === 'done');
  const before = useRef({ open, toDo });
  useEffect(() => {
    const was = before.current;
    before.current = { open, toDo };
    if (was.open === open && open !== today && was.toDo > 0 && toDo === 0 && finished) setPicked(null);
  }, [open, toDo, finished, today]);

  const noteDate = thisWeek ? today : weekStart;
  const program = range ? programOn(range.programs, noteDate) : null;

  const remove = async (session: TrainingSession) => {
    setConfirmRemove(null);
    setBusy(session.id);
    const ok = await onRemove(session);
    setBusy(null);
    if (ok && !addedByClient(session)) setJustRemoved(session.id);
  };

  const restore = async (session: TrainingSession) => {
    setBusy(session.id);
    await onRestore(session);
    setBusy(null);
    setJustRemoved(null);
  };

  const tick = async (habit: DueHabit, date: string) => {
    const id = `${date}:${habitKey(habit)}`;
    if (pending.has(id)) return;
    setPending((prev) => new Set(prev).add(id));
    setHabitErrors((prev) => {
      const next = { ...prev };
      delete next[date];
      return next;
    });
    const problem = await onTickHabit(habit, date, !habit.done);
    setPending((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    if (problem) setHabitErrors((prev) => ({ ...prev, [date]: problem }));
  };

  const menuFor = (session: TrainingSession, className?: string) =>
    canMoveOrRemove(session) ? (
      <OverflowMenu
        accessibilityLabel={`More for ${session.name}`}
        disabled={busy === session.id}
        className={className}
        items={[
          { label: 'Move', onPress: () => onMove(session) },
          { label: 'Remove', destructive: true, onPress: () => setConfirmRemove(session) },
        ]}
      />
    ) : null;

  const errorFor = (date: string) =>
    habitErrors[date] ? (
      <p className="text-xs text-danger pt-1.5" role="alert">
        {habitErrors[date]}
      </p>
    ) : null;

  const openDay = (day: Day) => {
    const isToday = day.date === today;
    const live = day.sessions.filter((s) => s.status !== 'removed');
    const removed = day.sessions.filter((s) => s.status === 'removed');
    // The black button: the first of the day's workouts still to do, this week only
    const main = thisWeek ? live.find((s) => s.status !== 'done') ?? null : null;
    const rows = live.filter((s) => s !== main);
    const label = !main
      ? ''
      : main.blocks.length === 0
        ? `Add exercises to ${main.name}`
        : main.sets.length > 0
          ? `Continue ${main.name}`
          : `Start ${main.name}`;
    return (
      <div key={day.date} className="bg-paper-inset/70 px-3.5 pt-3 pb-2.5 animate-fade-in" aria-current={isToday ? 'date' : undefined}>
        <div className="flex items-baseline gap-2">
          <h2 className="text-[15px] font-semibold text-ink">{isToday ? 'Today' : WEEKDAY_LONG[day.index]}</h2>
          <span className="text-xs text-ink-muted tabular-nums">
            {isToday ? `${WEEKDAY_SHORT[day.index]} ${Number(day.date.slice(8, 10))}` : dayMonth(day.date)}
          </span>
        </div>

        {isToday && (
          <div className="mt-1.5">
            <TodayFood key={day.date} date={day.date} today={today} bare />
          </div>
        )}

        {main && (
          <div className="flex items-center gap-2 mt-3">
            <Button
              className="min-w-0 flex-1 py-2.5 leading-snug break-words"
              onClick={() => (startsToday(main, today) ? onStart(main) : onOpen(main))}
            >
              {label}
            </Button>
            {menuFor(main, 'shrink-0 border border-line-strong')}
          </div>
        )}

        {rows.map((session) => (
          <div key={session.id} className="flex items-center mt-1">
            <button
              type="button"
              onClick={() => onOpen(session)}
              className="min-w-0 flex-1 min-h-[48px] py-1 flex items-center gap-2 text-left rounded-ctrl active:opacity-70"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium text-ink break-words">{session.name}</span>
                <span className="block text-xs text-ink-muted tabular-nums">
                  <LineParts parts={sessionLineParts(session, today)} />
                </span>
              </span>
              {!canMoveOrRemove(session) && <Chevron />}
            </button>
            {menuFor(session)}
          </div>
        ))}

        {removed.map((session) => (
          <div key={session.id} className="flex items-center mt-1">
            <div className="min-w-0 flex-1 min-h-[48px] py-1 flex flex-col justify-center">
              <span className="text-[15px] font-medium text-ink-muted line-through break-words">{session.name}</span>
              <span className="text-xs text-ink-muted">{session.removed_by_client ? 'Removed by you' : 'Removed by your coach'}</span>
            </div>
            <Button variant="text" size="sm" onClick={() => restore(session)} disabled={busy === session.id} className="px-2 shrink-0">
              {busy === session.id ? 'Restoring…' : justRemoved === session.id ? 'Undo' : 'Restore'}
            </Button>
          </div>
        ))}

        {day.sessions.length === 0 && !day.cardio && <p className="text-[13px] text-ink-muted mt-2">Rest day</p>}

        {(day.cardio || day.habits.length > 0) && (
          <div className="mt-1.5">
            {day.cardio && (
              <button
                type="button"
                onClick={() => onCardio(day.date, day.cardio!.target, day.cardio!.logged)}
                disabled={!isToday}
                className="w-full min-h-[40px] flex items-center gap-2.5 text-left disabled:cursor-default"
              >
                <Box on={day.cardio.logged != null} live={isToday} round />
                <span className={`text-sm tabular-nums ${isToday ? 'text-ink' : 'text-ink-muted'}`}>
                  Cardio {day.cardio.logged ?? day.cardio.target} min
                </span>
              </button>
            )}
            {day.habits.map((habit) => (
              <div key={habitKey(habit)} className="flex items-center">
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={habit.done}
                  onClick={() => tick(habit, day.date)}
                  disabled={!isToday}
                  className="min-w-0 flex-1 min-h-[40px] flex items-center gap-2.5 text-left disabled:cursor-default"
                >
                  <Box on={habit.done} live={isToday} />
                  <span className={`text-sm break-words ${isToday ? 'text-ink' : 'text-ink-muted'}`}>{habit.name}</span>
                </button>
                {habit.origin === 'client' && (
                  <OverflowMenu
                    accessibilityLabel={`More for ${habit.name}`}
                    items={[{ label: 'Remove', destructive: true, onPress: () => onRemoveHabit(habit) }]}
                    className="!w-8 !h-8"
                  />
                )}
              </div>
            ))}
          </div>
        )}
        {errorFor(day.date)}
      </div>
    );
  };

  const closedDay = (day: Day) => {
    const isToday = day.date === today;
    const live = day.sessions.filter((s) => s.status !== 'removed');
    // Today's line always says so when it has nothing else to say
    const tag = lineTag(day.sessions, day.date, today) ?? (isToday ? ({ kind: 'today' } as const) : null);
    // What needs doing, and today, read clearly; the rest sits back
    const faint = !isToday && tag?.kind !== 'missed' && tag?.kind !== 'progress';
    const fade = faint ? 'opacity-50' : '';
    const shownNames = (live.length > 0 ? live : day.sessions).map((s) => s.name);
    const items = day.habits.length + (day.cardio ? 1 : 0);
    const done = day.habits.filter((h) => h.done).length + (day.cardio?.logged != null ? 1 : 0);
    const habit = column && column !== 'Cardio' ? day.habits[0] : undefined;
    // Today's one habit stays tickable when another day is open
    const tickable = isToday && !!habit;

    const box = column ? (
      items > 0 ? (
        <Box on={done > 0} live={isToday} round={column === 'Cardio'} />
      ) : (
        <span className="w-5 shrink-0" />
      )
    ) : names.size > 1 ? (
      <span className={`w-7 shrink-0 text-right text-xs text-ink-muted tabular-nums ${fade}`}>{items > 0 ? `${done}/${items}` : ''}</span>
    ) : null;

    return (
      <div key={day.date} className="px-3.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setPicked(day.date)}
            aria-label={`Open ${dayLong(day.date)}`}
            aria-expanded={false}
            className="min-w-0 flex-1 min-h-[54px] py-1.5 flex items-center gap-3 text-left rounded-ctrl active:opacity-70"
          >
            <span className={`w-8 shrink-0 text-center ${fade}`}>
              <span className="block text-[11px] leading-[14px] text-ink-muted">{WEEKDAY_SHORT[day.index]}</span>
              <span className="block text-sm leading-[18px] text-ink tabular-nums">{Number(day.date.slice(8, 10))}</span>
            </span>
            <span className={`min-w-0 flex-1 ${fade}`}>
              {shownNames.length === 0 ? (
                <span className="block text-sm text-ink-muted">Rest</span>
              ) : (
                shownNames.map((name, i) => (
                  <span key={i} className={`block text-sm break-words ${live.length === 0 ? 'text-ink-muted line-through' : 'text-ink'}`}>
                    {name}
                  </span>
                ))
              )}
            </span>
            {tag && (
              <span
                className={`shrink-0 text-xs whitespace-nowrap ${fade} ${
                  tag.kind === 'missed' ? 'text-warn-text' : tag.kind === 'today' ? 'text-ink' : 'text-ink-muted'
                }`}
              >
                {tag.kind === 'done'
                  ? tag.on
                    ? `Done ${dates.includes(tag.on) ? WEEKDAY_SHORT[dates.indexOf(tag.on)] : dayMonth(tag.on)}`
                    : 'Done'
                  : tag.kind === 'progress'
                    ? 'In progress'
                    : tag.kind === 'missed'
                      ? 'Missed'
                      : 'Today'}
              </span>
            )}
            {!tickable && box}
          </button>
          {tickable && (
            <button
              type="button"
              role="checkbox"
              aria-checked={habit.done}
              aria-label={habit.name}
              onClick={() => tick(habit, day.date)}
              className="-mr-2 h-11 w-9 shrink-0 flex items-center justify-center rounded-ctrl active:opacity-70"
            >
              <Box on={habit.done} live />
            </button>
          )}
        </div>
        {errorFor(day.date)}
      </div>
    );
  };

  return (
    <div>
      <Stepper
        label={weekRangeLabel(weekStart)}
        unit="week"
        onPrevious={() => onWeekChange(currentWeek)}
        onNext={() => onWeekChange(nextWeek)}
        previousDisabled={weekStart <= currentWeek}
        nextDisabled={weekStart >= nextWeek}
        note={program ? weekOfLabel(program, noteDate) : undefined}
      />

      {column && (
        <div className="flex justify-end pr-[15px] pb-1 text-[11px] text-ink-muted">
          <span className="max-w-[160px] truncate">{column}</span>
        </div>
      )}

      {!range ? (
        <WeekSkeleton />
      ) : (
        <div className="mt-1 bg-paper-raised rounded-card border border-line divide-y divide-line-divider overflow-hidden">
          {days.map((day) => (day.date === open ? openDay(day) : closedDay(day)))}
        </div>
      )}

      <ConfirmDialog
        open={!!confirmRemove}
        title={`Remove ${confirmRemove?.name ?? 'this workout'}?`}
        message={
          confirmRemove && addedByClient(confirmRemove)
            ? "You added this workout, so removing it deletes it. This can't be undone."
            : 'It comes off your calendar and your coach sees it was removed. You can undo it.'
        }
        confirmLabel="Remove"
        destructive
        onConfirm={() => confirmRemove && remove(confirmRemove)}
        onCancel={() => setConfirmRemove(null)}
      />
    </div>
  );
}

/** A habit's box: solid and live for today, faint and dashed for other days */
function Box({ on, live, round = false }: { on: boolean; live: boolean; round?: boolean }) {
  const look = on
    ? live
      ? 'bg-ink text-ink-on'
      : 'bg-paper-deep text-ink-muted'
    : live
      ? 'border-[1.5px] border-ink text-transparent'
      : 'border-[1.5px] border-dashed border-ink-faint text-transparent';
  return (
    <span className={`h-5 w-5 shrink-0 flex items-center justify-center ${round ? 'rounded-full' : 'rounded-[6px]'} ${look}`} aria-hidden="true">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
    </span>
  );
}

function WeekSkeleton() {
  return (
    <div className="mt-3 bg-paper-raised rounded-card border border-line divide-y divide-line-divider overflow-hidden" aria-label="Loading your week">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex gap-3 px-3.5 py-3">
          <div className="w-8 shrink-0 flex flex-col items-center gap-1.5">
            <Skeleton className="h-2.5 w-6" />
            <Skeleton className="h-4 w-5" />
          </div>
          <div className="flex-1 pt-1.5 space-y-1.5">
            <Skeleton className="h-3.5 w-32" />
          </div>
        </div>
      ))}
    </div>
  );
}
