/**
 * TrainingLibraryPanel - the coach's library: Programs, Workouts and
 * Exercises. Build once, reuse for every client. Programs can be assigned
 * straight from here. Coaches see the shared library; they can change what
 * they made and save their own copy of anything else.
 * Full screen by default; `inline` draws it inside a page (the Admin page's
 * Library tab). The builders and sheets open full screen either way.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import ProgramBuilder from '@/components/training/admin/ProgramBuilder';
import ExerciseFormSheet from '@/components/training/admin/ExerciseFormSheet';
import AssignSheet, { type ClientOption } from '@/components/training/admin/AssignSheet';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import { appToday, formatYMD } from '@/utils/date';
import type { BodyPart, Exercise, Program, Workout } from '@/types/training';
import { BODY_PARTS, cardioSummary, dayShort, KIND_LABELS, plural, programSummary, trainingErrorMessage } from '@/utils/training';
import { daysPhrase } from '@/utils/client-program';
import Portal from '../Portal';

type Tab = 'programs' | 'workouts' | 'exercises';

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

export default function TrainingLibraryPanel({ role, viewerId, clients, onClose, onAssigned, inline = false }: TrainingLibraryPanelProps) {
  const today = appToday();
  const [tab, setTab] = useState<Tab>('programs');
  const [exercises, setExercises] = useState<Exercise[] | null>(null);
  const [workouts, setWorkouts] = useState<Workout[] | null>(null);
  const [programs, setPrograms] = useState<Program[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [part, setPart] = useState<BodyPart | 'All'>('All');
  const [workoutEdit, setWorkoutEdit] = useState<{ workout: Workout | null } | null>(null);
  const [programEdit, setProgramEdit] = useState<{ program: Program | null } | null>(null);
  const [exerciseEdit, setExerciseEdit] = useState<{ exercise: Exercise | null } | null>(null);
  const [assignFor, setAssignFor] = useState<Program | null>(null);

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

  const newLabel = tab === 'programs' ? 'New program' : tab === 'workouts' ? 'New workout' : 'New exercise';
  const onNew = () => {
    if (tab === 'programs') setProgramEdit({ program: null });
    else if (tab === 'workouts') setWorkoutEdit({ workout: null });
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
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <SegmentedControl
                options={[
                  { value: 'programs', label: 'Programs' },
                  { value: 'workouts', label: 'Workouts' },
                  { value: 'exercises', label: 'Exercises' },
                ]}
                value={tab}
                onChange={(v) => setTab(v as Tab)}
              />
              <Button size="sm" onClick={onNew} aria-label={newLabel}>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span className="hidden sm:inline">{newLabel}</span>
                <span className="sm:hidden">New</span>
              </Button>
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
                    <Button size="sm" variant="text" onClick={() => setAssignFor(program)} disabled={clients.length === 0}>
                      Assign to a client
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
                <button
                  key={workout.id}
                  onClick={() => setWorkoutEdit({ workout })}
                  className="w-full text-left bg-paper-raised rounded-card border border-line p-4 hover:bg-paper-inset/60 active:bg-paper-inset transition duration-150 animate-entry-in"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[15px] font-medium text-ink break-words">{workout.name}</div>
                      <div className="text-xs text-ink-muted mt-0.5 tabular-nums">{workoutLine(workout.blocks)}</div>
                      <div className="text-xs text-ink-soft mt-1 line-clamp-1">{workout.blocks.map((b) => b.name).join(' · ')}</div>
                      {!mine(workout.created_by) && <p className="text-[11px] text-ink-faint mt-1">Made by another coach</p>}
                    </div>
                    <svg className="w-4 h-4 text-ink-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </div>
                </button>
              ))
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
                      className={`shrink-0 min-h-[32px] px-3 rounded-full text-xs font-medium border transition-colors duration-150 ${
                        part === p ? 'border-ink text-ink shadow-[inset_0_0_0_0.5px_#141414]' : 'border-line text-ink-muted hover:text-ink hover:border-line-strong'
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
                            <span className="shrink-0 rounded-full bg-paper-inset border border-line px-2 py-0.5 text-[10px] font-semibold text-ink-soft">Custom</span>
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

        <AssignSheet
          open={!!assignFor}
          today={today}
          clients={clients}
          program={assignFor}
          onClose={() => setAssignFor(null)}
          onDone={({ client, name }) => {
            setAssignFor(null);
            toast.success(`${name} is on ${client.name}'s calendar`);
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
