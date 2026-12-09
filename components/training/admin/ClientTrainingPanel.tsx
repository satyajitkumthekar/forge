/**
 * ClientTrainingPanel - everything about one client's training, full
 * screen: Program (current, upcoming, past; assign, replace, end), Calendar
 * (week by week: open any workout to see the sets, change an upcoming one,
 * move, delete or add one) and Progress (the same view the client has).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import WeekSelector from '@/components/admin/WeekSelector';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import Sheet from '@/components/training/Sheet';
import StatePill from '@/components/training/StatePill';
import MoveSheet from '@/components/training/MoveSheet';
import ProgressView from '@/components/training/ProgressView';
import SessionSetsList from '@/components/training/SessionSetsList';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import AssignSheet from '@/components/training/admin/AssignSheet';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import { appToday } from '@/utils/date';
import type { ClientProgram, TrainingRange, TrainingSession, Workout } from '@/types/training';
import Portal from '../Portal';
import {
  addDays,
  cardioSummary,
  cardioTargetOn,
  dayShort,
  isLiveProgram,
  plural,
  programOn,
  programSummary,
  sessionState,
  totalSets,
  trainingErrorMessage,
  weekDates,
  weekOfLabel,
  weekRangeLabel,
  weekStartOf,
  WEEKDAY_SHORT,
} from '@/utils/training';

type Tab = 'program' | 'calendar' | 'progress';

interface ClientTrainingPanelProps {
  userId: string;
  email: string;
  fullName: string | null;
  onClose: () => void;
  /** Something changed that the weekly grid shows */
  onChanged?: () => void;
}

