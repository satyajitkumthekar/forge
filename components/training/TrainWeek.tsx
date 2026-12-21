/**
 * TrainWeek - Monday to Sunday in one card, a row per day: each workout with
 * its quiet sub line ("Added by you", done, missed in ochre), the cardio
 * habit and the day's habits as small tick boxes, and one Add for the
 * days a workout can be added (6 days ago to 2 months ahead).
 * A planned workout's ⋯ holds Move and Remove. One the coach planned stays
 * visible when removed, with Undo for a few seconds and then Restore; one
 * the client added is deleted. Habits tick for today and the 6 days before.
 */

import React, { useEffect, useState } from 'react';
import WeekSelector from '@/components/admin/WeekSelector';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import { Chevron, LineParts, TickBox } from '@/components/training/TrainToday';
import Button from '@/components/ui/Button';
import OverflowMenu from '@/components/ui/OverflowMenu';
import { Skeleton } from '@/components/ui/Skeleton';
import type { TrainingRange, TrainingSession } from '@/types/training';
import { addDays, cardioTargetOn, weekDates, weekRangeLabel, weekStartOf, WEEKDAY_SHORT } from '@/utils/training';
import { canTickOn, habitsDueOn, type DueHabit } from '@/utils/training-habits';
import { addedByClient, canAddWorkoutOn, canMoveOrRemove, sessionLineParts } from '@/utils/training-workout';

interface TrainWeekProps {
  range: TrainingRange | null;
  weekStart: string;
  today: string;
  onWeekChange: (weekStart: string) => void;
  onOpen: (session: TrainingSession) => void;
  onMove: (session: TrainingSession) => void;
  /** Removes (the coach's) or deletes (one the client added); false if it failed */
  onRemove: (session: TrainingSession) => Promise<boolean>;
  onRestore: (session: TrainingSession) => Promise<void>;
  onCardio: (date: string, target: number | null, logged: number | null) => void;
  onAddWorkout: (date: string) => void;
  /** Ticks or unticks straight away; resolves with the problem in words if it didn't save */
  onTickHabit: (habit: DueHabit, date: string, done: boolean) => Promise<string | null>;
  /** Takes off a habit the client added themself */
  onRemoveHabit: (habit: DueHabit) => void;
}

