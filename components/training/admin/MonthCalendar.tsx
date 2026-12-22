/**
 * MonthCalendar - a client's month for the coach: six Monday-first weeks.
 * Each day shows its workouts with a dot (black done, outlined planned,
 * ochre missed; struck through when the client removed it), cardio (✓ or
 * missed) and the day's habits ("Habits 2/3" up to today, "3 habits" on
 * days to come). Today's number is filled black;
 * the last day of a program is marked. ‹ › change month.
 *
 * Picking a day opens its panel: each workout as a row (tap for its sets;
 * ⋯ on one not started yet: Edit this day, Move to another day, Delete),
 * the cardio and habits due, and Add, which opens the page's Add sheet on
 * that day.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Card from '@/components/ui/Card';
import OverflowMenu from '@/components/ui/OverflowMenu';
import { Skeleton } from '@/components/ui/Skeleton';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import MoveSheet from '@/components/training/MoveSheet';
import SessionSetsList from '@/components/training/SessionSetsList';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import ExerciseProgressDialog from '@/components/training/admin/ExerciseProgressDialog';
import { ListSkeleton, LoadError } from '@/components/training/admin/CopyFromClientSheet';
import { ChevronLeft, ChevronRight, DialogFrame, PlusIcon } from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import { trainingCoachDb } from '@/lib/db-training-coach';
import { toast } from '@/lib/toast';
import type { CardioLog, ClientHabit, ClientProgram, Exercise, HabitTick, SessionSummary, TrainingRange, TrainingSession } from '@/types/training';
import { habitItemsOfClientHabits, habitsDueOn } from '@/utils/training-habits';
import {
  addDays,
  cardioTargetOn,
  daysBetween,
  dayShort,
  isLiveProgram,
  programOn,
  plural,
  relativeDay,
  sessionState,
  STATE_LABELS,
  trainingErrorMessage,
  WEEKDAY_SHORT,
  weekOfLabel,
} from '@/utils/training';
import { addMonths, dayTitle, dayWorkoutState, habitItemsOf, monthGrid, monthLabel, monthOf, type DayWorkoutState } from '@/utils/client-program';

/** How far ahead a coach can put a workout (the server's window) */
const ADD_DAYS = 62;

interface MonthCalendarProps {
  userId: string;
  firstName: string;
  today: string;
  /** The client's programs (all of them): week numbers, cardio and habits due, where programs end */
  programs: ClientProgram[];
  /** Something changed here: the page reloads its numbers */
  onChanged: () => void;
  /** Add on this day: the page opens its Add sheet */
  onAdd: (date: string) => void;
  /** Bumped by the page when something changed elsewhere */
  refreshKey?: number;
  exercises?: Exercise[] | null;
}

interface MonthData {
  from: string;
  sessions: SessionSummary[];
  ticks: HabitTick[];
  cardio: CardioLog[];
  /** Habits added by hand that touch the month */
  handHabits: ClientHabit[];
}

const DOT: Record<DayWorkoutState, string> = {
  done: 'bg-ink border-ink',
  started: 'bg-ink/40 border-ink',
  planned: 'border-line-strong',
  missed: 'border-warn',
  removed: 'border-line-strong',
};

const ORDER: Record<DayWorkoutState, number> = { done: 0, started: 1, missed: 2, planned: 3, removed: 4 };

