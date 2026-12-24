/**
 * TrainingLibraryPanel - the coach's library: Programs, Workouts, Habits and
 * Exercises. Build once, reuse for every client: "Add to a client" on a
 * program, workout or habit opens the Add sheet with it. Coaches see the
 * shared library; they can change what they made and save their own copy of
 * anything else.
 * Full screen by default; `inline` draws it inside a page (the Admin page's
 * Library tab). The builders and sheets open full screen either way.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import ProgramBuilder from '@/components/training/admin/ProgramBuilder';
import ExerciseFormSheet from '@/components/training/admin/ExerciseFormSheet';
import AddSheet, { type AddPreset, type ClientOption } from '@/components/training/admin/AddSheet';
import { DialogFrame, ErrorLine, PillButton, TextBox, TextButton } from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import { appToday, formatYMD } from '@/utils/date';
import type { BodyPart, Exercise, LibraryHabit, Program, Workout } from '@/types/training';
import { BODY_PARTS, cardioSummary, dayShort, KIND_LABELS, nameTakenProblem, plural, programSummary, trainingErrorMessage } from '@/utils/training';
import { daysPhrase } from '@/utils/client-program';
import Portal from '../Portal';

type Tab = 'programs' | 'workouts' | 'habits' | 'exercises';

interface TrainingLibraryPanelProps {
  role: 'admin' | 'coach';
  viewerId: string;
  clients: ClientOption[];
  /** Full screen only: the Close button */
  onClose?: () => void;
  /** Something was assigned (refresh the weekly grid) */
  onAssigned?: () => void;
  /** Draw inside the page instead of full screen */
  inline?: boolean;
}

type KeptLibrary = { exercises: Exercise[]; workouts: Workout[]; programs: Program[] };

