/**
 * MonthCalendar - a client's month for the coach: six Monday-first weeks.
 * Each day shows its workouts with a dot (black done, outlined planned,
 * ochre missed; struck through when the client removed it), cardio (✓ or
 * missed) and, on past days, "Habits 2/3". Today's number is filled black;
 * the last day of a program is marked. ‹ › change month.
 *
 * Picking a day opens its panel: each workout as a row (tap for its sets;
 * ⋯ on one not started yet: Edit this day, Move to another day, Delete),
 * the cardio and habits due, and "Add a workout to this day" (from their
 * program, from your library, or a new one).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Card from '@/components/ui/Card';
import OverflowMenu from '@/components/ui/OverflowMenu';
import { Skeleton } from '@/components/ui/Skeleton';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import MoveSheet from '@/components/training/MoveSheet';
import SessionSetsList from '@/components/training/SessionSetsList';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import ExerciseProgressDialog from '@/components/training/admin/ExerciseProgressDialog';
import { LibraryWorkoutSheet, ListSkeleton, LoadError } from '@/components/training/admin/CopyFromClientSheet';
import { ChevronLeft, ChevronRight, DialogFrame, ErrorLine, ListRow, PlusIcon } from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import { trainingCoachDb } from '@/lib/db-training-coach';
import { toast } from '@/lib/toast';
import type { AddWorkoutSource, CardioLog, ClientProgram, ClientWorkout, Exercise, HabitTick, SessionSummary, TrainingRange, TrainingSession } from '@/types/training';
import { habitDayCounts, habitsDueOn } from '@/utils/training-habits';
import {
  addDays,
  cardioTargetOn,
  daysBetween,
  dayShort,
  isLiveProgram,
  programOn,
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
  /** Bumped by the page when something changed elsewhere */
  refreshKey?: number;
  exercises?: Exercise[] | null;
}

interface MonthData {
  from: string;
  sessions: SessionSummary[];
  ticks: HabitTick[];
  cardio: CardioLog[];
}

const DOT: Record<DayWorkoutState, string> = {
  done: 'bg-ink border-ink',
  started: 'bg-ink/40 border-ink',
  planned: 'border-[#CFCAC0]',
  missed: 'border-warn',
  removed: 'border-[#CFCAC0]',
};

const ORDER: Record<DayWorkoutState, number> = { done: 0, started: 1, missed: 2, planned: 3, removed: 4 };