export default function MonthCalendar({ userId, firstName, today, programs, onChanged, onAdd, refreshKey = 0, exercises }: MonthCalendarProps) {
  const [month, setMonth] = useState(() => monthOf(today));
  const [selected, setSelected] = useState(today);
  const [data, setData] = useState<MonthData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [day, setDay] = useState<{ date: string; range: TrainingRange } | null>(null);
  const [dayError, setDayError] = useState<string | null>(null);
  const [dayAttempt, setDayAttempt] = useState(0);
  const [changes, setChanges] = useState(0);

  const [viewing, setViewing] = useState<TrainingSession | null>(null);
  const [exercise, setExercise] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<TrainingSession | null>(null);
  const [moving, setMoving] = useState<TrainingSession | null>(null);
  const [deleting, setDeleting] = useState<TrainingSession | null>(null);

  const grid = useMemo(() => monthGrid(month), [month]);
  const from = grid[0];
  const to = grid[grid.length - 1];

  useEffect(() => {
    let live = true;
    setError(null);
    Promise.all([
      db.training.monthSessions(userId, from, to),
      db.training.habitTicks(userId, from, to),
      trainingCoachDb.cardioLogs(userId, from, to),
      db.training.listClientHabits(userId, from, to),
    ])
      .then(([sessions, ticks, cardio, handHabits]) => live && setData({ from, sessions, ticks, cardio, handHabits }))
      .catch((err) => live && setError(trainingErrorMessage(err, "Couldn't load the calendar.")));
    return () => {
      live = false;
    };
  }, [userId, from, to, attempt, refreshKey, changes]);

  useEffect(() => {
    let live = true;
    setDayError(null);
    db.training
      .getRange(userId, selected, selected)
      .then((range) => live && setDay({ date: selected, range }))
      .catch((err) => live && setDayError(trainingErrorMessage(err, "Couldn't load this day.")));
    return () => {
      live = false;
    };
  }, [userId, selected, dayAttempt, refreshKey, changes]);

  const changed = useCallback(() => {
    setChanges((n) => n + 1);
    onChanged();
  }, [onChanged]);

  const current = data && data.from === from ? data : null;

  const byDay = useMemo(() => {
    const map = new Map<string, SessionSummary[]>();
    for (const s of current?.sessions ?? []) {
      const list = map.get(s.session_date) ?? [];
      list.push(s);
      map.set(s.session_date, list);
    }
    for (const list of map.values()) list.sort((a, b) => ORDER[dayWorkoutState(a, today)] - ORDER[dayWorkoutState(b, today)]);
    return map;
  }, [current, today]);

  const cardioByDay = useMemo(() => new Map((current?.cardio ?? []).map((c) => [c.log_date, c.minutes])), [current]);
  const handHabits = current?.handHabits;
  const habitItems = useMemo(() => [...habitItemsOf(programs), ...habitItemsOfClientHabits(handHabits ?? [])], [programs, handHabits]);
  const programEnds = useMemo(() => new Set(programs.filter(isLiveProgram).map((p) => p.end_date)), [programs]);
  const marked = useMemo(
    () => new Set((current?.sessions ?? []).filter((s) => s.status !== 'removed').map((s) => s.session_date)),
    [current]
  );

  const pick = (date: string) => {
    setSelected(date);
    if (monthOf(date) !== month) setMonth(monthOf(date));
  };

  const inMonth = (date: string) => date.slice(0, 7) === month.slice(0, 7);

  const deleteSession = async () => {
    const session = deleting;
    if (!session) return;
    setDeleting(null);
    try {
      await db.training.deleteSession(session.id);
      toast.success(`${session.name} deleted from ${dayShort(session.session_date)}`);
      changed();
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't delete it. Try again."));
    }
  };

  /** A habit added by hand: stop it from today (a one-day one just goes) */
  const stopHabit = async (id: string, name: string) => {
    try {
      const result = await db.training.stopHabit(id, today);
      // A ticked day is kept, so the habit can still be on the day in view
      const stays = !result.deleted && !!result.end_date && result.end_date >= selected;
      toast.success(
        result.deleted ? `${name} removed` : stays ? `${name} stops after ${dayShort(result.end_date as string)}. Ticked days stay.` : `${name} stopped`
      );
      changed();
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't stop it. Try again."));
    }
  };

  // ----- The day panel -----
  const dayRange = day && day.date === selected ? day.range : null;
  const dayProgram = programOn(programs, selected);
  // The title already names the day, so only Today, Tomorrow and Yesterday add anything
  const nearWord = Math.abs(daysBetween(today, selected)) <= 1 ? relativeDay(selected, today) : null;
  const dayWords = [nearWord, dayProgram ? weekOfLabel(dayProgram, selected) : null].filter(Boolean).join(' · ');
  const cardioTarget = cardioTargetOn(programs, selected);
  const cardioLogged = dayRange?.cardio.find((c) => c.log_date === selected)?.minutes ?? null;
  const dueHabits = dayRange?.habits ? habitsDueOn(dayRange.habits.items, dayRange.programs, dayRange.habits.ticks, selected) : [];
  const canAdd = selected >= today && selected <= addDays(today, ADD_DAYS);

  return (
    <div className="flex flex-col lg:flex-row gap-5 items-start">
      {/* The month */}
      <div className="w-full lg:flex-1 min-w-0">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-2.5">
          <div className="flex items-center gap-1 -ml-2.5">
            <button
              type="button"
              onClick={() => setMonth(addMonths(month, -1))}
              aria-label="Previous month"
              className="w-10 h-10 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset transition-colors duration-150"
            >
              <ChevronLeft />
            </button>
            <h3 className="min-w-[132px] text-center text-[15px] font-semibold text-ink tabular-nums">{monthLabel(month)}</h3>
            <button
              type="button"
              onClick={() => setMonth(addMonths(month, 1))}
              aria-label="Next month"
              className="w-10 h-10 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset transition-colors duration-150"
            >
              <ChevronRight className="w-[18px] h-[18px]" />
            </button>
            {month !== monthOf(today) && (
              <button type="button" onClick={() => pick(today)} className="ml-1 min-h-[40px] px-1 text-[13px] font-medium text-ink-soft hover:text-ink">
                Today
              </button>
            )}
          </div>
          <div className="hidden md:flex items-center gap-4 text-xs text-ink-muted">
            <Legend dot={DOT.done}>Done</Legend>
            <Legend dot={DOT.planned}>Planned</Legend>
            <Legend dot={DOT.missed}>Missed</Legend>
          </div>
        </div>

        {error ? (
          <Card className="p-5">
            <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />
          </Card>
        ) : !data ? (
          <Skeleton className="h-[640px] w-full rounded-card" />
        ) : (
          <Card className="overflow-hidden">
            <div className="grid grid-cols-7 border-b border-line-divider">
              {WEEKDAY_SHORT.map((d) => (
                <div key={d} className="px-2 py-2 text-[11px] text-ink-muted">
                  {d}
                </div>
              ))}
            </div>
            <div className={`grid grid-cols-7 gap-px bg-line-divider transition-opacity duration-200 ${current ? '' : 'opacity-50'}`}>
              {grid.map((date) => {
                const sessions = byDay.get(date) ?? [];
                const isToday = date === today;
                const past = date < today;
                const target = cardioTargetOn(programs, date);
                const minutes = cardioByDay.get(date) ?? 0;
                const cellHabits = habitsDueOn(habitItems, programs, current?.ticks ?? [], date);
                const habitsDone = cellHabits.filter((h) => h.done).length;
                // One habit reads as its name; several as a count
                const habitText =
                  cellHabits.length === 1
                    ? `${cellHabits[0].name}${habitsDone ? ' ✓' : ''}`
                    : past || date === today
                      ? `Habits ${habitsDone}/${cellHabits.length}`
                      : plural(cellHabits.length, 'habit');
                const chosen = date === selected;
                const shown = sessions.slice(0, 3);
                return (
                  <button
                    key={date}
                    type="button"
                    onClick={() => pick(date)}
                    aria-pressed={chosen}
                    aria-label={`${dayTitle(date)}${sessions.length ? `, ${sessions.length} workout${sessions.length === 1 ? '' : 's'}` : ''}`}
                    className={`relative min-h-[64px] md:min-h-[100px] p-1.5 md:p-2 text-left align-top flex flex-col transition-colors duration-150 ${
                      inMonth(date) ? 'bg-paper-raised' : 'bg-paper'
                    } ${chosen ? 'shadow-[inset_0_0_0_1.5px_rgb(var(--c-ink))] z-[1]' : 'hover:bg-paper-inset/60'}`}
                  >
                    <span
                      className={`w-[22px] h-[22px] inline-flex items-center justify-center rounded-full text-xs font-medium tabular-nums ${
                        isToday ? 'bg-ink text-ink-on' : inMonth(date) ? 'text-ink' : 'text-ink-faint'
                      }`}
                    >
                      {Number(date.slice(8))}
                    </span>
                    {current && (
                      <>
                        {/* Phones: dots only */}
                        {sessions.length > 0 && (
                          <span className="md:hidden mt-1 flex flex-wrap gap-1">
                            {sessions.map((s) => (
                              <span key={s.id} className={`w-2 h-2 rounded-full border-[1.5px] ${DOT[dayWorkoutState(s, today)]}`} />
                            ))}
                          </span>
                        )}
                        <span className="hidden md:block mt-1 space-y-0.5 min-w-0 w-full">
                          {shown.map((s) => {
                            const state = dayWorkoutState(s, today);
                            return (
                              <span key={s.id} className="flex items-center gap-1.5 min-w-0">
                                <span className={`w-2 h-2 shrink-0 rounded-full border-[1.5px] ${DOT[state]}`} />
                                <span
                                  className={`text-xs truncate ${
                                    state === 'missed' ? 'text-warn-text' : state === 'removed' ? 'text-ink-muted line-through' : 'text-ink'
                                  }`}
                                >
                                  {s.name}
                                </span>
                              </span>
                            );
                          })}
                          {sessions.length > shown.length && <span className="block text-[11px] text-ink-muted">+{sessions.length - shown.length} more</span>}
                          {(target || minutes > 0) && (
                            <span className={`block text-[11px] ${!minutes && past ? 'text-warn-text' : 'text-ink-muted'}`}>
                              {minutes > 0 ? 'Cardio ✓' : past ? 'Cardio missed' : 'Cardio'}
                            </span>
                          )}
                          {cellHabits.length > 0 && <span className="block text-[11px] text-ink-muted tabular-nums truncate">{habitText}</span>}
                          {programEnds.has(date) && <span className="block text-[11px] text-ink">Program ends</span>}
                        </span>
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </Card>
        )}
      </div>

      {/* The day */}
      <Card className="w-full lg:w-[320px] lg:shrink-0 lg:sticky lg:top-4 animate-fade-in">
        <div className="px-5 pt-4 pb-2">
          <h3 className="text-[15px] font-semibold text-ink">{dayTitle(selected)}</h3>
          {dayWords && <p className="text-xs text-ink-muted">{dayWords}</p>}
        </div>
        {dayError ? (
          <div className="px-5 pb-3">
            <LoadError message={dayError} onRetry={() => setDayAttempt((n) => n + 1)} />
          </div>
        ) : !dayRange ? (
          <div className="px-5 pb-4">
            <ListSkeleton rows={2} />
          </div>
        ) : (
          <div className="divide-y divide-line-divider border-t border-line-divider">
            {dayRange.sessions.length === 0 && <p className="px-5 py-3 text-[13px] text-ink-muted">No workout on this day.</p>}
            {dayRange.sessions.map((s) => {
              const state = sessionState(s, today);
              const notStarted = s.status === 'planned' && s.sets.length === 0;
              // "Today" would repeat the panel's own heading, so today's untouched workout reads Planned
              const label =
                s.status === 'removed'
                  ? s.removed_by_client
                    ? `Removed by ${firstName}`
                    : 'Removed'
                  : STATE_LABELS[state === 'today' ? 'planned' : state];
              const menu = [
                ...(notStarted && s.session_date >= today ? [{ label: 'Edit this day', onPress: () => setEditing(s) }] : []),
                ...(notStarted ? [{ label: 'Move to another day', onPress: () => setMoving(s) }] : []),
                ...(s.sets.length === 0 && s.status !== 'done' ? [{ label: 'Delete', onPress: () => setDeleting(s), destructive: true }] : []),
              ];
              return (
                <div key={s.id}>
                <div className="flex items-center">
                  <button
                    type="button"
                    onClick={() => setViewing(s)}
                    className="flex-1 min-w-0 min-h-[56px] pl-5 pr-2 py-2 text-left hover:bg-paper-inset/60 transition-colors duration-150"
                  >
                    <span className={`block text-sm font-medium break-words ${s.status === 'removed' ? 'text-ink-muted line-through' : 'text-ink'}`}>{s.name}</span>
                    <span className={`block text-xs mt-px tabular-nums ${state === 'missed' ? 'text-warn-text' : 'text-ink-muted'}`}>
                      {label} · {workoutLine(s.blocks)}
                      {s.origin === 'client' ? ` · added by ${firstName}` : ''}
                    </span>
                  </button>
                  {menu.length > 0 ? (
                    <OverflowMenu items={menu} accessibilityLabel={`More for ${s.name}`} className="mr-2" />
                  ) : (
                    <span className="w-4 mr-4" aria-hidden="true" />
                  )}
                </div>
                {/* A workout with sets logged shows them right here */}
                {s.sets.length > 0 && s.status !== 'removed' && (
                  <div className="px-5 pb-3 -mt-1">
                    <SessionSetsList session={s} compact clientName={firstName} onOpenExercise={(id, name) => setExercise({ id, name })} />
                  </div>
                )}
                </div>
              );
            })}

            {(cardioTarget || cardioLogged) && (
              <div className="px-5 py-3 flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium text-ink">Cardio</span>
                <span className={`text-[13px] tabular-nums ${!cardioLogged && selected < today ? 'text-warn-text' : 'text-ink-muted'}`}>
                  {cardioLogged ? `${cardioLogged} min logged` : selected < today ? 'Missed' : `${cardioTarget} min planned`}
                </span>
              </div>
            )}

            {dueHabits.length > 0 && (
              <div className="px-5 py-3">
                <div className="text-xs text-ink-muted mb-1.5">Habits</div>
                <ul className="space-y-1.5">
                  {dueHabits.map((h) => {
                    const missed = !h.done && selected < today;
                    return (
                      <li key={`${h.client_program_id}-${h.key}`} className="flex items-center gap-2.5">
                        <HabitBox done={h.done} missed={missed} />
                        <span className="flex-1 min-w-0 text-[13px] text-ink break-words">{h.name}</span>
                        <span className={`text-xs ${missed ? 'text-warn-text' : 'text-ink-muted'}`}>{h.done ? 'Done' : missed ? 'Not done' : 'Not yet'}</span>
                        {h.client_habit_id && selected >= today && (
                          <button
                            type="button"
                            onClick={() => stopHabit(h.client_habit_id as string, h.name)}
                            className="-my-2 min-h-[36px] text-xs font-medium text-ink-soft hover:text-ink"
                          >
                            {h.origin === 'client' || (current?.handHabits ?? []).some((ch) => ch.id === h.client_habit_id && ch.end_date === ch.start_date) ? 'Remove' : 'Stop'}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {canAdd && (
              <button
                type="button"
                onClick={() => onAdd(selected)}
                className="w-full min-h-[48px] px-5 flex items-center gap-2 text-sm font-medium text-ink hover:bg-paper-inset/60 rounded-b-card transition-colors duration-150"
              >
                <PlusIcon />
                Add
              </button>
            )}
          </div>
        )}
      </Card>

      {/* One workout's sets */}
      <DialogFrame
        open={!!viewing && !exercise}
        title={viewing?.name ?? ''}
        subtitle={viewing ? `${viewing.status === 'removed' ? 'Removed' : STATE_LABELS[sessionState(viewing, today)]} · ${dayShort(viewing.session_date)}` : undefined}
        onClose={() => setViewing(null)}
        width={560}
      >
        {viewing && (
          <div className="pb-2">
            {viewing.instructions && <p className="text-[13px] text-ink-soft mb-3 whitespace-pre-line">{viewing.instructions}</p>}
            <SessionSetsList session={viewing} clientName={firstName} onOpenExercise={(id, name) => setExercise({ id, name })} />
          </div>
        )}
      </DialogFrame>
      {exercise && (
        <ExerciseProgressDialog userId={userId} exerciseId={exercise.id} exerciseName={exercise.name} onClose={() => setExercise(null)} />
      )}

      {editing && (
        <WorkoutBuilder
          target={{ kind: 'session', session: editing, clientName: firstName }}
          exercises={exercises}
          today={today}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            changed();
          }}
        />
      )}

      <MoveSheet
        session={moving ? { id: moving.id, name: moving.name, session_date: moving.session_date } : null}
        userId={userId}
        today={today}
        marked={marked}
        onClose={() => setMoving(null)}
        onMoved={(date) => {
          toast.success(`${moving?.name ?? 'Workout'} moved to ${dayShort(date)}`);
          setMoving(null);
          changed();
        }}
      />

      <ConfirmDialog
        open={!!deleting}
        title={`Delete ${deleting?.name ?? 'this workout'}?`}
        message={deleting ? `It comes off ${firstName}'s calendar on ${dayShort(deleting.session_date)}.${deleting.client_program_id ? ' The program and its other days stay as they are.' : ''}` : undefined}
        confirmLabel="Delete"
        destructive
        onConfirm={deleteSession}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

function Legend({ dot, children }: { dot: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`w-2 h-2 rounded-full border-[1.5px] ${dot}`} />
      {children}
    </span>
  );
}

/** A habit's tick box: ink with a white tick when done, ochre outline when missed, a hairline when not yet */
function HabitBox({ done, missed }: { done: boolean; missed: boolean }) {
  if (done) {
    return (
      <span className="w-3.5 h-3.5 shrink-0 rounded-[4px] bg-ink flex items-center justify-center" aria-hidden="true">
        <svg className="w-2.5 h-2.5 text-ink-on" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    );
  }
  return <span className={`w-3.5 h-3.5 shrink-0 rounded-[4px] border-[1.5px] ${missed ? 'border-warn' : 'border-line-strong'}`} aria-hidden="true" />;
}
