/**
 * ClientTrainingPanel - one client's training for the coach, full screen,
 * in three tabs:
 *
 *   Program   the program they're on (or the next one): where it stands,
 *             its schedule, cardio and habits, and its workouts (tap one to
 *             change it for every upcoming day). Edit program is the one
 *             black button; Rename, Save to library and End (or Cancel) sit
 *             in the ⋯ menu. Beside it: what comes after, notes for the
 *             client, and past programs to use again.
 *   Calendar  the month (MonthCalendar)
 *   Progress  the same view the client has (ProgressView)
 *
 * The program is the client's own copy, so nothing here touches the
 * library. Every change saves the whole program with the updated_at it was
 * loaded with, then reloads, so the next change starts from what's saved.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import Card from '@/components/ui/Card';
import OverflowMenu from '@/components/ui/OverflowMenu';
import { Skeleton } from '@/components/ui/Skeleton';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import ProgressView from '@/components/training/ProgressView';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import ProgramBuilder from '@/components/training/admin/ProgramBuilder';
import AssignSheet from '@/components/training/admin/AssignSheet';
import MonthCalendar from '@/components/training/admin/MonthCalendar';
import CopyFromClientSheet, { LibraryWorkoutSheet, LoadError } from '@/components/training/admin/CopyFromClientSheet';
import {
  ChevronLeft,
  ChevronRight,
  DialogFrame,
  ErrorLine,
  FieldLabel,
  ListRow,
  PillButton,
  PlusIcon,
  TextArea,
  TextBox,
  TextButton,
} from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import type { ClientProgramInput } from '@/lib/db-training';
import { toast } from '@/lib/toast';
import { appToday } from '@/utils/date';
import type { ClientProgram, ClientWorkout, SessionSummary, WorkoutDraft } from '@/types/training';
import Portal from '../Portal';
import { editableHabits, newUuid } from '@/utils/training-habits';
import {
  addDays,
  dayShort,
  isLiveProgram,
  LIMITS,
  nextProgram,
  plural,
  programOn,
  programWeeks,
  trainingErrorMessage,
  WEEKDAY_SHORT,
  weekOfLabel,
} from '@/utils/training';
import {
  changeSentence,
  copyAsDraft,
  dateSpan,
  daysPhrase,
  draftOf,
  phaseDaysLine,
  phasePlan,
  phaseTitle,
  programDoneSoFar,
  shortSpan,
  toComeByWorkout,
  workoutPhasesNote,
} from '@/utils/client-program';

type Tab = 'program' | 'calendar' | 'progress';

interface ClientTrainingPanelProps {
  userId: string;
  email: string;
  fullName: string | null;
  onClose: () => void;
  /** Something changed that the weekly grid shows */
  onChanged?: () => void;
}

type WorkoutEditor = { kind: 'edit'; workout: ClientWorkout } | { kind: 'new' };