export default function TrainWeek({
  range,
  weekStart,
  today,
  onWeekChange,
  onOpen,
  onMove,
  onRemove,
  onRestore,
  onCardio,
  onAddWorkout,
  onTickHabit,
  onRemoveHabit,
}: TrainWeekProps) {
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
  const days = weekDates(weekStart);
  // One Add for the week: it opens on today, or on this week's first day that can still take one
  const addDay = days.includes(today) ? today : days.find((day) => canAddWorkoutOn(day, today)) ?? null;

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
    const id = `${date}:${habit.client_program_id}:${habit.key}`;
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

  return (
    <div>
      <WeekSelector
        label={weekRangeLabel(weekStart)}
        isCurrentWeek={weekStart === currentWeek}
        onPrev={() => onWeekChange(addDays(weekStart, -7))}
        onNext={() => onWeekChange(addDays(weekStart, 7))}
        onGoToCurrent={() => onWeekChange(currentWeek)}
        currentLabel="This week"
        allowFuture
      />
      {addDay && (
        <div className="flex justify-end mt-1 -mb-1">
          <Button variant="text" size="sm" onClick={() => onAddWorkout(addDay)} className="px-1">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
            Add
          </Button>
        </div>
      )}

      {!range ? (
        <WeekSkeleton />
      ) : (
        <div className="mt-3 bg-paper-raised rounded-card border border-line divide-y divide-line-divider overflow-hidden animate-fade-in">
          {days.map((day, i) => {
            const sessions = range.sessions.filter((s) => s.session_date === day);
            const cardioTarget = cardioTargetOn(range.programs, day);
            const cardioLogged = range.cardio.find((c) => c.log_date === day)?.minutes ?? null;
            const showCardio = cardioTarget != null || cardioLogged != null;
            const habits = habitsDueOn(range.habits?.items ?? [], range.programs, range.habits?.ticks ?? [], day);
            const tickable = canTickOn(day, today);
            const isToday = day === today;
            const quiet = sessions.length === 0 && !showCardio && habits.length === 0;
            return (
              <div key={day} className="flex gap-2 pl-2 pr-2 py-2">
                <div className="w-11 shrink-0 text-center pt-2">
                  <div className={`text-[11px] font-medium ${isToday ? 'text-ink' : 'text-ink-muted'}`}>{WEEKDAY_SHORT[i]}</div>
                  <div
                    aria-current={isToday ? 'date' : undefined}
                    className={`mx-auto mt-0.5 h-7 w-7 rounded-full flex items-center justify-center text-sm tabular-nums ${
                      isToday ? 'bg-ink text-ink-on font-semibold' : 'text-ink-soft'
                    }`}
                  >
                    {Number(day.slice(8, 10))}
                  </div>
                </div>

                <div className="min-w-0 flex-1">
                  {quiet && <div className="text-[13px] text-ink-muted pt-2.5 pb-1 px-1">Rest</div>}

                  {sessions.map((session) => {
                    const removed = session.status === 'removed';
                    return (
                      <div key={session.id} className="flex items-center animate-entry-in">
                        {removed ? (
                          <div className="min-w-0 flex-1 min-h-[52px] px-1 py-1.5 flex flex-col justify-center">
                            <span className="text-[15px] font-medium text-ink-muted line-through break-words">{session.name}</span>
                            <span className="text-xs text-ink-muted">{session.removed_by_client ? 'Removed by you' : 'Removed by your coach'}</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpen(session)}
                            className="min-w-0 flex-1 min-h-[52px] px-1 py-1.5 rounded-ctrl flex items-center gap-2 text-left hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block text-[15px] font-medium text-ink break-words">{session.name}</span>
                              <span className="block text-xs text-ink-muted tabular-nums">
                                <LineParts parts={sessionLineParts(session, today)} />
                              </span>
                            </span>
                            {!canMoveOrRemove(session) && <Chevron />}
                          </button>
                        )}
                        {removed ? (
                          <Button variant="text" size="sm" onClick={() => restore(session)} disabled={busy === session.id} className="px-2 shrink-0">
                            {busy === session.id ? 'Restoring…' : justRemoved === session.id ? 'Undo' : 'Restore'}
                          </Button>
                        ) : canMoveOrRemove(session) ? (
                          <OverflowMenu
                            accessibilityLabel={`More for ${session.name}`}
                            disabled={busy === session.id}
                            items={[
                              { label: 'Move', onPress: () => onMove(session) },
                              { label: 'Remove', destructive: true, onPress: () => setConfirmRemove(session) },
                            ]}
                          />
                        ) : null}
                      </div>
                    );
                  })}

                  {(showCardio || habits.length > 0) && (
                    <div className={`flex flex-wrap gap-x-4 px-1 ${day > today ? 'opacity-60' : ''}`}>
                      {showCardio && (
                        <button
                          type="button"
                          onClick={() => onCardio(day, cardioTarget, cardioLogged)}
                          disabled={day > today}
                          className="min-h-[36px] flex items-center gap-2 text-left disabled:cursor-default"
                        >
                          <TickBox on={cardioLogged != null} round size={18} />
                          <span className={`text-[13px] tabular-nums ${cardioLogged != null ? 'text-ink' : 'text-ink-soft'}`}>
                            Cardio {cardioLogged ?? cardioTarget} min
                          </span>
                        </button>
                      )}
                      {habits.map((habit) => (
                        <span key={`${habit.client_program_id}:${habit.key}`} className="flex items-center">
                          <button
                          type="button"
                          role="checkbox"
                          aria-checked={habit.done}
                          onClick={() => tick(habit, day)}
                          disabled={!tickable}
                          className="min-h-[36px] flex items-center gap-2 text-left disabled:cursor-default"
                        >
                          <TickBox on={habit.done} size={18} />
                          <span className={`text-[13px] break-words ${habit.done ? 'text-ink' : 'text-ink-soft'}`}>{habit.name}</span>
                        </button>
                          {habit.origin === 'client' && (
                            <OverflowMenu
                              accessibilityLabel={`More for ${habit.name}`}
                              items={[{ label: 'Remove', destructive: true, onPress: () => onRemoveHabit(habit) }]}
                              className="!w-8 !h-8"
                            />
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                  {habitErrors[day] && (
                    <p className="text-[11px] text-danger px-1 pb-1" role="alert">
                      {habitErrors[day]}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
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

function WeekSkeleton() {
  return (
    <div className="mt-3 bg-paper-raised rounded-card border border-line divide-y divide-line-divider overflow-hidden" aria-label="Loading your week">
      {Array.from({ length: 7 }, (_, i) => (
        <div key={i} className="flex gap-3 px-3 py-3">
          <div className="w-9 shrink-0 flex flex-col items-center gap-1.5">
            <Skeleton className="h-2.5 w-6" />
            <Skeleton className="h-6 w-6 rounded-full" />
          </div>
          <div className="flex-1 pt-1.5 space-y-1.5">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}