export default function ClientTrainingPanel({ userId, email, fullName, onClose, onChanged }: ClientTrainingPanelProps) {
  const today = appToday();
  const displayName = fullName?.split(' ')[0] || email.split('@')[0];
  const client = useMemo(() => ({ id: userId, name: fullName || email }), [userId, fullName, email]);

  const [tab, setTab] = useState<Tab>('calendar');
  const [weekStart, setWeekStart] = useState(() => weekStartOf(today));
  // The last load and the week it was for: programs don't depend on the week,
  // but the calendar only shows days from the week it loaded
  const [loaded, setLoaded] = useState<{ week: string; data: TrainingRange } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [ending, setEnding] = useState<{ program: ClientProgram; removes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [openSession, setOpenSession] = useState<TrainingSession | null>(null);
  const [editing, setEditing] = useState<TrainingSession | null>(null);
  const [moving, setMoving] = useState<TrainingSession | null>(null);
  const [deleting, setDeleting] = useState<TrainingSession | null>(null);
  const [addingOn, setAddingOn] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const latest = useRef(0);

  const load = useCallback(
    async (start: string) => {
      const request = ++latest.current;
      setError(null);
      try {
        const data = await db.training.getRange(userId, start, addDays(start, 6));
        if (request === latest.current) setLoaded({ week: start, data });
      } catch (err) {
        if (request === latest.current) setError(trainingErrorMessage(err, "Couldn't load this client's training."));
      }
    },
    [userId]
  );

  useEffect(() => {
    load(weekStart);
  }, [load, weekStart, reloadKey]);

  /** Reload the week on screen and let the Admin page refresh its markers */
  const changed = () => {
    setReloadKey((k) => k + 1);
    onChanged?.();
  };

  const range = loaded?.data ?? null;
  const weekRange = loaded && loaded.week === weekStart ? loaded.data : null;
  const programs = range?.programs ?? [];
  const current = programOn(programs, today);
  const upcoming = programs.filter((p) => isLiveProgram(p) && p.start_date > today).sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  const past = programs
    .filter((p) => p.id !== current?.id && !upcoming.some((u) => u.id === p.id))
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1));

  const askEnd = async (program: ClientProgram) => {
    setBusy(true);
    try {
      const { removes } = await db.training.endProgramPreview(program.id, today);
      setEnding({ program, removes });
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't check that program. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const end = async () => {
    if (!ending) return;
    const { program } = ending;
    setEnding(null);
    setBusy(true);
    try {
      const result = await db.training.endProgram(program.id, today);
      toast.success(result.deleted ? `${program.name} cancelled` : `${program.name} ended`);
      changed();
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't end the program. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const restore = async (session: TrainingSession) => {
    setBusy(true);
    try {
      await db.training.restoreSession(session.id);
      toast.success(`${session.name} is back on the calendar`);
      setOpenSession(null);
      changed();
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't restore it. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    const session = deleting;
    setDeleting(null);
    setBusy(true);
    try {
      await db.training.deleteSession(session.id);
      toast.success(`${session.name} deleted from ${dayShort(session.session_date)}`);
      setOpenSession(null);
      changed();
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't delete it. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const marked = useMemo(
    () => new Set((weekRange?.sessions ?? []).filter((s) => s.status !== 'removed').map((s) => s.session_date)),
    [weekRange]
  );

  return (
    <Portal>
      <div className="fixed inset-0 z-[60] bg-paper overflow-y-auto" role="dialog" aria-modal="true" aria-label={`Training for ${client.name}`}>
        <div className="sticky top-0 z-10 px-4 py-3 bg-paper/85 backdrop-blur-md border-b border-line/70">
          <div className="max-w-3xl mx-auto">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold tracking-tight text-ink">Training</h2>
                <p className="text-[11px] text-ink-muted truncate">{fullName ? `${fullName} · ${email}` : email}</p>
              </div>
              <Button variant="secondary" size="sm" onClick={onClose}>
                Close
              </Button>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 flex-wrap">
              <SegmentedControl
                options={[
                  { value: 'program', label: 'Program' },
                  { value: 'calendar', label: 'Calendar' },
                  { value: 'progress', label: 'Progress' },
                ]}
                value={tab}
                onChange={(v) => setTab(v as Tab)}
              />
              {current ? (
                <span className="text-xs text-ink-muted truncate">
                  {current.name} · {weekOfLabel(current, today)}
                </span>
              ) : upcoming[0] ? (
                <span className="text-xs text-ink-muted truncate">
                  {upcoming[0].name} starts {dayShort(upcoming[0].start_date)}
                </span>
              ) : range ? (
                <span className="text-xs text-ink-muted">No program</span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="max-w-3xl mx-auto px-4 py-4 space-y-3 pb-12">
          {error && (
            <div className="rounded-card border border-danger/20 bg-danger-soft px-4 py-3 flex items-center justify-between gap-3">
              <span className="text-sm text-danger">{error}</span>
              <Button size="sm" variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>
                Try again
              </Button>
            </div>
          )}

          {tab === 'program' &&
            (!range ? (
              <div className="space-y-3">
                <Skeleton className="h-36 w-full rounded-card" />
                <Skeleton className="h-16 w-full rounded-card" />
              </div>
            ) : (
              <div className="space-y-3 animate-fade-in">
                {current && (
                  <ProgramCard
                    label="Current program"
                    program={current}
                    detail={
                      current.end_date === today
                        ? `${weekOfLabel(current, today)} · ends today`
                        : `${weekOfLabel(current, today)} · ${dayShort(current.start_date)} to ${dayShort(current.end_date, true)}`
                    }
                    action={
                      current.end_date === today ? null : (
                        <Button size="sm" variant="secondary" onClick={() => askEnd(current)} disabled={busy}>
                          End program
                        </Button>
                      )
                    }
                  />
                )}
                {upcoming.map((program) => (
                  <ProgramCard
                    key={program.id}
                    label="Upcoming"
                    program={program}
                    detail={`Starts ${dayShort(program.start_date, true)} · ends ${dayShort(program.end_date, true)}`}
                    action={
                      <Button size="sm" variant="secondary" onClick={() => askEnd(program)} disabled={busy}>
                        Cancel program
                      </Button>
                    }
                  />
                ))}
                {!current && upcoming.length === 0 && (
                  <div className="text-center py-10">
                    <p className="text-sm font-medium text-ink">No program right now</p>
                    <p className="text-xs text-ink-muted mt-1 max-w-xs mx-auto">
                      Assign one and its workouts go straight onto {displayName}'s calendar. They'll see a Train tab next time they open the app.
                    </p>
                  </div>
                )}
                <Button fullWidth variant={current || upcoming.length ? 'secondary' : 'primary'} onClick={() => setAssignOpen(true)}>
                  {current || upcoming.length ? 'Assign a different program' : 'Assign a program'}
                </Button>
                {past.length > 0 && (
                  <div className="pt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted px-1 mb-1.5">Past programs</div>
                    <div className="bg-paper-raised rounded-card border border-line divide-y divide-line">
                      {past.map((program) => (
                        <div key={program.id} className="px-4 py-2.5 flex items-baseline justify-between gap-3">
                          <span className="text-sm text-ink break-words">{program.name}</span>
                          <span className="text-xs text-ink-muted tabular-nums shrink-0">
                            {isLiveProgram(program)
                              ? `${dayShort(program.start_date)} to ${dayShort(program.end_date, true)}`
                              : `Cancelled before ${dayShort(program.start_date, true)}`}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}

          {tab === 'calendar' && (
            <div className="space-y-3">
              <WeekSelector
                label={weekRangeLabel(weekStart)}
                isCurrentWeek={weekStart === weekStartOf(today)}
                onPrev={() => setWeekStart(addDays(weekStart, -7))}
                onNext={() => setWeekStart(addDays(weekStart, 7))}
                onGoToCurrent={() => setWeekStart(weekStartOf(today))}
                currentLabel="This week"
                allowFuture
              />
              {!weekRange ? (
                error ? null : (
                  <div className="space-y-2">
                    {Array.from({ length: 7 }, (_, i) => (
                      <Skeleton key={i} className="h-12 w-full rounded-ctrl" />
                    ))}
                  </div>
                )
              ) : (
                <div className="bg-paper-raised rounded-card border border-line shadow-card divide-y divide-line overflow-hidden animate-fade-in">
                  {weekDates(weekStart).map((day, i) => {
                    const sessions = weekRange.sessions.filter((s) => s.session_date === day);
                    const cardioTarget = cardioTargetOn(weekRange.programs, day);
                    const cardioLogged = weekRange.cardio.find((c) => c.log_date === day)?.minutes ?? null;
                    const isToday = day === today;
                    return (
                      <div key={day} className={`flex gap-3 px-3 py-3 ${isToday ? 'bg-paper-inset/60' : ''}`}>
                        <div className="w-11 shrink-0 text-center pt-0.5">
                          <div className={`text-[11px] font-semibold uppercase tracking-wider ${isToday ? 'text-ink' : 'text-ink-muted'}`}>{WEEKDAY_SHORT[i]}</div>
                          <div className={`mx-auto mt-0.5 h-7 w-7 rounded-full flex items-center justify-center text-sm tabular-nums ${isToday ? 'bg-ink text-white font-semibold' : 'text-ink-soft'}`}>
                            {Number(day.slice(8, 10))}
                          </div>
                        </div>
                        <div className="min-w-0 flex-1 space-y-1 py-0.5">
                          {sessions.map((session) => {
                            const state = sessionState(session, today);
                            const removed = state === 'removed';
                            return (
                              <button
                                key={session.id}
                                onClick={() => setOpenSession(session)}
                                className="w-full text-left flex items-center gap-2 flex-wrap min-h-[40px] rounded-ctrl -ml-1 px-1 hover:bg-paper-inset active:bg-paper-deep transition duration-150"
                              >
                                <span className={`text-sm font-medium break-words ${removed ? 'text-ink-faint line-through' : 'text-ink'}`}>{session.name}</span>
                                <StatePill state={state} label={removed ? (session.removed_by_client ? 'Removed by client' : 'Removed') : undefined} />
                                {session.sets.length > 0 && (
                                  <span className="text-xs text-ink-muted tabular-nums">
                                    {session.sets.length > totalSets(session.blocks)
                                      ? plural(session.sets.length, 'set')
                                      : `${session.sets.length} of ${totalSets(session.blocks)} sets`}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                          {(cardioTarget != null || cardioLogged != null) && (
                            <div className={`text-xs tabular-nums ${cardioLogged != null ? 'text-accent-700 font-medium' : 'text-ink-muted'}`}>
                              {cardioLogged != null
                                ? `Cardio ${cardioLogged} min ✓`
                                : `Cardio ${cardioTarget} min ${day < today ? 'not ticked' : 'planned'}`}
                            </div>
                          )}
                          {sessions.length === 0 && cardioTarget == null && cardioLogged == null && <div className="text-sm text-ink-faint pt-1.5">Rest</div>}
                        </div>
                        {day >= today && (
                          <button
                            onClick={() => setAddingOn(day)}
                            className="self-start min-w-[40px] min-h-[40px] flex items-center justify-center rounded-ctrl text-ink-muted hover:bg-paper-inset hover:text-ink active:bg-paper-deep transition duration-150"
                            aria-label={`Add a workout on ${dayShort(day)}`}
                            title="Add a workout"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                            </svg>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'progress' && <ProgressView userId={userId} today={today} who="coach" />}
        </div>

        {/* One workout: sets against targets, and what can be done with it */}
        <Sheet
          open={!!openSession}
          size="lg"
          title={openSession?.name ?? ''}
          subtitle={
            openSession
              ? `${dayShort(openSession.session_date, true)}${openSession.planned_date !== openSession.session_date ? ` · moved from ${dayShort(openSession.planned_date)}` : ''}`
              : undefined
          }
          onClose={() => setOpenSession(null)}
          footer={openSession ? <SessionActions session={openSession} busy={busy} onEdit={() => { setEditing(openSession); setOpenSession(null); }} onMove={() => { setMoving(openSession); setOpenSession(null); }} onDelete={() => setDeleting(openSession)} onRestore={() => restore(openSession)} /> : undefined}
        >
          {openSession && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                <StatePill state={sessionState(openSession, today)} label={openSession.status === 'removed' ? (openSession.removed_by_client ? 'Removed by client' : 'Removed') : undefined} />
                <span className="text-xs text-ink-muted tabular-nums">
                  {workoutLine(openSession.blocks)}
                  {openSession.sets.length > 0 ? ` · ${openSession.sets.length} ticked` : ''}
                </span>
              </div>
              {openSession.instructions && <p className="text-sm text-ink-soft whitespace-pre-line break-words">{openSession.instructions}</p>}
              <SessionSetsList session={openSession} />
            </div>
          )}
        </Sheet>

        {editing && (
          <WorkoutBuilder
            target={{ kind: 'session', session: editing, clientName: client.name }}
            today={today}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              changed();
            }}
          />
        )}

        <MoveSheet
          session={moving}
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

        <AddWorkoutSheet
          date={addingOn}
          userId={userId}
          today={today}
          clientName={displayName}
          onClose={() => setAddingOn(null)}
          onAdded={(name, date) => {
            setAddingOn(null);
            toast.success(`${name} added on ${dayShort(date)}`);
            changed();
          }}
        />

        <AssignSheet
          open={assignOpen}
          today={today}
          client={client}
          onClose={() => setAssignOpen(false)}
          onAssigned={(result, _client, program) => {
            setAssignOpen(false);
            toast.success(
              result.sessions > 0 && result.first_date
                ? `${program.name} assigned: ${plural(result.sessions, 'workout')} from ${dayShort(result.first_date)}`
                : `${program.name} assigned`
            );
            setTab('calendar');
            if (result.first_date) setWeekStart(weekStartOf(result.first_date > today ? result.first_date : today));
            changed();
          }}
        />

        <ConfirmDialog
          open={!!ending}
          title={ending ? (ending.program.start_date > today ? `Cancel ${ending.program.name}?` : `End ${ending.program.name} today?`) : ''}
          message={
            ending
              ? `${ending.removes > 0 ? `${plural(ending.removes, 'upcoming workout')} come${ending.removes === 1 ? 's' : ''} off ${displayName}'s calendar.` : 'Nothing upcoming is on the calendar.'} Done and started workouts stay in their history.`
              : undefined
          }
          confirmLabel={ending && ending.program.start_date > today ? 'Cancel program' : 'End program'}
          cancelLabel="Keep it"
          destructive
          onConfirm={end}
          onCancel={() => setEnding(null)}
        />

        <ConfirmDialog
          open={!!deleting}
          title={deleting ? `Delete ${deleting.name} on ${dayShort(deleting.session_date)}?` : ''}
          message={`It comes off ${displayName}'s calendar completely.`}
          confirmLabel="Delete"
          destructive
          onConfirm={remove}
          onCancel={() => setDeleting(null)}
        />
      </div>
    </Portal>
  );
}

function ProgramCard({ label, program, detail, action }: { label: string; program: ClientProgram; detail: string; action: React.ReactNode }) {
  const cardio = cardioSummary(program.content);
  return (
    <Card className="p-4 animate-entry-in">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">{label}</div>
      <div className="text-base font-semibold tracking-tight text-ink mt-1 break-words">{program.name}</div>
      <div className="text-xs text-ink-muted mt-0.5 tabular-nums">{detail}</div>
      <div className="text-xs text-ink-soft mt-2 tabular-nums">
        {programSummary(program.content)}
        {cardio ? ` · ${cardio}` : ''}
      </div>
      {program.notes && <p className="text-xs text-ink-soft mt-1.5 whitespace-pre-line break-words">{program.notes}</p>}
      {action && <div className="mt-3 flex justify-end">{action}</div>}
    </Card>
  );
}

function SessionActions({
  session,
  busy,
  onEdit,
  onMove,
  onDelete,
  onRestore,
}: {
  session: TrainingSession;
  busy: boolean;
  onEdit: () => void;
  onMove: () => void;
  onDelete: () => void;
  onRestore: () => void;
}) {
  const untouched = session.sets.length === 0;
  if (!untouched) {
    return <p className="text-xs text-ink-muted w-full text-center py-2">Logged sets keep this workout as it is.</p>;
  }
  if (session.status === 'removed') {
    return (
      <>
        <Button variant="secondary" className="flex-1" onClick={onDelete} disabled={busy}>
          Delete
        </Button>
        <Button className="flex-1" onClick={onRestore} disabled={busy}>
          Restore
        </Button>
      </>
    );
  }
  return (
    <>
      <Button variant="ghost" className="flex-1 text-danger" onClick={onDelete} disabled={busy}>
        Delete
      </Button>
      <Button variant="secondary" className="flex-1" onClick={onMove} disabled={busy}>
        Move
      </Button>
      <Button className="flex-1" onClick={onEdit} disabled={busy}>
        Edit
      </Button>
    </>
  );
}

function AddWorkoutSheet({
  date,
  userId,
  today,
  clientName,
  onClose,
  onAdded,
}: {
  date: string | null;
  userId: string;
  today: string;
  clientName: string;
  onClose: () => void;
  onAdded: (name: string, date: string) => void;
}) {
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!date) return;
    setError(null);
    setBusy(null);
    db.training
      .listWorkouts()
      .then(setWorkouts)
      .catch((err) => setError(trainingErrorMessage(err, "Couldn't load your workouts.")));
  }, [date]);

  const add = async (workout: Workout) => {
    if (!date) return;
    setBusy(workout.id);
    setError(null);
    try {
      await db.training.addSession(userId, date, workout.id, today);
      onAdded(workout.name, date);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't add it. Try again."));
      setBusy(null);
    }
  };

  return (
    <Sheet
      open={!!date}
      size="lg"
      title={date ? `Add a workout on ${dayShort(date)}` : ''}
      subtitle={`Adds one saved workout to ${clientName}'s calendar`}
      onClose={onClose}
      busy={!!busy}
    >
      {error && (
        <p className="text-xs text-danger mb-2" role="alert">
          {error}
        </p>
      )}
      {workouts === null ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full rounded-ctrl" />
          <Skeleton className="h-12 w-full rounded-ctrl" />
        </div>
      ) : workouts.length === 0 ? (
        <p className="text-sm text-ink-muted py-6 text-center">No saved workouts yet. Build one in the Training library first.</p>
      ) : (
        <div className="divide-y divide-line">
          {workouts.map((workout) => (
            <button
              key={workout.id}
              onClick={() => add(workout)}
              disabled={!!busy}
              className="w-full text-left py-3 px-1 flex items-center justify-between gap-3 hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150 disabled:opacity-60"
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink break-words">{workout.name}</span>
                <span className="block text-xs text-ink-muted tabular-nums">{workoutLine(workout.blocks)}</span>
              </span>
              <span className="text-xs font-semibold text-ink shrink-0">{busy === workout.id ? 'Adding…' : 'Add'}</span>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}
