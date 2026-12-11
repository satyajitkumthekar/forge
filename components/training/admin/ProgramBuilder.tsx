/**
 * ProgramBuilder - a program's editor, full screen. Phases run back to back;
 * each has a name, weeks and its training days, with a workout for each day.
 * Then cardio and habits (the client ticks these in the app).
 *
 *   library  a program in your library, using your saved workouts
 *   client   one client's own program, or a new one built from scratch for
 *            them. It has its own workouts (their copies) in a card of their
 *            own. Once it has started, finished phases are locked and the
 *            current one can't be cut shorter than the weeks it has run;
 *            before it starts, its first day can move. Saving first asks the
 *            server what would change and says it in plain words; nothing is
 *            saved until the coach agrees. After a save the editor closes,
 *            so the next edit starts from the saved program.
 */

import React, { useEffect, useMemo, useState } from 'react';
import Card from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import WorkoutBuilder, { workoutLine } from '@/components/training/admin/WorkoutBuilder';
import CopyFromClientSheet, { LibraryWorkoutSheet } from '@/components/training/admin/CopyFromClientSheet';
import {
  AddRow,
  BuilderHeader,
  DateField,
  DayToggles,
  FieldLabel,
  ListRow,
  NumBox,
  PillButton,
  RemoveButton,
  SelectBox,
  TextArea,
  TextBox,
} from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import type { ClientProgramInput } from '@/lib/db-training';
import { toast } from '@/lib/toast';
import type { ClientProgram, ClientWorkout, Exercise, Program, ProgramContent, ProgramPhase, Workout, WorkoutDraft } from '@/types/training';
import Portal from '../Portal';
import { editableHabits, HABIT_LIMITS, habitsProblem, newUuid, type HabitDraft } from '@/utils/training-habits';
import {
  addDays,
  dayShort,
  isLiveProgram,
  LIMITS,
  parseWhole,
  plural,
  programProblem,
  programSummary,
  trainingErrorMessage,
  WEEKDAY_LONG,
} from '@/utils/training';
import {
  changeSentence,
  copyAsDraft,
  draftOf,
  habitChangeSentence,
  newProgramSentence,
  phaseDaysLine,
  phasePlan,
  workoutPhasesNote,
  type PhaseInfo,
  type PhaseState,
} from '@/utils/client-program';

interface LibraryProps {
  mode?: 'library';
  program: Program | null;
  canEdit: boolean;
  workouts: Workout[] | null;
  exercises?: Exercise[] | null;
  today: string;
  onClose: () => void;
  onSaved: (program: Program) => void;
  onArchived?: (id: string) => void;
  onWorkoutCreated?: (workout: Workout) => void;
  onExerciseCreated?: (exercise: Exercise) => void;
}

interface ClientProps {
  mode: 'client';
  userId: string;
  /** First name, for the words on screen */
  firstName: string;
  /** Change this program (loaded fresh here), or null to build a new one */
  programId: string | null;
  /** A new program's first day (today if not given) */
  start?: string;
  exercises?: Exercise[] | null;
  today: string;
  onClose: () => void;
  /** Saved: the program's id. The caller closes the editor and reloads. */
  onSaved: (clientProgramId: string) => void;
  onExerciseCreated?: (exercise: Exercise) => void;
}

export type ProgramBuilderProps = LibraryProps | ClientProps;

interface PhaseDraft {
  /** For React and for finding a finished phase's original */
  id: string;
  name: string;
  weeks: string;
  on: boolean[];
  workout: (string | null)[];
  /** A client program that has started: finished phases are locked; the current one keeps minWeeks */
  state: PhaseState;
  minWeeks: number;
  /** As loaded: a finished phase goes back exactly like this */
  original: ProgramPhase | null;
}

interface CardioDraft {
  on: boolean;
  minutes: string;
  days: number[];
}

type BuilderState =
  | { kind: 'library-new'; phase: string; day: number }
  | { kind: 'client-new'; phase: string | null; day: number | null }
  | { kind: 'client-edit'; id: string };

const NEW_WORKOUT = '__new__';

const emptyPhase = (): PhaseDraft => ({
  id: newUuid(),
  name: '',
  weeks: '8',
  on: Array(7).fill(false),
  workout: Array(7).fill(null),
  state: 'upcoming',
  minWeeks: 1,
  original: null,
});

const phaseFrom = (p: ProgramPhase, info?: PhaseInfo): PhaseDraft => ({
  id: newUuid(),
  name: p.name ?? '',
  weeks: String(p.weeks),
  on: Array.from({ length: 7 }, (_, d) => !!p.days[d]),
  workout: Array.from({ length: 7 }, (_, d) => p.days[d] ?? null),
  state: info?.state ?? 'upcoming',
  minWeeks: info?.weekNow ?? 1,
  original: p,
});