export default function ClientTrainingPanel({ userId, email, fullName, onClose, onChanged }: ClientTrainingPanelProps) {
  const today = appToday();
  const firstName = fullName?.trim().split(' ')[0] || email.split('@')[0];
  const client = useMemo(() => ({ id: userId, name: fullName?.trim() || firstName }), [userId, fullName, firstName]);

  const [tab, setTab] = useState<Tab>('program');
  const [programs, setPrograms] = useState<ClientProgram[] | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [workouts, setWorkouts] = useState<{ programId: string; list: ClientWorkout[] } | null>(null);
  const [workoutsError, setWorkoutsError] = useState<string | null>(null);
  const [workoutsAttempt, setWorkoutsAttempt] = useState(0);

  const [editor, setEditor] = useState<{ programId: string | null; start?: string } | null>(null);
  const [workoutEditor, setWorkoutEditor] = useState<WorkoutEditor | null>(null);
  const [adding, setAdding] = useState(false);
  const [copyFrom, setCopyFrom] = useState<'library' | 'client' | null>(null);
  const [newProgram, setNewProgram] = useState<{ reuse: ClientProgram | null } | null>(null);
  const [naming, setNaming] = useState<'rename' | 'library' | null>(null);
  const [ending, setEnding] = useState<{ program: ClientProgram; removes: number } | null>(null);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    db.training
      .listClientPrograms(userId)
      .then(async (list) => {
        const kept = list.filter(isLiveProgram);
        let rows: SessionSummary[] = [];
        if (kept.length) {
          const from = kept.reduce((min, p) => (p.start_date < min ? p.start_date : min), kept[0].start_date);
          const last = kept.reduce((max, p) => (p.end_date > max ? p.end_date : max), kept[0].end_date);
          // Workouts can be moved up to two months past their program's end
          rows = await db.training.monthSessions(userId, from, addDays(last, 62));
        }
        if (!live) return;
        setPrograms(list);
        setSessions(rows);
      })
      .catch((err) => live && setError(trainingErrorMessage(err, "Couldn't load their training.")));
    return () => {
      live = false;
    };
  }, [userId, reloadKey]);

  /** Something was saved: load it all again (the next save starts from it) and tell the page */
  const changed = useCallback(() => {
    setReloadKey((k) => k + 1);
    onChanged?.();
  }, [onChanged]);

  const live = useMemo(() => (programs ?? []).filter(isLiveProgram), [programs]);
  const current = programOn(live, today);
  const upcoming = nextProgram(live, today);
  const focus = live.find((p) => p.id === focusId && p.end_date >= today) ?? current ?? upcoming ?? null;
  const after = focus ? nextProgram(live, focus.end_date) : null;
  const past = live.filter((p) => p.end_date < today).sort((a, b) => (a.end_date < b.end_date ? 1 : -1));
  const started = !!focus && focus.start_date <= today;

  const focusProgramId = focus?.id ?? null;
  useEffect(() => {
    if (!focusProgramId) return;
    let live = true;
    setWorkoutsError(null);
    db.training
      .listProgramWorkouts(focusProgramId)
      .then((list) => live && setWorkouts({ programId: focusProgramId, list }))
      .catch((err) => live && setWorkoutsError(trainingErrorMessage(err, "Couldn't load the program's workouts.")));
    return () => {
      live = false;
    };
  }, [focusProgramId, reloadKey, workoutsAttempt]);

  const focusWorkouts = workouts && workouts.programId === focusProgramId ? workouts.list : null;

  /** The program as saved, with a change: everything else goes back exactly as loaded */
  const inputFor = (program: ClientProgram, list: ClientWorkout[], patch: Partial<ClientProgramInput> = {}): ClientProgramInput => ({
    name: program.name,
    notes: program.notes,
    start: program.start_date,
    content: { phases: program.content.phases, cardio: program.content.cardio ?? null, habits: editableHabits(program.content.habits) },
    workouts: list.map(draftOf),
    ...patch,
  });

  const saveProgram = async (patch: Partial<ClientProgramInput>) => {
    if (!focus || !focusWorkouts) throw new Error('Still loading. Try again in a moment.');
    await db.training.updateClientProgram(focus.id, inputFor(focus, focusWorkouts, patch), focus.updated_at ?? '', today);
    changed();
  };

  const withWorkout = (draft: WorkoutDraft): WorkoutDraft[] => {
    const list = (focusWorkouts ?? []).map(draftOf);
    return list.some((d) => d.id === draft.id) ? list.map((d) => (d.id === draft.id ? draft : d)) : [...list, draft];
  };

  const addCopy = async (draft: WorkoutDraft) => {
    try {
      await saveProgram({ workouts: withWorkout(draft) });
      toast.success(`${draft.name} added to ${focus?.name ?? 'the program'}`);
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't add it. Try again."));
    }
  };

  const askEnd = async () => {
    if (!focus) return;
    try {
      const { removes } = await db.training.endProgramPreview(focus.id, today);
      setEnding({ program: focus, removes });
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't check that. Try again."));
    }
  };

  const end = async () => {
    const target = ending;
    if (!target) return;
    setEnding(null);
    const notStarted = target.program.start_date > today;
    try {
      await db.training.endProgram(target.program.id, today);
      toast.success(notStarted ? `${target.program.name} cancelled` : `${target.program.name} ended`);
      setFocusId(null);
      changed();
    } catch (err) {
      toast.error(trainingErrorMessage(err, notStarted ? "Couldn't cancel it. Try again." : "Couldn't end it. Try again."));
    }
  };

  const saveNotes = async () => {
    if (notesDraft == null) return;
    if (notesDraft.length > LIMITS.instructionsMax) {
      setNotesError('Notes can be up to 2,000 characters.');
      return;
    }
    setNotesBusy(true);
    setNotesError(null);
    try {
      await saveProgram({ notes: notesDraft.trim() || null });
      setNotesDraft(null);
      toast.success('Notes saved');
    } catch (err) {
      setNotesError(trainingErrorMessage(err, "Couldn't save the notes. Try again."));
    }
    setNotesBusy(false);
  };

  const menu = focus
    ? [
        { label: 'Rename', onPress: () => setNaming('rename') },
        { label: 'Save to library', onPress: () => setNaming('library') },
        { label: started ? 'End program' : 'Cancel program', onPress: askEnd, destructive: true },
      ]
    : [];

  return (
    <Portal>
      <div className="fixed inset-0 z-[60] bg-paper overflow-y-auto" role="dialog" aria-modal="true" aria-label={`Training for ${client.name}`}>
        <div className="max-w-[1200px] mx-auto px-4 md:px-6 py-[18px] pb-16">
          <div className="flex items-center gap-2" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to clients"
              className="w-10 h-10 -ml-2.5 shrink-0 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
            >
              <ChevronLeft />
            </button>
            <h1 className="text-xl font-semibold tracking-[-0.01em] text-ink truncate">{client.name}</h1>
            <span className="text-sm text-ink-muted shrink-0">Training</span>
          </div>

          <div className="mt-3 md:ml-[42px]">
            <SegmentedControl
              size="md"
              options={[
                { value: 'program', label: 'Program' },
                { value: 'calendar', label: 'Calendar' },
                { value: 'progress', label: 'Progress' },
              ]}
              value={tab}
              onChange={(v) => setTab(v as Tab)}
            />
          </div>

          <div className="mt-5 md:ml-[42px]">
            {error && (
              <Card className="p-5 mb-4">
                <LoadError message={error} onRetry={() => setReloadKey((k) => k + 1)} />
              </Card>
            )}

            {tab === 'program' &&
              (!programs ? (
                !error && (
                  <div className="flex flex-wrap gap-5 items-start" aria-label="Loading">
                    <Skeleton className="flex-[999_1_560px] h-[460px] rounded-card" />
                    <Skeleton className="flex-[1_1_300px] h-[300px] rounded-card" />
                  </div>
                )
              ) : (
                <div className="flex flex-wrap gap-5 items-start animate-fade-in">
                  {/* The program */}
                  {focus ? (
                    <Card className="flex-[999_1_560px] min-w-0 p-5 md:p-6">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <h2 className="text-xl font-semibold tracking-[-0.01em] text-ink break-words">{focus.name}</h2>
                          <p className="text-[13px] text-ink-soft tabular-nums mt-1">
                            {started ? currentMeta(focus, sessions, today) : `Starts ${dayShort(focus.start_date)} · ${plural(programWeeks(focus.content), 'week')} · ends ${dayShort(focus.end_date)}`}
                          </p>
                          <p className="text-xs text-ink-muted mt-0.5">{firstName}'s own copy. Changes here never touch your library.</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditor({ programId: focus.id })}
                            className="h-9 px-4 rounded-full bg-ink text-white text-[13px] font-medium hover:bg-ink-soft active:scale-[0.97] transition duration-150"
                          >
                            Edit program
                          </button>
                          <OverflowMenu items={menu} accessibilityLabel={`More for ${focus.name}`} className="!w-9 !h-9 bg-paper-inset hover:!bg-paper-deep" />
                        </div>
                      </div>
                      {focus.id !== current?.id && current && (
                        <button type="button" onClick={() => setFocusId(null)} className="mt-2 min-h-[36px] text-[13px] font-medium text-ink-soft hover:text-ink">
                          Back to {current.name}, the current program
                        </button>
                      )}

                      <ScheduleSection program={focus} workouts={focusWorkouts} today={today} />

                      <section className="mt-7">
                        <h3 className="text-[13px] font-semibold text-ink">Workouts in this program</h3>
                        {workoutsError ? (
                          <LoadError message={workoutsError} onRetry={() => setWorkoutsAttempt((n) => n + 1)} />
                        ) : !focusWorkouts ? (
                          <div className="mt-2 space-y-2">
                            <Skeleton className="h-12 w-full rounded-[10px]" />
                            <Skeleton className="h-12 w-full rounded-[10px]" />
                          </div>
                        ) : (
                          <>
                            {focusWorkouts.length === 0 ? (
                              <p className="mt-1 text-[13px] text-ink-muted">No workouts yet.</p>
                            ) : (
                              <WorkoutRows
                                program={focus}
                                workouts={focusWorkouts}
                                sessions={sessions}
                                today={today}
                                onOpen={(w) => setWorkoutEditor({ kind: 'edit', workout: w })}
                              />
                            )}
                            {adding ? (
                              <div className="flex items-center gap-x-5 flex-wrap min-h-[44px] animate-fade-in">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdding(false);
                                    setWorkoutEditor({ kind: 'new' });
                                  }}
                                  className="min-h-[44px] flex items-center gap-2 text-sm font-medium text-ink hover:text-ink-soft"
                                >
                                  <PlusIcon />
                                  New workout
                                </button>
                                <button type="button" onClick={() => setCopyFrom('library')} className="min-h-[44px] text-sm font-medium text-ink-soft hover:text-ink">
                                  Copy from your library
                                </button>
                                <button type="button" onClick={() => setCopyFrom('client')} className="min-h-[44px] text-sm font-medium text-ink-soft hover:text-ink">
                                  Copy from another client
                                </button>
                                <button type="button" onClick={() => setAdding(false)} className="min-h-[44px] text-[13px] text-ink-muted hover:text-ink ml-auto">
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setAdding(true)}
                                className="min-h-[44px] flex items-center gap-2 text-sm font-medium text-ink hover:text-ink-soft transition-colors duration-150"
                              >
                                <PlusIcon />
                                Add a workout
                              </button>
                            )}
                          </>
                        )}
                      </section>
                    </Card>
                  ) : (
                    <Card className="flex-[999_1_560px] min-w-0 px-6 py-10">
                      <h2 className="text-[17px] font-semibold text-ink">No program right now</h2>
                      <p className="text-sm text-ink-soft mt-1 max-w-[460px]">
                        Start one from your library, copy another client's, or build one from scratch. {firstName} gets their own copy.
                      </p>
                      <div className="mt-5">
                        <PillButton onPress={() => setNewProgram({ reuse: null })}>New program</PillButton>
                      </div>
                    </Card>
                  )}

                  {/* Beside it */}
                  {(focus || past.length > 0) && (
                    <Card className="flex-[1_1_300px] min-w-0 divide-y divide-line-divider">
                      {focus && (
                        <section className="px-5 py-4">
                          <h3 className="text-[13px] font-semibold text-ink">After this program</h3>
                          {after ? (
                            <button
                              type="button"
                              onClick={() => setFocusId(after.id)}
                              className="mt-1 -mx-2 px-2 w-[calc(100%+16px)] min-h-[48px] flex items-center gap-3 rounded-[10px] text-left hover:bg-paper-inset/60 transition-colors duration-150"
                            >
                              <span className="flex-1 min-w-0">
                                <span className="block text-sm font-medium text-ink truncate">{after.name}</span>
                                <span className="block text-xs text-ink-muted">
                                  Starts {dayShort(after.start_date)} · {plural(programWeeks(after.content), 'week')}
                                </span>
                              </span>
                              <ChevronRight />
                            </button>
                          ) : (
                            <>
                              <p className="text-[13px] text-ink-muted mt-0.5">Nothing planned after {dayShort(focus.end_date)}.</p>
                              <button
                                type="button"
                                onClick={() => setNewProgram({ reuse: null })}
                                className="mt-1 min-h-[40px] flex items-center gap-2 text-sm font-medium text-ink hover:text-ink-soft"
                              >
                                <PlusIcon />
                                New program
                              </button>
                            </>
                          )}
                        </section>
                      )}

                      {focus && (
                        <section className="px-5 py-4">
                          <div className="flex items-center justify-between gap-3">
                            <h3 className="text-[13px] font-semibold text-ink">Notes for {firstName}</h3>
                            {notesDraft == null && (
                              <button
                                type="button"
                                onClick={() => {
                                  setNotesError(null);
                                  setNotesDraft(focus.notes ?? '');
                                }}
                                disabled={!focusWorkouts}
                                className="-my-2 min-h-[40px] text-[13px] font-medium text-ink-soft hover:text-ink disabled:text-ink-faint"
                              >
                                Edit
                              </button>
                            )}
                          </div>
                          {notesDraft == null ? (
                            <p className={`mt-1 text-[13px] whitespace-pre-line break-words ${focus.notes ? 'text-ink-soft' : 'text-ink-muted'}`}>
                              {focus.notes || 'No notes yet. They show on their Today screen.'}
                            </p>
                          ) : (
                            <div className="mt-2 space-y-1 animate-fade-in">
                              <TextArea
                                id="client-program-notes"
                                value={notesDraft}
                                onChange={setNotesDraft}
                                max={LIMITS.instructionsMax}
                                rows={4}
                                disabled={notesBusy}
                                autoFocus
                                placeholder="Shown on their Today screen, e.g. Add 2.5 kg when you hit the top of the rep range."
                              />
                              <ErrorLine>{notesError}</ErrorLine>
                              <div className="flex items-center gap-5">
                                <button type="button" onClick={saveNotes} disabled={notesBusy} className="min-h-[40px] text-sm font-medium text-ink hover:text-ink-soft disabled:text-ink-faint">
                                  {notesBusy ? 'Saving…' : 'Save'}
                                </button>
                                <button type="button" onClick={() => setNotesDraft(null)} disabled={notesBusy} className="min-h-[40px] text-sm text-ink-muted hover:text-ink">
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </section>
                      )}

                      {past.length > 0 && (
                        <section className="px-5 py-4">
                          <h3 className="text-[13px] font-semibold text-ink">Past programs</h3>
                          <ul className="mt-1">
                            {past.map((p) => {
                              const { done, due } = programDoneSoFar(sessions, p.id, today);
                              return (
                                <li key={p.id} className="flex items-center gap-3 min-h-[52px] py-1.5">
                                  <span className="flex-1 min-w-0">
                                    <span className="block text-sm font-medium text-ink truncate">{p.name}</span>
                                    <span className="block text-xs text-ink-muted tabular-nums">
                                      {shortSpan(p.start_date, p.end_date)} · {due > 0 ? `${done} of ${due} done` : 'no workouts'}
                                    </span>
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setNewProgram({ reuse: p })}
                                    className="min-h-[40px] shrink-0 text-[13px] font-medium text-ink hover:text-ink-soft"
                                  >
                                    Use again
                                  </button>
                                </li>
                              );
                            })}
                          </ul>
                        </section>
                      )}
                    </Card>
                  )}
                </div>
              ))}

            {tab === 'calendar' &&
              (programs ? (
                <div className="animate-fade-in">
                  <MonthCalendar userId={userId} firstName={firstName} today={today} programs={programs} onChanged={changed} refreshKey={reloadKey} />
                </div>
              ) : (
                !error && <Skeleton className="h-[640px] w-full rounded-card" />
              ))}

            {tab === 'progress' && (
              <div className="animate-fade-in">
                <ProgressView userId={userId} today={today} who="coach" refreshKey={reloadKey} />
              </div>
            )}
          </div>
        </div>

        {/* The program editor: change this program, or build a new one */}
        {editor && (
          <ProgramBuilder
            mode="client"
            userId={userId}
            firstName={firstName}
            programId={editor.programId}
            start={editor.start}
            today={today}
            onClose={() => setEditor(null)}
            onSaved={(id) => {
              setEditor(null);
              setFocusId(id);
              changed();
            }}
          />
        )}

        {/* One of the program's workouts, for every upcoming day it's on */}
        {workoutEditor && focus && focusWorkouts && (
          <WorkoutBuilder
            target={{
              kind: 'client',
              workout: workoutEditor.kind === 'edit' ? draftOf(workoutEditor.workout) : null,
              clientName: firstName,
              context:
                workoutEditor.kind === 'edit'
                  ? `Part of ${focus.name}. Saving changes it on every upcoming day it's on.`
                  : `Joins ${focus.name}. Put it on training days in Edit program.`,
              saveLabel: workoutEditor.kind === 'edit' ? 'Save changes' : 'Add to program',
              preview:
                workoutEditor.kind === 'edit'
                  ? async (draft) => {
                      const preview = await db.training.updateClientProgramPreview(
                        focus.id,
                        inputFor(focus, focusWorkouts, { workouts: withWorkout(draft) }),
                        focus.updated_at ?? '',
                        today
                      );
                      return changeSentence(preview, { firstName, endDate: focus.end_date });
                    }
                  : undefined,
              commit: async (draft) => {
                await saveProgram({ workouts: withWorkout(draft) });
                toast.success(workoutEditor.kind === 'edit' ? `${draft.name} saved` : `${draft.name} added to ${focus.name}`);
              },
            }}
            today={today}
            onClose={() => setWorkoutEditor(null)}
            onSaved={() => setWorkoutEditor(null)}
          />
        )}

        <LibraryWorkoutSheet
          open={copyFrom === 'library'}
          subtitle={`${firstName} gets a copy in ${focus?.name ?? 'the program'}. Your library workout stays as it is.`}
          onClose={() => setCopyFrom(null)}
          onPick={(w) => {
            setCopyFrom(null);
            setAdding(false);
            addCopy(copyAsDraft(w, w.id, newUuid));
          }}
        />
        <CopyFromClientSheet
          open={copyFrom === 'client'}
          excludeUserId={userId}
          onClose={() => setCopyFrom(null)}
          onPick={(w) => {
            setCopyFrom(null);
            setAdding(false);
            addCopy(copyAsDraft(w, w.source_workout_id, newUuid));
          }}
        />

        <AssignSheet
          open={!!newProgram}
          today={today}
          client={client}
          clientPrograms={programs}
          reuse={newProgram?.reuse ?? null}
          onClose={() => setNewProgram(null)}
          onBuild={(start) => {
            setNewProgram(null);
            setEditor({ programId: null, start });
          }}
          onDone={({ clientProgramId, name }) => {
            setNewProgram(null);
            toast.success(`${name} is on ${firstName}'s calendar`);
            setFocusId(clientProgramId);
            changed();
          }}
        />

        <NameDialog
          open={naming === 'rename'}
          title="Rename program"
          subtitle={`Only ${firstName}'s copy changes.`}
          label="Program name"
          initial={focus?.name ?? ''}
          saveLabel="Save"
          onClose={() => setNaming(null)}
          onSave={async (name) => {
            await saveProgram({ name });
            setNaming(null);
            toast.success('Program renamed');
          }}
        />
        <NameDialog
          open={naming === 'library'}
          title="Save to library"
          subtitle={`A new library program from ${firstName}'s copy, with its workouts and habits. Notes stay with ${firstName}.`}
          label="Name in your library"
          initial={focus?.name ?? ''}
          saveLabel="Save to library"
          onClose={() => setNaming(null)}
          onSave={async (name) => {
            if (!focus) return;
            const result = await db.training.saveProgramAsTemplate(focus.id, name);
            setNaming(null);
            toast.success(`${name} is in your library, with ${plural(result.workouts, 'workout')}`);
          }}
        />

        <ConfirmDialog
          open={!!ending}
          title={ending ? (ending.program.start_date > today ? `Cancel ${ending.program.name}?` : `End ${ending.program.name} today?`) : ''}
          message={ending ? endMessage(ending.program, ending.removes, firstName, today) : undefined}
          confirmLabel={ending && ending.program.start_date > today ? 'Cancel program' : 'End program'}
          cancelLabel="Keep it"
          destructive
          onConfirm={end}
          onCancel={() => setEnding(null)}
        />
      </div>
    </Portal>
  );
}