export default function MonthCalendar({ userId, firstName, today, programs, onChanged, refreshKey = 0, exercises }: MonthCalendarProps) {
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
  const [adding, setAdding] = useState(false);

  const grid = useMemo(() => monthGrid(month), [month]);
  const from = grid[0];
  const to = grid[grid.length - 1];

  useEffect(() => {
    let live = true;
    setError(null);
    Promise.all([db.training.monthSessions(userId, from, to), db.training.habitTicks(userId, from, to), trainingCoachDb.cardioLogs(userId, from, to)])
      .then(([sessions, ticks, cardio]) => live && setData({ from, sessions, ticks, cardio }))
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
  const habitItems = useMemo(() => habitItemsOf(programs), [programs]);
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
                const habits = past || isToday ? habitDayCounts(habitItems, programs, current?.ticks ?? [], date) : null;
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
                      inMonth(date) ? 'bg-paper-raised' : 'bg-[#F8F6F1]'
                    } ${chosen ? 'shadow-[inset_0_0_0_1.5px_#141414] z-[1]' : 'hover:bg-paper-inset/60'}`}
                  >
                    <span
                      className={`w-[22px] h-[22px] inline-flex items-center justify-center rounded-full text-xs font-medium tabular-nums ${
                        isToday ? 'bg-ink text-white' : inMonth(date) ? 'text-ink' : 'text-[#9A958C]'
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
                          {habits && habits.due > 0 && (
                            <span className="block text-[11px] text-ink-muted tabular-nums">
                              Habits {habits.done}/{habits.due}
                            </span>
                          )}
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
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {canAdd && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="w-full min-h-[48px] px-5 flex items-center gap-2 text-sm font-medium text-ink hover:bg-paper-inset/60 rounded-b-card transition-colors duration-150"
              >
                <PlusIcon />
                Add a workout to this day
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
        message={deleting ? `It comes off ${firstName}'s calendar on ${dayShort(deleting.session_date)}. The program and its other days stay as they are.` : undefined}
        confirmLabel="Delete"
        destructive
        onConfirm={deleteSession}
        onCancel={() => setDeleting(null)}
      />

      <AddToDay
        open={adding}
        userId={userId}
        firstName={firstName}
        date={selected}
        today={today}
        program={dayProgram}
        exercises={exercises}
        onClose={() => setAdding(false)}
        onAdded={(name) => {
          setAdding(false);
          toast.success(`${name} added to ${dayShort(selected)}`);
          changed();
        }}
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
        <svg className="w-2.5 h-2.5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    );
  }
  return <span className={`w-3.5 h-3.5 shrink-0 rounded-[4px] border-[1.5px] ${missed ? 'border-warn' : 'border-[#CFCAC0]'}`} aria-hidden="true" />;
}

// ============================================
// ADD A WORKOUT TO A DAY
// ============================================

interface AddToDayProps {
  open: boolean;
  userId: string;
  firstName: string;
  date: string;
  today: string;
  /** The program running that day: its workouts come first */
  program: ClientProgram | null;
  exercises?: Exercise[] | null;
  onClose: () => void;
  onAdded: (name: string) => void;
}

function AddToDay({ open, userId, firstName, date, today, program, exercises, onClose, onAdded }: AddToDayProps) {
  const [step, setStep] = useState<'choose' | 'library' | 'new'>('choose');
  const [workouts, setWorkouts] = useState<{ programId: string; list: ClientWorkout[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const built = useRef('');

  useEffect(() => {
    if (open) {
      setStep('choose');
      setError(null);
      setBusy(false);
    }
  }, [open]);

  const programId = program?.id ?? null;
  useEffect(() => {
    if (!open || !programId) return;
    let live = true;
    setLoadError(null);
    db.training
      .listProgramWorkouts(programId)
      .then((list) => live && setWorkouts({ programId, list }))
      .catch((err) => live && setLoadError(trainingErrorMessage(err, "Couldn't load the program's workouts.")));
    return () => {
      live = false;
    };
  }, [open, programId, attempt]);

  const add = async (source: AddWorkoutSource, name: string) => {
    setBusy(true);
    setError(null);
    try {
      await db.training.addWorkoutToDay(userId, date, source, today);
      onAdded(name);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't add it. Try again."));
      setBusy(false);
    }
  };

  const list = workouts && workouts.programId === programId ? workouts.list : null;

  return (
    <>
      <DialogFrame
        open={open && step === 'choose'}
        title="Add a workout"
        subtitle={`${dayTitle(date)}, on ${firstName}'s calendar`}
        onClose={onClose}
        busy={busy}
        width={520}
      >
        <div className="space-y-4 pb-2">
          {program && (
            <section>
              <h4 className="text-[13px] font-semibold text-ink">From {firstName}'s program</h4>
              <p className="text-xs text-ink-muted">{program.name}</p>
              {loadError ? (
                <LoadError message={loadError} onRetry={() => setAttempt((n) => n + 1)} />
              ) : !list ? (
                <ListSkeleton rows={2} />
              ) : list.length === 0 ? (
                <p className="text-[13px] text-ink-muted mt-1">This program has no workouts yet.</p>
              ) : (
                <div className="-mx-6 mt-1.5 divide-y divide-line-divider border-y border-line-divider">
                  {list.map((w) => (
                    <ListRow
                      key={w.id}
                      className="!px-6"
                      title={w.name}
                      meta={workoutLine(w.blocks)}
                      disabled={busy}
                      onPress={() => add({ client_workout_id: w.id }, w.name)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
          <section>
            {program && <h4 className="text-[13px] font-semibold text-ink mb-1.5">Or</h4>}
            <div className="-mx-6 divide-y divide-line-divider border-y border-line-divider">
              <ListRow className="!px-6" title="From your library" meta={`${firstName} gets a copy for this day`} disabled={busy} onPress={() => setStep('library')} />
              <ListRow className="!px-6" title="Build a new one" meta="Only for this day" disabled={busy} onPress={() => setStep('new')} />
            </div>
          </section>
          <ErrorLine>{error}</ErrorLine>
        </div>
      </DialogFrame>

      <LibraryWorkoutSheet
        open={open && step === 'library'}
        title="Add from your library"
        subtitle={`${firstName} gets a copy on ${dayShort(date)}. Your library workout stays as it is.`}
        onClose={() => setStep('choose')}
        onPick={(w) => {
          setStep('choose');
          add({ workout_id: w.id }, w.name);
        }}
      />

      {open && step === 'new' && (
        <WorkoutBuilder
          target={{
            kind: 'client',
            workout: null,
            clientName: firstName,
            context: `For ${firstName} on ${dayShort(date)} only`,
            saveLabel: 'Add to this day',
            commit: async (draft) => {
              await db.training.addWorkoutToDay(userId, date, { draft: { name: draft.name, instructions: draft.instructions, blocks: draft.blocks } }, today);
              built.current = draft.name;
            },
          }}
          exercises={exercises}
          today={today}
          onClose={() => setStep('choose')}
          onSaved={() => onAdded(built.current || 'The workout')}
        />
      )}
    </>
  );
}