export default function TrainingLibraryPanel({ role, viewerId, clients, onClose, onAssigned, inline = false }: TrainingLibraryPanelProps) {
  const today = appToday();
  const [tab, setTab] = useState<Tab>('programs');
  // Last time's library shows at once; the fresh one replaces it
  const [kept] = useState(() => getCached<KeptLibrary>(CACHE_KEYS.trainingLibrary));
  const [exercises, setExercises] = useState<Exercise[] | null>(kept?.exercises ?? null);
  const [workouts, setWorkouts] = useState<Workout[] | null>(kept?.workouts ?? null);
  const [programs, setPrograms] = useState<Program[] | null>(kept?.programs ?? null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [part, setPart] = useState<BodyPart | 'All'>('All');
  const [workoutEdit, setWorkoutEdit] = useState<{ workout: Workout | null } | null>(null);
  const [programEdit, setProgramEdit] = useState<{ program: Program | null } | null>(null);
  const [exerciseEdit, setExerciseEdit] = useState<{ exercise: Exercise | null } | null>(null);
  const [habits, setHabits] = useState<LibraryHabit[] | null>(() => getCached<LibraryHabit[]>(CACHE_KEYS.libraryHabits));
  const [habitsError, setHabitsError] = useState<string | null>(null);
  const [habitsAttempt, setHabitsAttempt] = useState(0);
  const [habitEdit, setHabitEdit] = useState<{ habit: LibraryHabit | null } | null>(null);
  const [addFor, setAddFor] = useState<AddPreset | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [e, w, p] = await Promise.all([db.training.listExercises(), db.training.listWorkouts(), db.training.listPrograms()]);
      setExercises(e);
      setWorkouts(w);
      setPrograms(p);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't load the library."));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Habits load on their own, so a problem there leaves the rest of the library working
  useEffect(() => {
    let live = true;
    setHabitsError(null);
    db.training
      .listHabits()
      .then((list) => live && setHabits(list))
      .catch((err) => live && setHabitsError(trainingErrorMessage(err, "Couldn't load your habits.")));
    return () => {
      live = false;
    };
  }, [habitsAttempt]);

  // Keep the copy in step, edits made here included
  useEffect(() => {
    if (exercises && workouts && programs) setCached(CACHE_KEYS.trainingLibrary, { exercises, workouts, programs });
  }, [exercises, workouts, programs]);
  useEffect(() => {
    if (habits) setCached(CACHE_KEYS.libraryHabits, habits);
  }, [habits]);

  const mine = (createdBy: string | null) => role === 'admin' || createdBy === viewerId;

  // A list that never loaded stays unloaded: the builders keep their own full
  // copy, and replacing it with one item would hide everything else
  const upsert = <T extends { id: string; name: string }>(list: T[] | null, item: T) =>
    list ? [...list.filter((x) => x.id !== item.id), item].sort((a, b) => a.name.localeCompare(b.name)) : list;

  const filteredExercises = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (exercises ?? []).filter(
      (e) => (part === 'All' || e.body_part === part) && (!q || e.name.toLowerCase().includes(q) || (e.equipment ?? '').toLowerCase().includes(q))
    );
  }, [exercises, query, part]);

  const grouped = useMemo(() => {
    const groups = new Map<string, Exercise[]>();
    for (const e of filteredExercises) {
      const list = groups.get(e.body_part) ?? [];
      list.push(e);
      groups.set(e.body_part, list);
    }
    return BODY_PARTS.filter((b) => groups.has(b)).map((b) => ({ part: b, items: groups.get(b)! }));
  }, [filteredExercises]);

  const counts = exercises && workouts && programs
    ? `${plural(exercises.length, 'exercise')} · ${plural(workouts.length, 'workout')} · ${plural(programs.length, 'program')}`
    : null;

  const newLabel = tab === 'programs' ? 'New program' : tab === 'workouts' ? 'New workout' : tab === 'habits' ? 'New habit' : 'New exercise';
  const onNew = () => {
    if (tab === 'programs') setProgramEdit({ program: null });
    else if (tab === 'workouts') setWorkoutEdit({ workout: null });
    else if (tab === 'habits') setHabitEdit({ habit: null });
    else setExerciseEdit({ exercise: null });
  };

  const content = (
    <>
        {/* Header (sticky when full screen) */}
        <div className={inline ? 'mb-1' : 'sticky top-0 z-10 px-4 py-3 bg-paper/85 backdrop-blur-md border-b border-line/70'}>
          <div className={inline ? '' : 'max-w-3xl mx-auto'}>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Training library</h2>
                <p className="text-[11px] text-ink-muted truncate tabular-nums">{counts ?? 'Loading…'}</p>
              </div>
              {!inline && onClose && (
                <Button variant="secondary" size="sm" onClick={onClose}>
                  Close
                </Button>
              )}
              {/* On a phone the four tabs fill the row, so New sits up here */}
              {(inline || !onClose) && (
                <span className="sm:hidden shrink-0">
                  <Button size="sm" onClick={onNew} aria-label={newLabel}>
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                    </svg>
                    New
                  </Button>
                </span>
              )}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <SegmentedControl
                options={[
                  { value: 'programs', label: 'Programs' },
                  { value: 'workouts', label: 'Workouts' },
                  { value: 'habits', label: 'Habits' },
                  { value: 'exercises', label: 'Exercises' },
                ]}
                value={tab}
                onChange={(v) => setTab(v as Tab)}
              />
              <span className={inline || !onClose ? 'hidden sm:inline shrink-0' : 'shrink-0'}>
                <Button size="sm" onClick={onNew} aria-label={newLabel}>
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  <span className="hidden sm:inline">{newLabel}</span>
                  <span className="sm:hidden">New</span>
                </Button>
              </span>
            </div>
          </div>
        </div>

        <div className={inline ? 'py-3 space-y-3 pb-12' : 'max-w-3xl mx-auto px-4 py-4 space-y-3 pb-12'}>
          {error ? (
            <div className="text-center py-16">
              <p className="text-sm text-ink">{error}</p>
              <Button variant="secondary" size="sm" className="mt-3" onClick={load}>
                Try again
              </Button>
            </div>
          ) : tab === 'programs' ? (
            programs === null ? (
              <ListSkeleton />
            ) : programs.length === 0 ? (
              <Empty
                title="No programs yet"
                body="A program is a weekly layout: pick the training days, a workout for each, and how many weeks. Then assign it to any client."
                action="Build a program"
                onAction={() => setProgramEdit({ program: null })}
              />
            ) : (
              programs.map((program) => (
                <div key={program.id} className="bg-paper-raised rounded-card border border-line animate-entry-in">
                  <button
                    onClick={() => setProgramEdit({ program })}
                    className="w-full text-left px-4 pt-4 pb-3 hover:bg-paper-inset/60 rounded-t-card transition duration-150"
                  >
                    <div className="text-[15px] font-medium text-ink break-words">{program.name}</div>
                    <div className="text-xs text-ink-muted mt-0.5 tabular-nums">{programSummary(program.content)}</div>
                    {cardioSummary(program.content) && <div className="text-xs text-ink-muted tabular-nums">{cardioSummary(program.content)}</div>}
                    {(program.content.habits ?? []).length > 0 && (
                      <div className="text-xs text-ink-muted">
                        Habits: {(program.content.habits ?? []).map((h) => `${h.name} ${daysPhrase(h.days)}`).join(' · ')}
                      </div>
                    )}
                    {program.notes && <p className="text-xs text-ink-soft mt-1.5 line-clamp-2">{program.notes}</p>}
                    {!mine(program.created_by) && <p className="text-[11px] text-ink-faint mt-1">Made by another coach</p>}
                  </button>
                  <div className="flex items-center justify-between gap-2 border-t border-line-divider px-4">
                    <span className="text-[11px] text-ink-muted">Updated {dayShort(formatYMD(new Date(program.updated_at)))}</span>
                    <Button size="sm" variant="text" onClick={() => setAddFor({ kind: 'program', program })} disabled={clients.length === 0}>
                      Add to a client
                    </Button>
                  </div>
                </div>
              ))
            )
          ) : tab === 'workouts' ? (
            workouts === null ? (
              <ListSkeleton />
            ) : workouts.length === 0 ? (
              <Empty
                title="No workouts yet"
                body="A workout is a list of exercises with sets, reps, kg and tempo. Save it once and use it in any program."
                action="Build a workout"
                onAction={() => setWorkoutEdit({ workout: null })}
              />
            ) : (
              workouts.map((workout) => (
                <div key={workout.id} className="bg-paper-raised rounded-card border border-line animate-entry-in">
                  <button
                    onClick={() => setWorkoutEdit({ workout })}
                    className="w-full text-left px-4 pt-4 pb-3 hover:bg-paper-inset/60 rounded-t-card transition duration-150"
                  >
                    <div className="text-[15px] font-medium text-ink break-words">{workout.name}</div>
                    <div className="text-xs text-ink-muted mt-0.5 tabular-nums">{workoutLine(workout.blocks)}</div>
                    <div className="text-xs text-ink-soft mt-1 line-clamp-1">{workout.blocks.map((b) => b.name).join(' · ')}</div>
                    {!mine(workout.created_by) && <p className="text-[11px] text-ink-faint mt-1">Made by another coach</p>}
                  </button>
                  <div className="flex items-center justify-end border-t border-line-divider px-4">
                    <Button size="sm" variant="text" onClick={() => setAddFor({ kind: 'workout', workout })} disabled={clients.length === 0}>
                      Add to a client
                    </Button>
                  </div>
                </div>
              ))
            )
          ) : tab === 'habits' ? (
            habitsError ? (
              <div className="text-center py-16">
                <p className="text-sm text-ink">{habitsError}</p>
                <Button variant="secondary" size="sm" className="mt-3" onClick={() => setHabitsAttempt((n) => n + 1)}>
                  Try again
                </Button>
              </div>
            ) : habits === null ? (
              <ListSkeleton />
            ) : habits.length === 0 ? (
              <Empty title="No habits yet" body="A habit is a few words and a tick box, like 10,000 steps." action="New habit" onAction={() => setHabitEdit({ habit: null })} />
            ) : (
              <div className="bg-paper-raised rounded-card border border-line divide-y divide-line-divider overflow-hidden animate-entry-in">
                {habits.map((habit) => (
                  <div key={habit.id} className="flex items-center gap-2 pr-2">
                    <button
                      onClick={() => setHabitEdit({ habit })}
                      className="flex-1 min-w-0 text-left px-4 py-3 hover:bg-paper-inset/60 active:bg-paper-inset transition duration-150"
                    >
                      <span className="block text-sm font-medium text-ink break-words">{habit.name}</span>
                      {!mine(habit.created_by) && <span className="block text-[11px] text-ink-faint">Made by another coach</span>}
                    </button>
                    <Button size="sm" variant="text" onClick={() => setAddFor({ kind: 'habit', habit })} disabled={clients.length === 0}>
                      Add to a client
                    </Button>
                  </div>
                ))}
              </div>
            )
          ) : (
            <>
              <div className="space-y-2">
                <div className="relative">
                  <svg className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-faint" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-4.35-4.35M11 18a7 7 0 100-14 7 7 0 000 14z" />
                  </svg>
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search exercises"
                    className="w-full pl-9 pr-3 py-2.5 text-base border border-line-strong rounded-ctrl bg-paper-raised text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-ink-muted"
                  />
                </div>
                <div className="flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
                  {(['All', ...BODY_PARTS] as const).map((p) => (
                    <button
                      key={p}
                      onClick={() => setPart(p)}
                      className={`shrink-0 min-h-[32px] px-3 rounded-pill text-xs font-medium border transition-colors duration-150 ${
                        part === p ? 'border-ink text-ink shadow-[inset_0_0_0_0.5px_rgb(var(--c-ink))]' : 'border-line text-ink-muted hover:text-ink hover:border-line-strong'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
              {exercises === null ? (
                <ListSkeleton />
              ) : grouped.length === 0 ? (
                <Empty
                  title="Nothing matches"
                  body="Check the spelling, or add it as your own exercise."
                  action={query.trim() ? `Create "${query.trim()}"` : 'New exercise'}
                  onAction={() => setExerciseEdit({ exercise: null })}
                />
              ) : (
                grouped.map((group) => (
                  <div key={group.part}>
                    <div className="text-[13px] font-semibold text-ink px-1 mb-1.5 mt-2">
                      {group.part} <span className="font-normal text-ink-muted tabular-nums">· {group.items.length}</span>
                    </div>
                    <div className="bg-paper-raised rounded-card border border-line divide-y divide-line-divider overflow-hidden">
                      {group.items.map((exercise) => (
                        <button
                          key={exercise.id}
                          onClick={() => setExerciseEdit({ exercise })}
                          className="w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-paper-inset active:bg-paper-deep transition duration-150"
                        >
                          <span className="min-w-0">
                            <span className="block text-sm font-medium text-ink break-words">{exercise.name}</span>
                            <span className="block text-xs text-ink-muted">
                              {exercise.equipment ? `${exercise.equipment} · ` : ''}
                              {KIND_LABELS[exercise.kind]}
                            </span>
                          </span>
                          {!exercise.is_builtin && (
                            <span className="shrink-0 rounded-pill bg-paper-inset border border-line px-2 py-0.5 text-[10px] font-semibold text-ink-soft">Custom</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>

        {workoutEdit && (
          <WorkoutBuilder
            target={{ kind: 'template', workout: workoutEdit.workout, canEdit: !workoutEdit.workout || mine(workoutEdit.workout.created_by) }}
            takenNames={(workouts ?? [])
              .filter((w) => mine(w.created_by) && (w.id !== workoutEdit.workout?.id || !mine(workoutEdit.workout.created_by)))
              .map((w) => w.name)}
            exercises={exercises}
            today={today}
            onClose={() => setWorkoutEdit(null)}
            onSaved={(saved) => {
              if (saved) setWorkouts((prev) => upsert(prev, saved));
              setWorkoutEdit(null);
            }}
            onArchived={(id) => {
              setWorkouts((prev) => (prev ?? []).filter((w) => w.id !== id));
              setWorkoutEdit(null);
            }}
            onExerciseCreated={(e) => setExercises((prev) => upsert(prev, e))}
          />
        )}

        {programEdit && (
          <ProgramBuilder
            program={programEdit.program}
            canEdit={!programEdit.program || mine(programEdit.program.created_by)}
            takenNames={(programs ?? [])
              .filter((p) => mine(p.created_by) && (p.id !== programEdit.program?.id || !mine(programEdit.program.created_by)))
              .map((p) => p.name)}
            workouts={workouts}
            exercises={exercises}
            today={today}
            onClose={() => setProgramEdit(null)}
            onSaved={(saved) => {
              setPrograms((prev) => upsert(prev, saved));
              setProgramEdit(null);
            }}
            onArchived={(id) => {
              setPrograms((prev) => (prev ?? []).filter((p) => p.id !== id));
              setProgramEdit(null);
            }}
            onWorkoutCreated={(w) => setWorkouts((prev) => upsert(prev, w))}
            canEditWorkout={(w) => mine(w.created_by)}
            onExerciseCreated={(e) => setExercises((prev) => upsert(prev, e))}
          />
        )}

        <ExerciseFormSheet
          open={!!exerciseEdit}
          exercise={exerciseEdit?.exercise ?? null}
          initialName={exerciseEdit && !exerciseEdit.exercise ? query.trim() : ''}
          canEdit={!exerciseEdit?.exercise || (role === 'admin' ? true : !exerciseEdit.exercise.is_builtin && exerciseEdit.exercise.created_by === viewerId)}
          onClose={() => setExerciseEdit(null)}
          onSaved={(saved) => {
            setExercises((prev) => upsert(prev, saved));
            toast.success(exerciseEdit?.exercise ? 'Exercise saved' : `${saved.name} added to the library`);
            setExerciseEdit(null);
          }}
          onArchived={(id) => {
            setExercises((prev) => (prev ?? []).filter((e) => e.id !== id));
            toast.success('Exercise retired');
            setExerciseEdit(null);
          }}
        />

        <HabitDialog
          open={!!habitEdit}
          habit={habitEdit?.habit ?? null}
          canEdit={!habitEdit?.habit || mine(habitEdit.habit.created_by)}
          otherNames={(habits ?? []).filter((h) => mine(h.created_by) && h.id !== habitEdit?.habit?.id).map((h) => h.name)}
          onClose={() => setHabitEdit(null)}
          onSaved={(saved) => {
            setHabits((prev) => upsert(prev, saved));
            toast.success(habitEdit?.habit ? 'Habit saved' : `${saved.name} added to the library`);
            setHabitEdit(null);
          }}
          onArchived={(id) => {
            setHabits((prev) => (prev ?? []).filter((h) => h.id !== id));
            toast.success('Habit retired');
            setHabitEdit(null);
          }}
        />
        <AddSheet
          open={!!addFor}
          today={today}
          clients={clients}
          preset={addFor}
          onClose={() => setAddFor(null)}
          onDone={({ message }) => {
            setAddFor(null);
            toast.success(message);
            onAssigned?.();
          }}
        />
    </>
  );

  if (inline) return <div className="max-w-3xl">{content}</div>;

  return (
    <Portal>
      <div className="fixed inset-0 z-[60] bg-paper overflow-y-auto" role="dialog" aria-modal="true" aria-label="Training library">
        {content}
      </div>
    </Portal>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-20 w-full rounded-card" />
      <Skeleton className="h-20 w-full rounded-card" />
      <Skeleton className="h-20 w-full rounded-card" />
    </div>
  );
}

function Empty({ title, body, action, onAction }: { title: string; body: string; action: string; onAction: () => void }) {
  return (
    <div className="text-center py-16 animate-fade-in">
      <p className="text-sm font-medium text-ink">{title}</p>
      <p className="text-xs text-ink-muted mt-1 max-w-xs mx-auto">{body}</p>
      <Button variant="text" className="mt-3" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

/** A library habit is just its name: add one, rename it, or retire it */
function HabitDialog({
  open,
  habit,
  canEdit,
  otherNames,
  onClose,
  onSaved,
  onArchived,
}: {
  open: boolean;
  habit: LibraryHabit | null;
  canEdit: boolean;
  /** The other habits' names: this one can't reuse one */
  otherNames: string[];
  onClose: () => void;
  onSaved: (habit: LibraryHabit) => void;
  onArchived: (id: string) => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(habit?.name ?? '');
    setBusy(false);
    setError(null);
  }, [open, habit]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save. Try again."));
      setBusy(false);
    }
  };

  const save = () => {
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) return setError('Give the habit a name.');
    if (clean.length > 60) return setError('Habit names can be up to 60 characters.');
    const taken = nameTakenProblem('habit', clean, otherNames);
    if (taken) return setError(taken);
    run(async () => onSaved(habit ? await db.training.renameHabit(habit.id, clean) : await db.training.createHabit(clean)));
  };

  return (
    <DialogFrame
      open={open}
      title={habit ? 'Habit' : 'New habit'}
      onClose={onClose}
      busy={busy}
      width={460}
      footer={
        <>
          {habit && canEdit && (
            <TextButton onPress={() => run(async () => (await db.training.archiveHabit(habit.id), onArchived(habit.id)))} disabled={busy} className="mr-auto !text-danger">
              Retire
            </TextButton>
          )}
          <TextButton onPress={onClose} disabled={busy}>
            {canEdit ? 'Cancel' : 'Close'}
          </TextButton>
          {canEdit && (
            <PillButton onPress={save} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </PillButton>
          )}
        </>
      }
    >
      <form
        className="space-y-2 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (canEdit) save();
        }}
      >
        <TextBox
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          maxLength={60}
          placeholder="e.g. 10,000 steps"
          aria-label="Habit name"
          autoFocus
          disabled={busy || !canEdit}
          className="w-full !h-[42px] md:!text-[15px]"
        />
        <ErrorLine>{error}</ErrorLine>
      </form>
    </DialogFrame>
  );
}