const cardioFrom = (content: ProgramContent | undefined): CardioDraft => ({
  on: !!content?.cardio,
  minutes: String(content?.cardio?.minutes ?? 30),
  days: content?.cardio?.days ?? [1, 3, 5],
});

export default function ProgramBuilder(props: ProgramBuilderProps) {
  const client = props.mode === 'client' ? props : null;
  const library = props.mode === 'client' ? null : props;
  const { today, exercises, onClose, onExerciseCreated } = props;
  const firstName = client?.firstName ?? '';

  const libProgram = library?.program ?? null;
  const asCopy = !!library && !!libProgram && !library.canEdit;

  // A client's program loads here, fresh, so its updated_at matches what is saved
  const [loaded, setLoaded] = useState<{ program: ClientProgram; workouts: ClientWorkout[] } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(!client?.programId);

  const [name, setName] = useState(() => (libProgram ? (asCopy ? `${libProgram.name} (copy)` : libProgram.name) : ''));
  const [notes, setNotes] = useState(libProgram?.notes ?? '');
  const [start, setStart] = useState(client?.start ?? today);
  const [phases, setPhases] = useState<PhaseDraft[]>(() =>
    libProgram?.content.phases.length ? libProgram.content.phases.map((p) => phaseFrom(p)) : [emptyPhase()]
  );
  const [cardio, setCardio] = useState<CardioDraft>(() => cardioFrom(libProgram?.content));
  const [habits, setHabits] = useState<HabitDraft[]>(() => editableHabits(libProgram?.content.habits));
  const [focusHabit, setFocusHabit] = useState<string | null>(null);

  // The program's own workouts (client) or the library's (library)
  const [drafts, setDrafts] = useState<WorkoutDraft[]>([]);
  const [libWorkouts, setLibWorkouts] = useState<Workout[] | null>(library?.workouts ?? null);
  const [libError, setLibError] = useState<string | null>(null);
  const [libAttempt, setLibAttempt] = useState(0);
  // A new client program: what it follows, for the sentence before creating it
  const [clientPrograms, setClientPrograms] = useState<ClientProgram[] | null>(null);

  const [builder, setBuilder] = useState<BuilderState | null>(null);
  const [copyFrom, setCopyFrom] = useState<'library' | 'client' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<'archive' | 'discard' | null>(null);
  const [confirmSave, setConfirmSave] = useState<{ input: ClientProgramInput; sentence: string } | null>(null);

  const clientProgramId = client?.programId ?? null;
  const clientUserId = client?.userId ?? null;

  useEffect(() => {
    if (!clientProgramId) return;
    let live = true;
    setLoadError(null);
    Promise.all([db.training.getClientProgram(clientProgramId), db.training.listProgramWorkouts(clientProgramId)])
      .then(([program, workouts]) => {
        if (!live) return;
        if (!program) {
          setLoadError('This program is no longer there. Close this and reload to see the latest.');
          return;
        }
        const plan = phasePlan(program, today);
        setLoaded({ program, workouts });
        setName(program.name);
        setNotes(program.notes ?? '');
        setStart(program.start_date);
        setPhases(program.content.phases.length ? program.content.phases.map((p, i) => phaseFrom(p, plan[i])) : [emptyPhase()]);
        setCardio(cardioFrom(program.content));
        setHabits(editableHabits(program.content.habits));
        setDrafts(workouts.map(draftOf));
        setReady(true);
      })
      .catch((err) => live && setLoadError(trainingErrorMessage(err, "Couldn't load the program.")));
    return () => {
      live = false;
    };
  }, [clientProgramId, attempt, today]);

  useEffect(() => {
    if (!client || clientProgramId || !clientUserId) return;
    let live = true;
    db.training
      .listClientPrograms(clientUserId)
      .then((list) => live && setClientPrograms(list))
      // Only the sentence before creating uses it; the server's preview still says what is replaced
      .catch(() => live && setClientPrograms([]));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientProgramId, clientUserId]);

  useEffect(() => {
    if (library?.workouts) setLibWorkouts(library.workouts);
  }, [library?.workouts]);

  useEffect(() => {
    if (!library || libWorkouts) return;
    let live = true;
    setLibError(null);
    db.training
      .listWorkouts()
      .then((list) => live && setLibWorkouts(list))
      .catch((err) => live && setLibError(trainingErrorMessage(err, "Couldn't load your saved workouts.")));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libWorkouts, libAttempt]);

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    setError(null);
  };

  const patchPhase = (id: string, patch: Partial<PhaseDraft>) => edit(() => setPhases((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p))));

  const toggleDay = (phase: PhaseDraft, day: number) => {
    const on = [...phase.on];
    on[day] = !on[day];
    // The day keeps its workout when it's switched off, so switching it back on restores it
    patchPhase(phase.id, { on });
  };

  const setDayWorkout = (phase: PhaseDraft, day: number, value: string) => {
    if (value === NEW_WORKOUT) {
      setBuilder(client ? { kind: 'client-new', phase: phase.id, day } : { kind: 'library-new', phase: phase.id, day });
      return;
    }
    const workout = [...phase.workout];
    workout[day] = value || null;
    patchPhase(phase.id, { workout });
  };

  const putOnDay = (phaseId: string | null, day: number | null, workoutId: string) => {
    if (!phaseId || day == null) return;
    setPhases((prev) =>
      prev.map((p) => (p.id === phaseId ? { ...p, workout: p.workout.map((w, d) => (d === day ? workoutId : w)) } : p))
    );
  };

  const addPhase = () =>
    edit(() =>
      setPhases((prev) => {
        const last = prev[prev.length - 1];
        return [
          ...prev,
          {
            ...emptyPhase(),
            weeks: last && last.state !== 'finished' ? last.weeks : '4',
            on: last ? [...last.on] : Array(7).fill(false),
            workout: last ? [...last.workout] : Array(7).fill(null),
          },
        ];
      })
    );

  // ----- What the selects offer -----
  const options = useMemo(
    () =>
      (client ? drafts.map((d) => ({ id: d.id, name: d.name })) : (libWorkouts ?? []).map((w) => ({ id: w.id, name: w.name }))).sort((a, b) =>
        a.name.localeCompare(b.name)
      ),
    [client, drafts, libWorkouts]
  );
  const optionsReady = !!client || !!libWorkouts;
  const nameOf = (id: string) => options.find((o) => o.id.toLowerCase() === id.toLowerCase())?.name ?? 'a removed workout';

  /** The content as it stands, for the summary line and the workout notes (days without a workout don't count yet) */
  const live: ProgramContent = {
    phases: phases.map((p) =>
      p.state === 'finished' && p.original
        ? p.original
        : {
            name: p.name.trim() || null,
            weeks: Math.min(LIMITS.weeksMax, parseWhole(p.weeks) ?? 0),
            days: p.on.map((on, d) => (on ? p.workout[d] ?? 'pending' : null)),
          }
    ),
    cardio: cardio.on && cardio.days.length > 0 ? { minutes: parseWhole(cardio.minutes) ?? 0, days: cardio.days } : null,
    habits,
  };
  const liveOk = live.phases.every((p) => p.weeks >= 1);

  type Collected = { ok: true; name: string; notes: string | null; content: ProgramContent } | { ok: false; error: string };

  const collect = (): Collected => {
    const cleanName = name.trim().replace(/\s+/g, ' ');
    const known = new Set(options.map((o) => o.id.toLowerCase()));
    for (let i = 0; i < phases.length; i++) {
      const phase = phases[i];
      if (phase.state === 'finished') continue;
      const where = phases.length > 1 ? ` in ${phase.name.trim() || `phase ${i + 1}`}` : '';
      const weeks = parseWhole(phase.weeks);
      if (weeks == null || weeks < 1 || weeks > LIMITS.weeksMax) return { ok: false, error: `Set the weeks${where}: 1 to 52.` };
      if (phase.state === 'now' && weeks < phase.minWeeks) {
        return { ok: false, error: `The current phase is already in week ${phase.minWeeks}, so it needs at least ${phase.minWeeks} weeks.` };
      }
      if (phase.name.trim().length > 40) return { ok: false, error: 'Phase names can be up to 40 characters.' };
      for (let d = 0; d < 7; d++) {
        if (!phase.on[d]) continue;
        const id = phase.workout[d];
        if (!id) return { ok: false, error: `Pick a workout for ${WEEKDAY_LONG[d]}${where}.` };
        if (optionsReady && !known.has(id.toLowerCase())) {
          return {
            ok: false,
            error: client
              ? `${WEEKDAY_LONG[d]}${where} uses a workout that's no longer in this program. Pick another.`
              : `${WEEKDAY_LONG[d]}${where} uses a retired workout. Pick another.`,
          };
        }
      }
    }
    let cardioOut: ProgramContent['cardio'] = null;
    if (cardio.on) {
      const minutes = parseWhole(cardio.minutes);
      if (minutes == null || minutes < 1 || minutes > LIMITS.cardioMinutesMax) return { ok: false, error: 'Cardio needs a number of minutes from 1 to 600.' };
      if (cardio.days.length === 0) return { ok: false, error: 'Pick at least one cardio day.' };
      cardioOut = { minutes, days: [...cardio.days].sort((a, b) => a - b) };
    }
    const habitList = habits.map((h) => ({ key: h.key, name: h.name.trim().replace(/\s+/g, ' '), days: [...h.days].sort((a, b) => a - b) }));
    const habitIssue = habitsProblem(habitList);
    if (habitIssue) return { ok: false, error: habitIssue };
    const content: ProgramContent = {
      phases: phases.map((p) =>
        p.state === 'finished' && p.original
          ? p.original
          : { name: p.name.trim() || null, weeks: parseWhole(p.weeks) ?? 1, days: p.on.map((on, d) => (on ? p.workout[d] : null)) }
      ),
      cardio: cardioOut,
      habits: habitList,
    };
    const problem = programProblem(cleanName, content);
    if (problem) return { ok: false, error: problem };
    if (notes.length > LIMITS.instructionsMax) return { ok: false, error: 'Notes can be up to 2,000 characters.' };
    return { ok: true, name: cleanName, notes: notes.trim() || null, content };
  };

  /** The client's program that ends before this one starts (for "It starts after … ends") */
  const follows = useMemo(() => {
    const before = (clientPrograms ?? [])
      .filter((p) => isLiveProgram(p) && p.end_date < start && p.end_date >= today)
      .sort((a, b) => (a.end_date < b.end_date ? 1 : -1))[0];
    return before?.name ?? null;
  }, [clientPrograms, start, today]);

  const save = async () => {
    const result = collect();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (library) return saveLibrary(result);
    if (!client) return;
    const input: ClientProgramInput = { name: result.name, notes: result.notes, start, content: result.content, workouts: drafts };
    setBusy(true);
    try {
      if (loaded) {
        const preview = await db.training.updateClientProgramPreview(loaded.program.id, input, loaded.program.updated_at ?? '', today);
        const words = [
          changeSentence(preview, { firstName, endDate: loaded.program.end_date }),
          start !== loaded.program.start_date ? `It now starts ${dayShort(start)}.` : null,
          habitChangeSentence(editableHabits(loaded.program.content.habits), result.content.habits ?? [], start, today),
        ];
        setConfirmSave({ input, sentence: words.filter(Boolean).join(' ') });
      } else {
        const preview = await db.training.createClientProgramPreview(client.userId, input, today);
        setConfirmSave({ input, sentence: newProgramSentence(preview, { start, firstName, follows }) });
      }
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't check what saving changes. Try again."));
    }
    setBusy(false);
  };

  const commit = async () => {
    if (!confirmSave || !client) return;
    const { input } = confirmSave;
    setConfirmSave(null);
    setBusy(true);
    try {
      if (loaded) {
        const result = await db.training.updateClientProgram(loaded.program.id, input, loaded.program.updated_at ?? '', today);
        toast.success(`${firstName}'s program saved`);
        client.onSaved(result.client_program_id);
      } else {
        const result = await db.training.createClientProgram(client.userId, input, today);
        toast.success(`${input.name} is on ${firstName}'s calendar`);
        client.onSaved(result.client_program_id);
      }
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save the program. Try again."));
      setBusy(false);
    }
  };

  const saveLibrary = async (result: { name: string; notes: string | null; content: ProgramContent }) => {
    if (!library) return;
    setBusy(true);
    try {
      const input = { name: result.name, notes: result.notes, content: result.content };
      const saved = libProgram && !asCopy ? await db.training.updateProgram(libProgram.id, input) : await db.training.createProgram(input);
      toast.success(libProgram && !asCopy ? 'Program saved' : `${saved.name} added to the library`);
      library.onSaved(saved);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save the program. Try again."));
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!library || !libProgram) return;
    setConfirm(null);
    setBusy(true);
    try {
      await db.training.archiveProgram(libProgram.id);
      toast.success(`${libProgram.name} retired`);
      library.onArchived?.(libProgram.id);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't retire it. Try again."));
      setBusy(false);
    }
  };

  const close = () => {
    if (busy) return;
    if (dirty) setConfirm('discard');
    else onClose();
  };

  // ----- Words -----
  const started = !!loaded && loaded.program.start_date <= today;
  const title = client
    ? loaded
      ? `Edit ${firstName}'s program`
      : `New program for ${firstName}`
    : libProgram
      ? asCopy
        ? 'Copy program'
        : 'Edit program'
      : 'New program';
  const subtitle = client
    ? loaded
      ? `${started ? 'Started' : 'Starts'} ${dayShort(loaded.program.start_date)} · ends ${dayShort(loaded.program.end_date)}`
      : `Starts ${dayShort(start)}`
    : asCopy
      ? 'Made by another coach. Saving makes your own copy.'
      : 'In your library. Clients get their own copy when you give it to them.';
  const saveLabel = client ? (loaded || clientProgramId ? 'Save changes' : 'Create program') : asCopy ? 'Save as my copy' : libProgram ? 'Save program' : 'Add to library';
  const canStartMove = !!client && (!loaded || loaded.program.start_date > today);
  const multi = phases.length > 1;

  const builderDraft = builder?.kind === 'client-edit' ? drafts.find((d) => d.id === builder.id) ?? null : null;
  const builderNote = builderDraft ? workoutPhasesNote(live, builderDraft.id) : null;

  return (
    <Portal>
      <div className="fixed inset-0 z-[65] bg-paper flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label={title}>
        <BuilderHeader
          title={title}
          subtitle={subtitle}
          onBack={close}
          backDisabled={busy}
          width={860}
          action={
            <PillButton onPress={save} disabled={busy || !ready || (!!library && !library.canEdit && !asCopy)}>
              {busy ? 'Saving…' : saveLabel}
            </PillButton>
          }
        />

        <div className="flex-1 overflow-y-auto">
          <div className="max-w-[860px] mx-auto px-4 md:px-6 py-5 space-y-3.5 pb-16">
            {error && (
              <div className="rounded-[12px] border border-danger/25 bg-paper-raised px-4 py-3 text-[13px] text-danger animate-fade-in" role="alert">
                {error}
              </div>
            )}

            {!ready ? (
              loadError ? (
                <Card className="p-5" >
                  <p className="text-sm text-danger" role="alert">
                    {loadError}
                  </p>
                  <button type="button" onClick={() => setAttempt((n) => n + 1)} className="mt-1 min-h-[40px] text-sm font-medium text-ink hover:text-ink-soft">
                    Try again
                  </button>
                </Card>
              ) : (
                <div className="space-y-3.5" aria-label="Loading the program">
                  <Skeleton className="h-[150px] w-full rounded-card" />
                  <Skeleton className="h-[260px] w-full rounded-card" />
                  <Skeleton className="h-[120px] w-full rounded-card" />
                </div>
              )
            ) : (
              <>
                {/* Name, start, notes */}
                <Card className="p-5 space-y-4 animate-fade-in">
                  <div className="flex flex-wrap gap-x-6 gap-y-4">
                    <div className="flex-1 min-w-[240px]">
                      <FieldLabel htmlFor="program-name">Program name</FieldLabel>
                      <TextBox
                        id="program-name"
                        value={name}
                        onChange={(e) => edit(() => setName(e.target.value))}
                        maxLength={120}
                        placeholder="e.g. Upper/Lower 4 days"
                        autoFocus={!libProgram && !clientProgramId}
                        className="w-full !h-[42px] md:!text-[15px]"
                      />
                    </div>
                    {canStartMove && (
                      <div>
                        <FieldLabel htmlFor="program-start">Starts</FieldLabel>
                        <DateField
                          id="program-start"
                          value={start}
                          onChange={(d) => edit(() => setStart(d))}
                          min={today}
                          max={addDays(today, 366)}
                          today={today}
                        />
                      </div>
                    )}
                  </div>
                  <TextArea
                    id="program-notes"
                    label={client ? `Notes for ${firstName}` : 'Notes for the client (optional)'}
                    value={notes}
                    onChange={(v) => edit(() => setNotes(v))}
                    max={LIMITS.instructionsMax}
                    rows={2}
                    placeholder="Shown on their Today screen, e.g. Add 2.5 kg when you hit the top of the rep range on every set."
                  />
                </Card>

                {/* Schedule */}
                <Card className="animate-fade-in">
                  <div className="flex items-baseline justify-between gap-3 px-5 pt-4 pb-1">
                    <h2 className="text-[13px] font-semibold text-ink">Schedule</h2>
                    <span className="text-xs text-ink-muted tabular-nums text-right">{liveOk ? programSummary(live) : 'Set the weeks for each phase'}</span>
                  </div>
                  {library && libError && !libWorkouts && (
                    <div className="px-5 py-2" role="alert">
                      <span className="text-[13px] text-danger">{libError} </span>
                      <button type="button" onClick={() => setLibAttempt((n) => n + 1)} className="text-[13px] font-medium text-ink underline underline-offset-2">
                        Try again
                      </button>
                    </div>
                  )}
                  <div className="divide-y divide-line-divider">
                    {phases.map((phase, i) =>
                      phase.state === 'finished' && phase.original ? (
                        <div key={phase.id} className="px-5 py-3.5 flex flex-col md:flex-row md:items-baseline gap-x-6 gap-y-0.5">
                          <div className="shrink-0">
                            <div className="text-sm font-medium text-ink-soft">
                              Phase {i + 1}
                              {phase.original.name ? ` · ${phase.original.name}` : ''} · {plural(phase.original.weeks, 'week')}
                            </div>
                            <div className="text-xs text-ink-muted">Finished. It stays as it was.</div>
                          </div>
                          <div className="md:ml-auto md:text-right text-xs text-ink-muted min-w-0">{phaseDaysLine(phase.original, nameOf)}</div>
                        </div>
                      ) : (
                        <PhaseEditor
                          key={phase.id}
                          phase={phase}
                          index={i}
                          multi={multi}
                          canRemove={multi && phase.state !== 'now'}
                          options={options}
                          optionsLoading={!optionsReady && !libError}
                          clientMode={!!client}
                          onRename={(v) => patchPhase(phase.id, { name: v })}
                          onWeeks={(v) => patchPhase(phase.id, { weeks: v })}
                          onToggle={(d) => toggleDay(phase, d)}
                          onWorkout={(d, v) => setDayWorkout(phase, d, v)}
                          onRemove={() => edit(() => setPhases((prev) => prev.filter((p) => p.id !== phase.id)))}
                        />
                      )
                    )}
                  </div>
                  {phases.length < LIMITS.phasesMax && (
                    <AddRow onPress={addPhase} className="w-full border-t border-line-divider rounded-b-card">
                      Add a phase
                      <span className="text-xs font-normal text-ink-muted">copies the days of the last one</span>
                    </AddRow>
                  )}
                </Card>

                {/* Cardio and habits */}
                <Card className="animate-fade-in">
                  <div className="px-5 pt-4 pb-1">
                    <h2 className="text-[13px] font-semibold text-ink">Cardio and habits</h2>
                    <p className="text-xs text-ink-muted">{client ? `${firstName} ticks these in the app.` : 'Clients tick these in the app.'}</p>
                  </div>
                  {(cardio.on || habits.length > 0) && (
                    <div className="divide-y divide-line-divider">
                      {cardio.on && (
                        <div className="px-5 py-3 flex items-center gap-x-3 gap-y-2 flex-wrap animate-entry-in">
                          <span className="w-[72px] text-sm font-medium text-ink">Cardio</span>
                          <span className="flex items-center gap-1.5">
                            <NumBox value={cardio.minutes} onChange={(v) => edit(() => setCardio((c) => ({ ...c, minutes: v })))} width="w-[52px]" aria-label="Cardio minutes" />
                            <span className="text-xs text-ink-muted">min</span>
                          </span>
                          <DayToggles
                            on={Array.from({ length: 7 }, (_, d) => cardio.days.includes(d + 1))}
                            onToggle={(d) =>
                              edit(() =>
                                setCardio((c) => ({ ...c, days: c.days.includes(d + 1) ? c.days.filter((x) => x !== d + 1) : [...c.days, d + 1] }))
                              )
                            }
                            label="Cardio days"
                          />
                          <RemoveButton label="Remove cardio" onPress={() => edit(() => setCardio((c) => ({ ...c, on: false })))} className="ml-auto" />
                        </div>
                      )}
                      {habits.map((habit, i) => (
                        <div key={habit.key} className="px-5 py-3 flex items-center gap-x-3 gap-y-2 flex-wrap animate-entry-in">
                          <TextBox
                            value={habit.name}
                            onChange={(e) => edit(() => setHabits((prev) => prev.map((h) => (h.key === habit.key ? { ...h, name: e.target.value } : h))))}
                            maxLength={HABIT_LIMITS.nameMax}
                            placeholder="e.g. 10,000 steps"
                            aria-label={`Habit ${i + 1}`}
                            autoFocus={focusHabit === habit.key}
                            className="flex-1 min-w-[180px]"
                          />
                          <DayToggles
                            on={Array.from({ length: 7 }, (_, d) => habit.days.includes(d + 1))}
                            onToggle={(d) =>
                              edit(() =>
                                setHabits((prev) =>
                                  prev.map((h) =>
                                    h.key === habit.key
                                      ? { ...h, days: h.days.includes(d + 1) ? h.days.filter((x) => x !== d + 1) : [...h.days, d + 1] }
                                      : h
                                  )
                                )
                              )
                            }
                            label={`Days for ${habit.name.trim() || `habit ${i + 1}`}`}
                          />
                          <RemoveButton
                            label={`Remove ${habit.name.trim() || `habit ${i + 1}`}`}
                            onPress={() => edit(() => setHabits((prev) => prev.filter((h) => h.key !== habit.key)))}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  {!cardio.on && habits.length === 0 && (
                    <p className="px-5 pt-1 pb-2 text-[13px] text-ink-muted">None yet. A habit is a daily tick box, like Creatine or 10,000 steps.</p>
                  )}
                  <div className="border-t border-line-divider flex flex-wrap">
                    {!cardio.on && (
                      <AddRow onPress={() => edit(() => setCardio((c) => ({ ...c, on: true })))}>Add cardio</AddRow>
                    )}
                    <AddRow
                      disabled={habits.length >= HABIT_LIMITS.perProgram}
                      onPress={() => {
                        const key = newUuid();
                        setFocusHabit(key);
                        edit(() => setHabits((prev) => [...prev, { key, name: '', days: [1, 2, 3, 4, 5, 6, 7] }]));
                      }}
                    >
                      {habits.length >= HABIT_LIMITS.perProgram ? `Up to ${HABIT_LIMITS.perProgram} habits` : 'Add a habit'}
                    </AddRow>
                  </div>
                </Card>

                {/* The program's own workouts */}
                {client && (
                  <Card className="animate-fade-in">
                    <div className="px-5 pt-4 pb-1">
                      <h2 className="text-[13px] font-semibold text-ink">Workouts in this program</h2>
                      <p className="text-xs text-ink-muted">{firstName}'s own copies. Changing one never touches your library.</p>
                    </div>
                    {drafts.length === 0 ? (
                      <p className="px-5 pt-1 pb-3 text-[13px] text-ink-muted">No workouts yet. Add one here, or pick New workout on a training day.</p>
                    ) : (
                      <div className="divide-y divide-line-divider">
                        {drafts.map((d) => {
                          const note = workoutPhasesNote(live, d.id);
                          return (
                            <ListRow
                              key={d.id}
                              title={d.name}
                              meta={note ? `${workoutLine(d.blocks)} · ${note}` : workoutLine(d.blocks)}
                              onPress={() => setBuilder({ kind: 'client-edit', id: d.id })}
                            />
                          );
                        })}
                      </div>
                    )}
                    <div className="border-t border-line-divider px-5 flex items-center gap-x-5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setBuilder({ kind: 'client-new', phase: null, day: null })}
                        className="min-h-[48px] flex items-center gap-2 text-sm font-medium text-ink hover:text-ink-soft transition-colors duration-150"
                      >
                        <svg className="w-[15px] h-[15px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
                          <path d="M12 5v14M5 12h14" />
                        </svg>
                        New workout
                      </button>
                      <button type="button" onClick={() => setCopyFrom('library')} className="min-h-[48px] text-sm font-medium text-ink-soft hover:text-ink transition-colors duration-150">
                        Copy from your library
                      </button>
                      <button type="button" onClick={() => setCopyFrom('client')} className="min-h-[48px] text-sm font-medium text-ink-soft hover:text-ink transition-colors duration-150">
                        Copy from another client
                      </button>
                    </div>
                  </Card>
                )}

                {client ? (
                  <p className="px-1 text-[13px] text-ink-muted leading-relaxed">
                    {loaded
                      ? `Saving rebuilds ${firstName}'s workouts from today on, and shows you how many before anything changes. Workouts ${firstName} has done or started stay as they are, and so do workouts ${firstName} added.`
                      : `Creating shows you the dates and how many workouts ${firstName} gets before anything is saved.`}
                  </p>
                ) : (
                  libProgram &&
                  library?.canEdit &&
                  library.onArchived && (
                    <button type="button" onClick={() => setConfirm('archive')} disabled={busy} className="min-h-[44px] text-[13px] font-medium text-danger hover:opacity-80">
                      Retire this program
                    </button>
                  )
                )}
              </>
            )}
          </div>
        </div>

        {builder?.kind === 'library-new' && (
          <WorkoutBuilder
            target={{ kind: 'template', workout: null, canEdit: true }}
            exercises={exercises}
            today={today}
            onClose={() => setBuilder(null)}
            onExerciseCreated={onExerciseCreated}
            onSaved={(saved) => {
              if (saved) {
                setLibWorkouts((prev) => [...(prev ?? []), saved]);
                library?.onWorkoutCreated?.(saved);
                putOnDay(builder.phase, builder.day, saved.id);
                setDirty(true);
              }
              setBuilder(null);
            }}
          />
        )}

        {(builder?.kind === 'client-new' || (builder?.kind === 'client-edit' && builderDraft)) && (
          <WorkoutBuilder
            target={{
              kind: 'client',
              workout: builderDraft,
              clientName: firstName,
              context: `Part of ${name.trim() || 'this program'}. It's saved when you save the program.`,
              saveLabel: builder.kind === 'client-new' ? 'Add to program' : 'Done',
              commit: async (draft) => {
                if (builder.kind === 'client-new') {
                  setDrafts((prev) => [...prev, draft]);
                  putOnDay(builder.phase, builder.day, draft.id);
                } else {
                  setDrafts((prev) => prev.map((d) => (d.id === draft.id ? draft : d)));
                }
                setDirty(true);
                setError(null);
              },
              onRemove:
                builderDraft && builderNote === 'not on the schedule'
                  ? () => {
                      setDrafts((prev) => prev.filter((d) => d.id !== builderDraft.id));
                      setDirty(true);
                      setBuilder(null);
                    }
                  : undefined,
            }}
            exercises={exercises}
            today={today}
            onClose={() => setBuilder(null)}
            onExerciseCreated={onExerciseCreated}
            onSaved={() => setBuilder(null)}
          />
        )}

        {client && (
          <>
            <LibraryWorkoutSheet
              open={copyFrom === 'library'}
              subtitle={`${firstName} gets a copy. Your library workout stays as it is.`}
              onClose={() => setCopyFrom(null)}
              onPick={(w) => {
                setCopyFrom(null);
                edit(() => setDrafts((prev) => [...prev, copyAsDraft(w, w.id, newUuid)]));
                toast.success(`${w.name} added to this program`);
              }}
            />
            <CopyFromClientSheet
              open={copyFrom === 'client'}
              excludeUserId={client.userId}
              onClose={() => setCopyFrom(null)}
              onPick={(w) => {
                setCopyFrom(null);
                edit(() => setDrafts((prev) => [...prev, copyAsDraft(w, w.source_workout_id, newUuid)]));
                toast.success(`${w.name} added to this program`);
              }}
            />
          </>
        )}

        <ConfirmDialog
          open={!!confirmSave}
          title={loaded ? `Save changes to ${firstName}'s program?` : `Create ${confirmSave?.input.name ?? 'this program'} for ${firstName}?`}
          message={confirmSave?.sentence}
          confirmLabel={loaded ? 'Save' : 'Create program'}
          cancelLabel="Keep editing"
          onConfirm={commit}
          onCancel={() => setConfirmSave(null)}
        />
        <ConfirmDialog
          open={confirm === 'archive'}
          title={`Retire ${libProgram?.name ?? 'this program'}?`}
          message="It leaves the library and can't be given to clients again. Clients already on it keep going."
          confirmLabel="Retire"
          destructive
          onConfirm={archive}
          onCancel={() => setConfirm(null)}
        />
        <ConfirmDialog
          open={confirm === 'discard'}
          title="Leave without saving?"
          message="Your changes to this program will be lost."
          confirmLabel="Leave"
          cancelLabel="Keep editing"
          destructive
          onConfirm={onClose}
          onCancel={() => setConfirm(null)}
        />
      </div>
    </Portal>
  );
}

// ============================================
// ONE PHASE
// ============================================

interface PhaseEditorProps {
  phase: PhaseDraft;
  index: number;
  multi: boolean;
  canRemove: boolean;
  options: { id: string; name: string }[];
  optionsLoading: boolean;
  clientMode: boolean;
  onRename: (v: string) => void;
  onWeeks: (v: string) => void;
  onToggle: (day: number) => void;
  onWorkout: (day: number, value: string) => void;
  onRemove: () => void;
}

function PhaseEditor({ phase, index, multi, canRemove, options, optionsLoading, clientMode, onRename, onWeeks, onToggle, onWorkout, onRemove }: PhaseEditorProps) {
  const known = new Set(options.map((o) => o.id.toLowerCase()));
  const weeksWords =
    phase.state === 'now'
      ? `weeks · now in week ${phase.minWeeks}`
      : phase.state === 'skipped'
        ? "weeks · won't run, the program ends first"
        : 'weeks';
  return (
    <div className="px-5 py-4 space-y-3.5">
      <div>
        {multi && <div className="text-[11px] text-ink-muted mb-1">Phase {index + 1}</div>}
        <div className="flex items-center gap-2 flex-wrap">
          {multi ? (
            <TextBox
              value={phase.name}
              onChange={(e) => onRename(e.target.value)}
              placeholder={`Phase ${index + 1}`}
              maxLength={40}
              aria-label={`Phase ${index + 1} name`}
              className="w-full sm:w-[220px]"
            />
          ) : (
            <span className="text-[13px] text-ink-soft">Runs for</span>
          )}
          <span className="flex items-center gap-2">
            <NumBox value={phase.weeks} onChange={onWeeks} width="w-[52px]" aria-label={`Weeks${multi ? ` in phase ${index + 1}` : ''}`} />
            <span className="text-[13px] text-ink-muted">{weeksWords}</span>
          </span>
          {canRemove && (
            <button type="button" onClick={onRemove} className="ml-auto min-h-[36px] text-[13px] font-medium text-ink-muted hover:text-ink transition-colors duration-150">
              Remove
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-x-3 gap-y-1.5 flex-wrap">
        <span className="w-[92px] text-xs text-ink-muted">Training days</span>
        <DayToggles on={phase.on} onToggle={onToggle} label={`Training days${multi ? ` in phase ${index + 1}` : ''}`} />
      </div>

      {phase.on.some(Boolean) && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
          {phase.on.map((on, d) => {
            if (!on) return null;
            const value = phase.workout[d] ?? '';
            return (
              <div key={d} className="min-w-0 animate-fade-in">
                <label htmlFor={`phase-${phase.id}-day-${d}`} className="block text-[11px] text-ink-muted mb-1">
                  {WEEKDAY_LONG[d]}
                </label>
                <SelectBox
                  id={`phase-${phase.id}-day-${d}`}
                  value={value}
                  onChange={(e) => onWorkout(d, e.target.value)}
                  disabled={optionsLoading}
                  aria-label={`Workout on ${WEEKDAY_LONG[d]}`}
                >
                  <option value="">{optionsLoading ? 'Loading…' : 'Choose…'}</option>
                  {value && !known.has(value.toLowerCase()) && !optionsLoading && (
                    <option value={value}>{clientMode ? 'Not in this program' : 'Retired workout'}</option>
                  )}
                  {options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                  <option value={NEW_WORKOUT}>New workout…</option>
                </SelectBox>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
