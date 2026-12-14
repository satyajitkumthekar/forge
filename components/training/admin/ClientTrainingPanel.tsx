/**
 * ClientTrainingPanel - one client's training for the coach, full screen,
 * in three tabs:
 *
 *   Plan      This week at a glance, then what repeats: each program, and
 *             each workout or habit added by hand with a repeat. Add (the
 *             one black button) opens the Add sheet: a workout, a habit or
 *             a program. A program row opens that program: its schedule,
 *             workouts and notes, with Edit program, and Rename, Save to
 *             library and End in the ⋯ menu. Earlier programs sit below.
 *   Calendar  the month (MonthCalendar)
 *   Progress  the same view the client has (ProgressView)
 *
 * Everything here is the client's own copy, so nothing touches the library,
 * and adding never ends or removes what they already have. Every change to
 * a program saves the whole program with the updated_at it was loaded with,
 * then reloads, so the next change starts from what's saved.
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
import AddSheet from '@/components/training/admin/AddSheet';
import MonthCalendar from '@/components/training/admin/MonthCalendar';
import { LoadError } from '@/components/training/admin/CopyFromClientSheet';
import {
  ChevronLeft,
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
import type { ClientHabit, ClientProgram, ClientRepeats, ClientWorkout, RepeatingWorkout, SessionSummary, TrainingRange, WorkoutDraft } from '@/types/training';
import Portal from '../Portal';
import { ClientWeights } from '@/lib/weight-unit';
import { editableHabits, habitsDueOn } from '@/utils/training-habits';
import {
  addDays,
  dayMonth,
  dayShort,
  isLiveProgram,
  LIMITS,
  nameTakenProblem,
  plural,
  programWeeks,
  sayError,
  trainingErrorMessage,
  WEEKDAY_SHORT,
  weekDates,
  weekOfLabel,
  weekStartOf,
} from '@/utils/training';
import {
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

type Tab = 'plan' | 'calendar' | 'progress';

interface ClientTrainingPanelProps {
  userId: string;
  email: string;
  fullName: string | null;
  onClose: () => void;
  /** Something changed that the weekly grid shows */
  onChanged?: () => void;
}

type Stopping = { kind: 'workout'; item: RepeatingWorkout } | { kind: 'habit'; item: ClientHabit };