/** "Week 9 of 12 · Mon 12 Oct to Sun 3 Jan · 31 of 36 done so far" */
function currentMeta(program: ClientProgram, sessions: SessionSummary[], today: string): string {
  const { done, due } = programDoneSoFar(sessions, program.id, today);
  const bits = [program.end_date < today ? 'Ended' : weekOfLabel(program, today), dateSpan(program.start_date, program.end_date)];
  bits.push(due > 0 ? `${done} of ${due} done so far` : 'nothing due yet');
  return bits.join(' · ');
}

function endMessage(program: ClientProgram, removes: number, firstName: string, today: string): string {
  if (program.start_date > today) {
    return `It hasn't started, so it leaves ${firstName}'s calendar and its ${plural(removes, 'workout')} go with it. Save to library first to keep a copy.`;
  }
  return removes > 0
    ? `${plural(removes, 'upcoming workout')} ${removes === 1 ? 'comes' : 'come'} off ${firstName}'s calendar, today's too if it hasn't started. Done and started workouts stay, and so do workouts ${firstName} added.`
    : `Nothing upcoming comes off ${firstName}'s calendar. Done and started workouts stay.`;
}

// ============================================
// THE SCHEDULE, AS TEXT
// ============================================

function ScheduleSection({ program, workouts, today }: { program: ClientProgram; workouts: ClientWorkout[] | null; today: string }) {
  const plan = phasePlan(program, today);
  const names = new Map((workouts ?? []).map((w) => [w.id.toLowerCase(), w.name]));
  const nameOf = (id: string) => names.get(id.toLowerCase()) ?? (workouts ? 'A removed workout' : '…');
  const cardio = program.content.cardio;
  const habits = (program.content.habits ?? []).filter((h) => !h.until);

  return (
    <section className="mt-6">
      <h3 className="text-[13px] font-semibold text-ink">Schedule</h3>
      <div className="mt-2 space-y-4">
        {program.content.phases.map((phase, i) => {
          const info = plan[i];
          const quiet = info.state === 'finished' || info.state === 'skipped';
          return (
            <div key={i}>
              <div className={`text-xs ${quiet ? 'text-ink-muted' : 'text-ink'} ${info.state === 'now' ? 'font-medium' : ''}`}>{phaseTitle(info)}</div>
              <div className="hidden sm:grid grid-cols-7 gap-2 mt-1.5">
                {WEEKDAY_SHORT.map((label, d) => {
                  const id = phase.days[d];
                  return (
                    <div key={d} className="min-w-0">
                      <div className="text-[11px] text-ink-muted">{label}</div>
                      <div className={`text-[13px] truncate ${id ? (quiet ? 'text-ink-muted' : 'text-ink') : 'text-ink-faint'}`} title={id ? nameOf(id) : 'Rest'}>
                        {id ? nameOf(id) : 'Rest'}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className={`sm:hidden mt-1 text-[13px] ${quiet ? 'text-ink-muted' : 'text-ink-soft'}`}>{phaseDaysLine(phase, nameOf)}</p>
            </div>
          );
        })}
      </div>
      {(cardio || habits.length > 0) && (
        <div className="mt-4 grid grid-cols-[88px_1fr] sm:grid-cols-[120px_1fr] gap-y-1.5 text-[13px]">
          {cardio && (
            <>
              <span className="text-ink-muted">Cardio</span>
              <span className="text-ink">
                {cardio.minutes} min {daysPhrase(cardio.days)}
              </span>
            </>
          )}
          {habits.length > 0 && (
            <>
              <span className="text-ink-muted">Habits</span>
              <span className="text-ink">{habits.map((h) => `${h.name} ${daysPhrase(h.days)}`).join(' · ')}</span>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function WorkoutRows({
  program,
  workouts,
  sessions,
  today,
  onOpen,
}: {
  program: ClientProgram;
  workouts: ClientWorkout[];
  sessions: SessionSummary[];
  today: string;
  onOpen: (w: ClientWorkout) => void;
}) {
  const toCome = toComeByWorkout(sessions, program.id, today);
  return (
    <div className="-mx-5 md:-mx-6 mt-1.5 divide-y divide-line-divider border-y border-line-divider">
      {workouts.map((w) => {
        const note = workoutPhasesNote(program.content, w.id);
        const count = toCome.get(w.id.toLowerCase()) ?? 0;
        return (
          <ListRow
            key={w.id}
            className="md:!px-6"
            title={w.name}
            meta={note ? `${workoutLine(w.blocks)} · ${note}` : workoutLine(w.blocks)}
            right={count > 0 ? `${count} to come` : 'none to come'}
            onPress={() => onOpen(w)}
          />
        );
      })}
    </div>
  );
}

// ============================================
// A NAME (rename, save to library)
// ============================================

function NameDialog({
  open,
  title,
  subtitle,
  label,
  initial,
  saveLabel,
  onClose,
  onSave,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  label: string;
  initial: string;
  saveLabel: string;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setValue(initial);
    setBusy(false);
    setError(null);
  }, [open, initial]);

  const submit = async () => {
    const name = value.trim().replace(/\s+/g, ' ');
    if (!name) return setError('Give it a name.');
    if (name.length > LIMITS.nameMax) return setError('Names can be up to 80 characters.');
    setBusy(true);
    setError(null);
    try {
      await onSave(name);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save. Try again."));
      setBusy(false);
    }
  };

  return (
    <DialogFrame
      open={open}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      busy={busy}
      width={460}
      footer={
        <>
          <TextButton onPress={onClose} disabled={busy}>
            Cancel
          </TextButton>
          <PillButton onPress={submit} disabled={busy}>
            {busy ? 'Saving…' : saveLabel}
          </PillButton>
        </>
      }
    >
      <form
        className="space-y-2 pb-1"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <FieldLabel htmlFor="program-name-dialog">{label}</FieldLabel>
        <TextBox
          id="program-name-dialog"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          maxLength={120}
          autoFocus
          disabled={busy}
          className="w-full !h-[42px] md:!text-[15px]"
        />
        <ErrorLine>{error}</ErrorLine>
      </form>
    </DialogFrame>
  );
}