export default function ClientTrainingPanel({ userId, email, fullName, onClose, onChanged }: ClientTrainingPanelProps) {
  const today = appToday();
  const firstName = fullName?.trim().split(' ')[0] || email.split('@')[0];
  const client = useMemo(() => ({ id: userId, name: fullName?.trim() || firstName }), [userId, fullName, firstName]);
  const weekStart = weekStartOf(today);

  const [tab, setTab] = useState<Tab>('plan');
  const [programs, setPrograms] = useState<ClientProgram[] | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [week, setWeek] = useState<TrainingRange | null>(null);
  const [repeats, setRepeats] = useState<ClientRepeats>({ workouts: [], habits: [] });
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [workouts, setWorkouts] = useState<{ programId: string; list: ClientWorkout[] } | null>(null);
  const [workoutsError, setWorkoutsError] = useState<string | null>(null);
  const [workoutsAttempt, setWorkoutsAttempt] = useState(0);

  const [adding, setAdding] = useState<{ start: string | null } | null>(null);
  const [editor, setEditor] = useState<{ programId: string | null; start?: string } | null>(null);
  const [workoutEditor, setWorkoutEditor] = useState<ClientWorkout | null>(null);
  const [repeatEditor, setRepeatEditor] = useState<{ item: RepeatingWorkout; workout: ClientWorkout } | null>(null);
  const [stopping, setStopping] = useState<Stopping | null>(null);
  const [naming, setNaming] = useState<'rename' | 'library' | null>(null);
  const [ending, setEnding] = useState<{ program: ClientProgram; removes: number } | null>(null);
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const [notesBusy, setNotesBusy] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    Promise.all([
      db.training.listClientPrograms(userId),
      db.training.getRange(userId, weekStart, addDays(weekStart, 6)),
      db.training.repeats(userId, today),
    ])
      .then(async ([list, range, repeating]) => {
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
        setWeek(range);
        setRepeats(repeating);
      })
      .catch((err) => live && setError(trainingErrorMessage(err, "Couldn't load their training.")));
    return () => {
      live = false;
    };
  }, [userId, reloadKey, weekStart, today]);

  /** Something was saved: load it all again (the next save starts from it) and tell the page */
  const changed = useCallback(() => {
    setReloadKey((k) => k + 1);
    onChanged?.();
  }, [onChanged]);

  const live = useMemo(() => (programs ?? []).filter(isLiveProgram), [programs]);
  const running = live.filter((p) => p.end_date >= today).sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  const past = live.filter((p) => p.end_date < today).sort((a, b) => (a.end_date < b.end_date ? 1 : -1));
  const focus = focusId ? running.find((p) => p.id === focusId) ?? null : null;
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

  const withWorkout = (draft: WorkoutDraft): WorkoutDraft[] => (focusWorkouts ?? []).map(draftOf).map((d) => (d.id === draft.id ? draft : d));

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

  /** Edit a workout added by hand with a repeat: it changes on every day still to come */
  const editRepeat = async (item: RepeatingWorkout) => {
    try {
      const list = await db.training.listClientWorkouts(userId);
      const workout = list.find((w) => w.id === item.client_workout_id);
      if (!workout) throw new Error('That workout is no longer there. Refresh to see the latest.');
      setRepeatEditor({ item, workout });
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't open it. Try again."));
    }
  };

  const stop = async () => {
    const target = stopping;
    if (!target) return;
    setStopping(null);
    try {
      if (target.kind === 'workout') {
        const removed = await db.training.stopWorkoutRepeat(target.item.client_workout_id, today);
        toast.success(`${target.item.name} stopped. ${plural(removed, 'day')} came off the calendar.`);
      } else {
        await db.training.stopHabit(target.item.id, today);
        toast.success(`${target.item.name} stopped`);
      }
      changed();
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't stop it. Try again."));
    }
  };

  const menu = focus
    ? [
        { label: 'Rename', onPress: () => setNaming('rename') },
        { label: 'Save to library', onPress: () => setNaming('library') },
        { label: started ? 'End program' : 'Cancel program', onPress: askEnd, destructive: true },
      ]
    : [];

  const showAdd = tab === 'calendar' || (tab === 'plan' && !focus);
  const nothingRepeats = running.length === 0 && repeats.workouts.length === 0 && repeats.habits.length === 0;

  return (
    // Everything about this client reads in the unit they use
    <ClientWeights userId={userId}>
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

          <div className={`mt-3 md:ml-[42px] flex items-center justify-between gap-3 ${tab === 'plan' ? 'max-w-[820px]' : ''}`}>
            <SegmentedControl
              size="md"
              options={[
                { value: 'plan', label: 'Plan' },
                { value: 'calendar', label: 'Calendar' },
                { value: 'progress', label: 'Progress' },
              ]}
              value={tab}
              onChange={(v) => setTab(v as Tab)}
            />
            {showAdd && (
              <button
                type="button"
                onClick={() => setAdding({ start: null })}
                className="h-9 pl-3 pr-4 shrink-0 inline-flex items-center gap-1.5 rounded-full bg-ink text-white text-[13px] font-medium hover:bg-ink-soft active:scale-[0.97] transition duration-150"
              >
                <PlusIcon />
                Add
              </button>
            )}
          </div>

          <div className="mt-5 md:ml-[42px]">
            {error && (
              <Card className="p-5 mb-4 max-w-[820px]">
                <LoadError message={error} onRetry={() => setReloadKey((k) => k + 1)} />
              </Card>
            )}

            {tab === 'plan' &&
              (!programs ? (
                !error && (
                  <div className="max-w-[820px] space-y-4" aria-label="Loading">
                    <Skeleton className="h-[150px] rounded-card" />
                    <Skeleton className="h-[220px] rounded-card" />
                  </div>
                )
              ) : focus ? (
                <div className="max-w-[820px] animate-fade-in">
                  <button
                    type="button"
                    onClick={() => {
                      setFocusId(null);
                      setNotesDraft(null);
                    }}
                    className="-mt-1 mb-2 min-h-[40px] inline-flex items-center gap-1 text-[13px] font-medium text-ink-soft hover:text-ink"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Plan
                  </button>
                  <Card className="min-w-0 p-5 md:p-6">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <h2 className="text-xl font-semibold tracking-[-0.01em] text-ink break-words">{focus.name}</h2>
                        <p className="text-[13px] text-ink-soft tabular-nums mt-1">
                          {started ? currentMeta(focus, sessions, today) : `Starts ${dayShort(focus.start_date)} · ${plural(programWeeks(focus.content), 'week')} · ends ${dayShort(focus.end_date)}`}
                        </p>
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

                    <ScheduleSection program={focus} workouts={focusWorkouts} today={today} />

                    <section className="mt-7">
                      <h3 className="text-[13px] font-semibold text-ink">Workouts</h3>
                      {workoutsError ? (
                        <LoadError message={workoutsError} onRetry={() => setWorkoutsAttempt((n) => n + 1)} />
                      ) : !focusWorkouts ? (
                        <div className="mt-2 space-y-2">
                          <Skeleton className="h-12 w-full rounded-[10px]" />
                          <Skeleton className="h-12 w-full rounded-[10px]" />
                        </div>
                      ) : focusWorkouts.length === 0 ? (
                        <p className="mt-1 text-[13px] text-ink-muted">No workouts yet.</p>
                      ) : (
                        <WorkoutRows program={focus} workouts={focusWorkouts} sessions={sessions} today={today} onOpen={setWorkoutEditor} />
                      )}
                    </section>

                    <section className="mt-6">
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
                        <p className={`mt-1 text-[13px] whitespace-pre-line break-words ${focus.notes ? 'text-ink-soft' : 'text-ink-muted'}`}>{focus.notes || 'No notes yet.'}</p>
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
                            placeholder="Shown on their Today screen…"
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
                  </Card>
                </div>
              ) : (
                <div className="max-w-[820px] space-y-4 animate-fade-in">
                  {week && <ThisWeek range={week} weekStart={weekStart} today={today} />}

                  <Card className="overflow-hidden">
                    <h2 className="px-5 pt-4 pb-2 text-[13px] font-semibold text-ink">Repeating</h2>
                    {nothingRepeats ? (
                      <p className="px-5 pb-5 text-[13px] text-ink-muted">Nothing repeats yet.</p>
                    ) : (
                      <div className="divide-y divide-line-divider border-t border-line-divider">
                        {running.map((p) => (
                          <ListRow
                            key={p.id}
                            className="!px-5"
                            title={p.name}
                            meta={
                              p.start_date <= today
                                ? `Program · ${weekOfLabel(p, today)} · ends ${dayShort(p.end_date)}`
                                : `Program · starts ${dayShort(p.start_date)} · ${plural(programWeeks(p.content), 'week')}`
                            }
                            onPress={() => setFocusId(p.id)}
                          />
                        ))}
                        {repeats.workouts.map((w) => (
                          <HandRow
                            key={w.client_workout_id}
                            title={w.name}
                            meta={`Workout · ${daysPhrase(w.days)} until ${dayMonth(w.until)}`}
                            items={[
                              { label: 'Edit', onPress: () => editRepeat(w) },
                              { label: 'Stop repeating', onPress: () => setStopping({ kind: 'workout', item: w }), destructive: true },
                            ]}
                          />
                        ))}
                        {repeats.habits.map((h) => (
                          <HandRow
                            key={h.id}
                            title={h.name}
                            meta={`Habit · ${daysPhrase(h.days)} until ${dayMonth(h.end_date)}`}
                            items={[{ label: 'Stop repeating', onPress: () => setStopping({ kind: 'habit', item: h }), destructive: true }]}
                          />
                        ))}
                      </div>
                    )}
                  </Card>

                  {past.length > 0 && (
                    <section className="px-5 pt-1">
                      <h2 className="text-[13px] font-semibold text-ink">Earlier</h2>
                      <ul className="mt-1 divide-y divide-line-divider">
                        {past.map((p) => {
                          const { done, due } = programDoneSoFar(sessions, p.id, today);
                          return (
                            <li key={p.id} className="flex items-baseline justify-between gap-4 py-2.5">
                              <span className="min-w-0 text-sm text-ink truncate">{p.name}</span>
                              <span className="shrink-0 text-xs text-ink-muted tabular-nums">
                                {shortSpan(p.start_date, p.end_date)} · {due > 0 ? `${done} of ${due} done` : 'no workouts'}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}
                </div>
              ))}

            {tab === 'calendar' &&
              (programs ? (
                <div className="animate-fade-in">
                  <MonthCalendar
                    userId={userId}
                    firstName={firstName}
                    today={today}
                    programs={programs}
                    onChanged={changed}
                    onAdd={(date) => setAdding({ start: date })}
                    refreshKey={reloadKey}
                  />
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

        <AddSheet
          open={!!adding}
          today={today}
          client={client}
          start={adding?.start ?? null}
          onClose={() => setAdding(null)}
          onBuildProgram={(start) => {
            setAdding(null);
            setEditor({ programId: null, start });
          }}
          onDone={({ message }) => {
            setAdding(null);
            toast.success(message);
            changed();
          }}
        />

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
            onSaved={() => {
              setEditor(null);
              changed();
            }}
          />
        )}

        {/* One of the program's workouts, for every upcoming day it's on */}
        {workoutEditor && focus && focusWorkouts && (
          <WorkoutBuilder
            target={{
              kind: 'client',
              workout: draftOf(workoutEditor),
              clientName: firstName,
              context: `Part of ${focus.name}`,
              saveLabel: 'Save changes',
              commit: async (draft) => {
                await saveProgram({ workouts: withWorkout(draft) });
                toast.success(`${draft.name} saved`);
              },
            }}
            today={today}
            onClose={() => setWorkoutEditor(null)}
            onSaved={() => setWorkoutEditor(null)}
          />
        )}

        {/* A workout added by hand with a repeat, for every day still to come */}
        {repeatEditor && (
          <WorkoutBuilder
            target={{
              kind: 'client',
              workout: draftOf(repeatEditor.workout),
              clientName: firstName,
              context: `${plural(repeatEditor.item.count, 'day')} to come`,
              saveLabel: 'Save changes',
              commit: async (draft) => {
                // The next day is rewritten too, so carry over what the client added to it
                const next = await db.training.getSession(repeatEditor.item.next_session_id);
                if (!next) throw new Error('This workout is no longer on the calendar. Refresh to see the latest.');
                const theirs = next.blocks.filter((b) => b.added_by_client && !draft.blocks.some((d) => d.key === b.key));
                await db.training.updateSession(
                  repeatEditor.item.next_session_id,
                  { name: draft.name, instructions: draft.instructions, blocks: [...draft.blocks, ...theirs] },
                  'upcoming',
                  today
                );
                toast.success(`${draft.name} saved`);
                changed();
              },
            }}
            today={today}
            onClose={() => setRepeatEditor(null)}
            onSaved={() => setRepeatEditor(null)}
          />
        )}

        <NameDialog
          open={naming === 'rename'}
          title="Rename program"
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
          label="Name in your library"
          initial={focus?.name ?? ''}
          saveLabel="Save to library"
          onClose={() => setNaming(null)}
          onSave={async (name) => {
            if (!focus) return;
            // One program per name in the library
            const taken = nameTakenProblem('program', name, (await db.training.listPrograms()).map((p) => p.name));
            if (taken) throw sayError(taken);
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

        <ConfirmDialog
          open={!!stopping}
          title={stopping ? `Stop ${stopping.item.name}?` : ''}
          message={
            stopping
              ? stopping.kind === 'workout'
                ? `${plural(stopping.item.count, 'upcoming day')} ${stopping.item.count === 1 ? 'comes' : 'come'} off ${firstName}'s calendar. Done and started workouts stay.`
                : `It leaves ${firstName}'s days from today. Days already ticked stay.`
              : undefined
          }
          confirmLabel="Stop repeating"
          cancelLabel="Keep it"
          destructive
          onConfirm={stop}
          onCancel={() => setStopping(null)}
        />
      </div>
    </Portal>
    </ClientWeights>
  );
}

// ============================================
// THIS WEEK
// ============================================

/** Seven days at a glance: each day's workouts, then the habits due this week */
function ThisWeek({ range, weekStart, today }: { range: TrainingRange; weekStart: string; today: string }) {
  const days = weekDates(weekStart);
  const habitNames = new Set<string>();
  for (const day of days) {
    for (const h of habitsDueOn(range.habits?.items ?? [], range.programs, range.habits?.ticks ?? [], day)) habitNames.add(h.name);
  }
  const names = (day: string) => range.sessions.filter((s) => s.session_date === day && s.status !== 'removed').map((s) => s.name);

  return (
    <Card className="p-5">
      <h2 className="text-[13px] font-semibold text-ink">This week</h2>
      <div className="hidden sm:grid grid-cols-7 gap-2 mt-2.5">
        {days.map((day, d) => {
          const list = names(day);
          return (
            <div key={day} className="min-w-0">
              <div className={`text-[11px] ${day === today ? 'text-ink font-medium' : 'text-ink-muted'}`}>{WEEKDAY_SHORT[d]}</div>
              {list.length === 0 ? (
                <div className="text-[13px] text-ink-faint">Rest</div>
              ) : (
                list.map((name, i) => (
                  <div key={i} className="text-[13px] text-ink truncate" title={name}>
                    {name}
                  </div>
                ))
              )}
            </div>
          );
        })}
      </div>
      <ul className="sm:hidden mt-2 space-y-1">
        {days.map((day, d) => {
          const list = names(day);
          return (
            <li key={day} className="flex gap-3 text-[13px]">
              <span className={`w-9 shrink-0 ${day === today ? 'text-ink font-medium' : 'text-ink-muted'}`}>{WEEKDAY_SHORT[d]}</span>
              <span className={`min-w-0 break-words ${list.length ? 'text-ink' : 'text-ink-faint'}`}>{list.length ? list.join(', ') : 'Rest'}</span>
            </li>
          );
        })}
      </ul>
      {habitNames.size > 0 && (
        <div className="mt-3.5 flex gap-3 text-[13px]">
          <span className="shrink-0 text-ink-muted">Habits</span>
          <span className="min-w-0 text-ink break-words">{[...habitNames].join(' · ')}</span>
        </div>
      )}
    </Card>
  );
}

/** A workout or habit added by hand with a repeat: its actions sit in the ⋯ menu */
function HandRow({ title, meta, items }: { title: string; meta: string; items: { label: string; onPress: () => void; destructive?: boolean }[] }) {
  return (
    <div className="flex items-center gap-3 min-h-[56px] pl-5 pr-3 py-2">
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-ink truncate">{title}</span>
        <span className="block text-xs text-ink-muted tabular-nums truncate">{meta}</span>
      </span>
      <OverflowMenu items={items} accessibilityLabel={`More for ${title}`} />
    </div>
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
              {program.content.phases.length > 1 && (
                <div className={`text-xs ${quiet ? 'text-ink-muted' : 'text-ink'} ${info.state === 'now' ? 'font-medium' : ''}`}>{phaseTitle(info)}</div>
              )}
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

