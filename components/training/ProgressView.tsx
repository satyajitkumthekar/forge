/**
 * ProgressView - Progress, for a client (Train) and for a coach looking at a
 * client (their training page). The same four things for both:
 *   - body weight: the latest weigh-in, its 30-day change and a small line
 *     of the last 90 days. A tap opens the full chart in place (30 days,
 *     90 days or a year; each dot can be tapped).
 *   - "Progress pictures", one row that opens a window of its own
 *   - food: two small heat maps, calories and protein (FoodHeat)
 *   - the exercises, This program | All time: each row the name and a small
 *     line of its last workouts' top sets. A row opens the exercise's page
 *     (the coach gets it as a pop-up).
 * The coach picks which program the exercises cover: any of the client's
 * programs, the current one to start with, or All time.
 *
 * For a program still running the coach's list is also where the targets
 * are set: every weighted exercise of the program has a Target switch (ones
 * not done yet are listed too), and under an exercise with the target on,
 * the line the client will read. A click edits it in place. "Reset targets"
 * has Claude draft them all again from the client's numbers. Nothing is
 * saved until Save, which saves everything at once as one change to the
 * program (the same save as the workout builder's, so upcoming days pick
 * it up). A line the app works out by itself is only saved if it is changed.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import ExerciseHistory, { ExerciseHistoryPage } from '@/components/training/ExerciseHistory';
import FoodHeat, { type FoodTargets } from '@/components/training/FoodHeat';
import ProgressPhotosRow from '@/components/training/ProgressPhotos';
import TrendChart from '@/components/training/TrendChart';
import { SelectBox } from '@/components/training/admin/fields';
import { CloseButton, ExerciseDialogFrame } from '@/components/training/admin/ExerciseProgressDialog';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { api } from '@/lib/api';
import { db } from '@/lib/database';
import { getCached, setCached, CACHE_KEYS } from '@/lib/enhanced-cache';
import { clientProgramInput } from '@/lib/db-training';
import { toast } from '@/lib/toast';
import type { WeightTrend } from '@/lib/db-weight';
import type { ClientProgram, ClientWorkout, Equipment, ProgressExercise, TargetNote, TrainingProgress } from '@/types/training';
import { shortSpan } from '@/utils/client-program';
import { addDays, dayMonth, dayShort, isLiveProgram, isTextOnly, trainingErrorMessage } from '@/utils/training';
import { exerciseSummary, programPeriod, sparkValues, type DateWindow, type ExerciseSummary } from '@/utils/training-progress';
import {
  TARGET_NOTE_MAX,
  liveTargetNote,
  programNotes,
  programTargets,
  targetAsk,
  targetContext,
  targetNote,
  withTargetNotes,
  withTargets,
  type ProgramTarget,
} from '@/utils/training-workout';
import { useWeightUnit } from '@/lib/weight-unit';
import { changeInDays, changeOver, chartPoints, weightWords, windowed } from '@/utils/weight';

interface ProgressViewProps {
  userId: string;
  today: string;
  /** Change to reload (after a workout is finished) */
  refreshKey?: number;
  /** The client's own Progress, or a coach looking at a client */
  who?: 'client' | 'coach';
  /** Coach: the client's food targets, for the food heat maps */
  foodTargets?: FoodTargets | null;
  /** Coach: the program was saved here (targets), so the page reloads its copy */
  onChanged?: () => void;
}

type Filter = 'program' | 'all';

/** The small line on the weight card: the last 90 days of weigh-ins */
const MINI_DAYS = 90;
const ALL_TIME = 'all';

/** Weigh-ins reach back 400 days, so the change before an old last one is right too */
const WEIGHT_DAYS = 400;

/** The client's weigh-ins: their latest ever, and the last 400 days */
function useBodyWeight(userId: string, today: string, refreshKey: number) {
  const [state, setState] = useState<{ trend: WeightTrend | null; loaded: boolean; failed: boolean }>(() => {
    const kept = getCached<{ trend: WeightTrend | null }>(CACHE_KEYS.progressWeight(userId));
    return { trend: kept?.trend ?? null, loaded: !!kept, failed: false };
  });
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setState((s) => ({ ...s, failed: false, loaded: s.loaded && !s.failed }));
    try {
      const trends = await db.weight.trends([userId], addDays(today, -WEIGHT_DAYS));
      if (id === request.current) {
        setState({ trend: trends.get(userId) ?? null, loaded: true, failed: false });
        setCached(CACHE_KEYS.progressWeight(userId), { trend: trends.get(userId) ?? null });
      }
    } catch (err) {
      console.error('[Progress] Weigh-ins failed:', err);
      if (id === request.current) setState({ trend: null, loaded: true, failed: true });
    }
  }, [userId, today]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  return { ...state, reload: load };
}

export default function ProgressView({ userId, today, refreshKey = 0, who = 'client', foodTargets, onChanged }: ProgressViewProps) {
  // Last time's numbers show at once; the fresh ones replace them
  const [data, setData] = useState<TrainingProgress | null>(() => getCached<TrainingProgress>(CACHE_KEYS.trainingProgress(userId)));
  const [error, setError] = useState<string | null>(null);
  // null until the switch is touched: then "This program" when it has anything
  const [filter, setFilter] = useState<Filter | null>(null);
  const [open, setOpen] = useState<{ exercise: ProgressExercise; period: DateWindow } | null>(null);
  const weight = useBodyWeight(userId, today, refreshKey);
  const request = useRef(0);
  // The coach's picker: the client's programs that have started, latest first
  const [programs, setPrograms] = useState<ClientProgram[]>([]);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (who !== 'coach') return;
    let live = true;
    // Without the list the picker still offers the current program and All time
    db.training
      .listClientPrograms(userId)
      .then((list) => live && setPrograms(list.filter((p) => isLiveProgram(p) && p.start_date <= today)))
      .catch((err) => console.error('[Progress] Programs failed:', err));
    return () => {
      live = false;
    };
  }, [who, userId, today, refreshKey]);

  const load = useCallback(async () => {
    const id = ++request.current;
    setError(null);
    try {
      const progress = await db.training.progress(userId, today);
      if (id === request.current) {
        setData(progress);
        setCached(CACHE_KEYS.trainingProgress(userId), progress);
      }
    } catch (err) {
      console.error('[Progress] Load failed:', err);
      if (id === request.current) setError(trainingErrorMessage(err, "Couldn't load progress."));
    }
  }, [userId, today]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const currentPeriod = useMemo(() => (data ? programPeriod(data) : null), [data]);
  const currentId = data?.current_program?.id ?? null;
  // The coach's choice: a program's id or All time; the current program until they pick
  const choice = who === 'coach' ? picked ?? currentId ?? ALL_TIME : null;
  const chosenProgram = choice && choice !== ALL_TIME && choice !== currentId ? programs.find((p) => p.id === choice) ?? null : null;
  // An earlier program is its dates; the current one also keeps to its own exercises
  const period = useMemo<DateWindow>(
    () => (chosenProgram ? { from: chosenProgram.start_date, to: chosenProgram.end_date } : currentPeriod),
    [chosenProgram, currentPeriod]
  );

  // Every exercise with a workout in the view, latest first
  const lists = useMemo(() => {
    const empty = { program: [] as Row[], all: [] as Row[] };
    if (!data) return empty;
    const programIds = new Set(data.program_exercise_ids);
    const rows = (inProgram: boolean): Row[] =>
      data.exercises
        // A walk is ticked, not measured, so it has no top set to chart
        .filter((e) => !isTextOnly(e))
        .filter((e) => !inProgram || chosenProgram !== null || programIds.has(e.exercise_id))
        .map((exercise) => ({ exercise, summary: exerciseSummary(exercise, inProgram ? period : null) }))
        .filter((r): r is Row => r.summary !== null)
        .sort((a, b) => (a.summary.latest.session.date < b.summary.latest.session.date ? 1 : -1));
    return { program: period ? rows(true) : [], all: rows(false) };
  }, [data, period, chosenProgram]);

  // The coach's target switches: for the chosen program while it still runs.
  // Without its workouts (or the list of programs) there are no switches.
  const targetProgram =
    who === 'coach' && choice && choice !== ALL_TIME ? programs.find((p) => p.id === choice && p.end_date >= today) ?? null : null;
  const targetProgramId = targetProgram?.id ?? null;
  const [programWorkouts, setProgramWorkouts] = useState<{ programId: string; list: ClientWorkout[]; equipment: Map<string, Equipment | null> } | null>(null);
  /** Switches changed and not saved yet: exercise id to on or off */
  const [targetEdits, setTargetEdits] = useState<Map<string, boolean>>(new Map());
  /** Target lines typed or drafted and not saved yet: exercise id to words */
  const [textEdits, setTextEdits] = useState<Map<string, string>>(new Map());
  const [savingTargets, setSavingTargets] = useState(false);
  const [targetError, setTargetError] = useState<string | null>(null);
  /** Claude is drafting */
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const unit = useWeightUnit();
  /** The program on screen, so a late draft for another one is dropped */
  const shownProgram = useRef<string | null>(null);
  shownProgram.current = targetProgramId;

  // Another program: what was switched for the last one is dropped (the
  // picker is held while anything waits to be saved, so nothing is lost)
  useEffect(() => {
    setTargetEdits(new Map());
    setTextEdits(new Map());
    setTargetError(null);
    setWriteError(null);
    setWriting(false);
  }, [targetProgramId]);

  useEffect(() => {
    if (!targetProgramId) return;
    let live = true;
    db.training
      .listProgramWorkouts(targetProgramId)
      .then(async (list) => {
        // Dumbbell or not decides the size of the next step in the app's own line
        const ids = Array.from(new Set(list.flatMap((w) => w.blocks.map((b) => b.exercise_id))));
        const rows = ids.length > 0 ? await db.training.exerciseNotes(ids) : [];
        if (live) setProgramWorkouts({ programId: targetProgramId, list, equipment: new Map(rows.map((r) => [r.id, r.equipment])) });
      })
      .catch((err) => console.error('[Progress] Program workouts failed:', err));
    return () => {
      live = false;
    };
  }, [targetProgramId, refreshKey]);

  const targetWorkouts = programWorkouts && programWorkouts.programId === targetProgramId ? programWorkouts.list : null;
  const targets = useMemo(() => (targetWorkouts ? programTargets(targetWorkouts) : null), [targetWorkouts]);
  const targetById = useMemo(() => new Map((targets ?? []).map((t) => [t.exercise_id, t])), [targets]);
  const savedNotes = useMemo(() => programNotes(targetWorkouts ?? [], userId), [targetWorkouts, userId]);
  const sessionsById = useMemo(() => new Map((data?.exercises ?? []).map((e) => [e.exercise_id, e.sessions])), [data]);
  /** Each exercise's line as saved: the coach's words while they stand, else
   *  what the app works out from the numbers */
  const lines = useMemo(() => {
    const out = new Map<string, TargetLineState>();
    if (!targetProgram || !targetWorkouts) return out;
    for (const t of targets ?? []) {
      const sessions = sessionsById.get(t.exercise_id) ?? [];
      const context = targetContext(t.exercise_id, targetWorkouts, sessions, targetProgram.start_date);
      if (!context) continue;
      const equipment = programWorkouts?.equipment.get(t.exercise_id);
      out.set(t.exercise_id, {
        context,
        equipment,
        sessions,
        note: liveTargetNote(savedNotes.get(t.exercise_id), userId, context.lastDone),
        auto: targetNote({ ...context.block, auto_target: true }, context.past, unit, equipment) ?? '',
      });
    }
    return out;
  }, [targets, targetProgram, targetWorkouts, programWorkouts, sessionsById, savedNotes, userId, unit]);

  /** What Save would write for the lines: a note, or null to go back to the app's own */
  const noteChanges = () => {
    const out = new Map<string, TargetNote | null>();
    for (const [id, typed] of textEdits) {
      const line = lines.get(id);
      const saved = targetById.get(id);
      if (!line || !saved || !(targetEdits.get(id) ?? saved.state !== 'off')) continue;
      const text = typed.trim();
      const own = !text || text === line.auto;
      if (line.note ? text === line.note.text : own) continue;
      out.set(id, own ? null : { text, on: today, after: line.context.lastDone, for: userId });
    }
    return out;
  };

  const undoTargets = () => {
    setTargetEdits(new Map());
    setTextEdits(new Map());
    setTargetError(null);
  };

  /** Claude drafts the line of every exercise that has a target on and has
   *  been done. What the coach has typed and not saved is left as typed. */
  const resetTargets = async () => {
    if (!targetProgram || writing || savingTargets) return;
    const asks = (targets ?? []).flatMap((t) => {
      const line = lines.get(t.exercise_id);
      const on = targetEdits.get(t.exercise_id) ?? t.state !== 'off';
      if (!on || !line || line.sessions.length === 0 || textEdits.has(t.exercise_id)) return [];
      return [targetAsk(t.exercise_id, t.name, line.context, line.sessions, savedNotes.get(t.exercise_id), unit, line.equipment)];
    });
    if (asks.length === 0) {
      toast.info('Nothing to write yet. Switch a target on for an exercise they have done.');
      return;
    }
    const programId = targetProgram.id;
    setWriting(true);
    setWriteError(null);
    try {
      const { targets: drafts } = await api.writeTargets({ unit, today, exercises: asks });
      if (shownProgram.current !== programId) return;
      setTextEdits((prev) => {
        const next = new Map(prev);
        // Anything typed while waiting stays
        for (const d of drafts) if (!next.has(d.exercise_id)) next.set(d.exercise_id, d.target);
        return next;
      });
    } catch (err) {
      console.error('[Progress] Writing targets failed:', err);
      if (shownProgram.current === programId) setWriteError("Couldn't write the targets. Try again.");
    } finally {
      if (shownProgram.current === programId) setWriting(false);
    }
  };

  const flipTarget = (id: string) => {
    const saved = targetById.get(id);
    if (!saved || savingTargets) return;
    setTargetError(null);
    setTargetEdits((prev) => {
      const next = new Map(prev);
      const want = !(prev.get(id) ?? saved.state !== 'off');
      // Back to how it is saved: nothing to save for this one
      if (saved.state === (want ? 'on' : 'off')) next.delete(id);
      else next.set(id, want);
      return next;
    });
  };

  const saveTargets = async () => {
    const notes = noteChanges();
    const changed = new Set([...targetEdits.keys(), ...notes.keys()]).size;
    if (!targetProgram || !targetWorkouts || changed === 0 || savingTargets) return;
    setSavingTargets(true);
    setTargetError(null);
    try {
      const workouts = withTargetNotes(withTargets(clientProgramInput(targetProgram, targetWorkouts).workouts, targetEdits), notes);
      const result = await db.training.updateClientProgram(
        targetProgram.id,
        clientProgramInput(targetProgram, targetWorkouts, { workouts }),
        targetProgram.updated_at ?? '',
        today
      );
      // What was saved shows straight away; the reload that follows confirms it
      setPrograms((list) => list.map((p) => (p.id === targetProgram.id ? { ...p, updated_at: result.updated_at } : p)));
      const list = withTargetNotes(withTargets(targetWorkouts, targetEdits), notes);
      setProgramWorkouts((was) => ({ programId: targetProgram.id, list, equipment: was?.equipment ?? new Map() }));
      toast.success(changed === 1 ? 'Target saved' : 'Targets saved');
      undoTargets();
      onChanged?.();
    } catch (err) {
      console.error('[Progress] Targets failed:', err);
      setTargetError(trainingErrorMessage(err, "Couldn't save the targets. Try again."));
    } finally {
      setSavingTargets(false);
    }
  };

  if (error && !data) {
    return (
      <Card className={`px-4 py-10 text-center ${who === 'coach' ? 'max-w-2xl' : ''}`}>
        <p className="text-sm text-ink" role="alert">
          {error}
        </p>
        <Button variant="secondary" size="sm" className="mt-4" onClick={load}>
          Try again
        </Button>
      </Card>
    );
  }

  if (!data) return <ProgressSkeleton narrow={who === 'coach'} />;

  const hasProgramView = currentPeriod !== null && data.program_exercise_ids.length > 0;
  const view: Filter =
    who === 'coach'
      ? choice !== ALL_TIME && period
        ? 'program'
        : 'all'
      : !hasProgramView
        ? 'all'
        : filter ?? (lists.program.length > 0 ? 'program' : 'all');
  // The picker's programs: the list, and the current one even if the list didn't load
  const options = [
    ...(data.current_program && !programs.some((p) => p.id === currentId)
      ? [{ id: data.current_program.id, name: data.current_program.name, start_date: data.current_program.start_date, end_date: data.current_program.end_date }]
      : []),
    ...programs,
  ];
  const rows = view === 'program' ? lists.program : lists.all;
  const nothingYet = lists.all.length === 0;
  // The switches show on the program's own list; exercises of it not done yet come after the rest
  const switching = view === 'program' && targets !== null && targets.length > 0;
  const notDoneYet = switching ? (targets ?? []).filter((t) => !rows.some((r) => r.exercise.exercise_id === t.exercise_id)) : [];
  const targetOn = (t: ProgramTarget) => targetEdits.get(t.exercise_id) ?? t.state !== 'off';
  const unsaved = new Set([...targetEdits.keys(), ...noteChanges().keys()]).size;
  /** The editable line under an exercise whose target is on */
  const targetLine = (t: ProgramTarget | undefined) => {
    const line = t && targetOn(t) ? lines.get(t.exercise_id) : undefined;
    if (!t || !line) return null;
    const typed = textEdits.get(t.exercise_id);
    return (
      <TargetLine
        value={typed ?? line.note?.text ?? line.auto}
        placeholder={line.auto || 'Write a target…'}
        setOn={typed === undefined ? line.note?.on ?? null : null}
        name={t.name}
        busy={savingTargets}
        onChange={(text) => {
          setTargetError(null);
          setTextEdits((prev) => new Map(prev).set(t.exercise_id, text));
        }}
        // Emptied or typed back to what it was: the line returns. Clearing
        // saved words puts the app's own line in their place.
        onDone={() => {
          const text = textEdits.get(t.exercise_id)?.trim();
          if (text === undefined) return;
          const unchanged = text === (line.note?.text ?? line.auto) || (!text && !line.note);
          if (!unchanged && text) return;
          setTextEdits((prev) => {
            const next = new Map(prev);
            if (unchanged) next.delete(t.exercise_id);
            else next.set(t.exercise_id, line.auto);
            return next;
          });
        }}
      />
    );
  };

  return (
    // A phone-sized column: on the coach's wide page it keeps rows readable
    <div className={`space-y-5 ${who === 'coach' ? 'max-w-2xl' : ''}`}>
      {error && (
        <p className="text-[13px] text-danger" role="alert">
          {error}
        </p>
      )}

      <WeightCard weight={weight} today={today} />

      <ProgressPhotosRow userId={userId} today={today} who={who} />

      <FoodHeat userId={userId} today={today} who={who} targets={foodTargets} refreshKey={refreshKey} />

      <section>
        <div className="flex items-center justify-between gap-3 mx-0.5 mb-2 min-h-[28px]">
          <h3 className="text-[13px] font-semibold text-ink">Exercises</h3>
          {who === 'coach' && options.length > 0 && (
            <div style={{ width: 370, maxWidth: '78%' }}>
              <SelectBox
                value={choice ?? ALL_TIME}
                onChange={(e) => setPicked(e.target.value)}
                aria-label="Which program the exercises cover"
                disabled={unsaved > 0 || writing}
                title={unsaved > 0 ? 'Save or undo the target changes first' : undefined}
              >
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {shortSpan(p.start_date, p.end_date)}
                  </option>
                ))}
                <option value={ALL_TIME}>All time</option>
              </SelectBox>
            </div>
          )}
          {who === 'client' && hasProgramView && !nothingYet && (
            <SegmentedControl
              options={[
                { value: 'program', label: 'This program' },
                { value: 'all', label: 'All time' },
              ]}
              value={view}
              onChange={(v) => setFilter(v as Filter)}
            />
          )}
        </div>

        {rows.length === 0 && notDoneYet.length === 0 ? (
          <Card className="px-4 py-8 text-center">
            <p className="text-sm font-medium text-ink">
              {nothingYet ? 'No workouts yet' : chosenProgram ? 'Nothing logged in this program' : 'Nothing logged in this program yet'}
            </p>
            <p className="text-xs text-ink-muted mt-1 max-w-xs mx-auto">
              {!nothingYet
                ? 'All time shows every exercise done before it.'
                : who === 'client'
                  ? 'Tick your sets during a workout and your numbers show up here.'
                  : 'Numbers show up here as soon as sets are ticked.'}
            </p>
          </Card>
        ) : (
          <Card className="overflow-hidden divide-y divide-line-divider">
            {switching && (
              <div className="flex items-center justify-between gap-3 px-4 pt-2 pb-1.5">
                <button
                  type="button"
                  onClick={resetTargets}
                  disabled={writing || savingTargets}
                  className="text-xs font-medium text-ink-soft hover:text-ink transition-colors duration-150 disabled:text-ink-muted disabled:cursor-wait"
                >
                  {writing ? 'Writing targets…' : 'Reset targets'}
                </button>
                <span className="text-center text-[11px] text-ink-muted" style={{ width: TARGET_COLUMN }} aria-hidden="true">
                  Target
                </span>
              </div>
            )}
            {switching && writeError && (
              <p className="px-4 py-2 text-xs text-danger" role="alert">
                {writeError}
              </p>
            )}
            {rows.map(({ exercise, summary }) => {
              const target = switching ? targetById.get(exercise.exercise_id) : undefined;
              const row = (
                <button
                  key={exercise.exercise_id}
                  type="button"
                  onClick={() => setOpen({ exercise, period: view === 'program' ? period : null })}
                  className="w-full flex items-center gap-4 min-h-[52px] px-4 py-2 text-left hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
                >
                  <span className="flex-1 min-w-0 text-sm font-medium text-ink break-words">{exercise.name}</span>
                  <Sparkline values={sparkValues(exercise, summary)} />
                </button>
              );
              if (!switching) return row;
              return (
                <div key={exercise.exercise_id}>
                  <div className="flex items-start">
                    <div className="flex-1 min-w-0">{row}</div>
                    <TargetSwitch target={target} on={target ? targetOn(target) : false} name={exercise.name} busy={savingTargets} onFlip={flipTarget} />
                  </div>
                  {targetLine(target)}
                </div>
              );
            })}
            {notDoneYet.map((t) => (
              <div key={t.exercise_id}>
                <div className="flex items-start">
                  <div className="flex-1 min-w-0 flex items-center gap-4 min-h-[52px] px-4 py-2">
                    <span className="flex-1 min-w-0 text-sm font-medium text-ink break-words">{t.name}</span>
                    <span className="shrink-0 text-xs text-ink-muted text-right" style={{ width: SPARK.width }}>
                      Not done yet
                    </span>
                  </div>
                  <TargetSwitch target={t} on={targetOn(t)} name={t.name} busy={savingTargets} onFlip={flipTarget} />
                </div>
                {targetLine(t)}
              </div>
            ))}
          </Card>
        )}

        {/* Switches changed on screen wait here until they are saved together */}
        {unsaved > 0 && (
          <div className="sticky bottom-3 z-10 mt-3">
            <div className="flex items-center gap-2 rounded-card border border-line bg-paper-raised shadow-card pl-4 pr-2.5 py-2.5">
              <p className="flex-1 min-w-0 text-sm text-ink" role={targetError ? 'alert' : 'status'}>
                {targetError ?? `${unsaved === 1 ? '1 target changed' : `${unsaved} targets changed`}. Not saved yet.`}
              </p>
              <Button variant="text" size="sm" onClick={undoTargets} disabled={savingTargets}>
                Undo
              </Button>
              <Button size="sm" onClick={saveTargets} disabled={savingTargets}>
                {savingTargets ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </div>
        )}
      </section>

      {open && who === 'client' && (
        <ExerciseHistoryPage exercise={open.exercise} period={open.period} today={today} onClose={() => setOpen(null)} />
      )}
      {open && who === 'coach' && (
        <ExerciseDialogFrame label={`${open.exercise.name} progress`} onClose={() => setOpen(null)}>
          <ExerciseHistory
            exercise={open.exercise}
            period={open.period}
            today={today}
            surface="dialog"
            trailing={<CloseButton onClose={() => setOpen(null)} />}
          />
        </ExerciseDialogFrame>
      )}
    </div>
  );
}

interface Row {
  exercise: ProgressExercise;
  summary: ExerciseSummary;
}

interface TargetLineState {
  context: NonNullable<ReturnType<typeof targetContext>>;
  equipment: Equipment | null | undefined;
  sessions: ProgressExercise['sessions'];
  /** The coach's saved words, while they still stand */
  note: TargetNote | null;
  /** What the app would say by itself; empty when it has nothing to go by */
  auto: string;
}

/**
 * One exercise's target as the client will read it, edited where it stands:
 * no box, just the words in the target's orange and a hairline while typing.
 */
function TargetLine({
  value,
  placeholder,
  setOn,
  name,
  busy,
  onChange,
  onDone,
}: {
  value: string;
  placeholder: string;
  setOn: string | null;
  name: string;
  busy: boolean;
  onChange: (text: string) => void;
  onDone: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  // As tall as its words
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      el.style.height = '0px';
      el.style.height = `${el.scrollHeight}px`;
      // On touch screens it is drawn scaled down: hold only the space it shows in
      const scale = new DOMMatrixReadOnly(getComputedStyle(el).transform).a || 1;
      el.parentElement!.style.height = `${Math.ceil(el.offsetHeight * scale)}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [value]);
  return (
    <div className="px-4 pb-2.5 -mt-2">
      <div className="overflow-hidden">
        <textarea
          ref={box}
          rows={1}
          value={value}
          placeholder={placeholder}
          maxLength={TARGET_NOTE_MAX}
          disabled={busy}
          aria-label={`Target line for ${name}`}
          onChange={(e) => onChange(e.target.value.replace(/\n+/g, ' '))}
          onBlur={onDone}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
          className="target-line block w-full resize-none overflow-hidden bg-transparent p-0 pb-px text-[13px] leading-[1.45] tabular-nums text-clay-text placeholder:text-ink-muted border-0 border-b border-transparent rounded-none outline-none focus:border-line"
        />
      </div>
      {setOn && <div className="text-[11px] leading-[15px] text-ink-muted mt-0.5">Set {dayMonth(setOn)}</div>}
    </div>
  );
}

const SPARK = { width: 96, height: 28, pad: 3 };

/** The width of the coach's Target column, so every row's small line stays in one column */
const TARGET_COLUMN = 44;

/**
 * One exercise's target switch on the coach's list: On or Off, changed on
 * screen only (Save saves them all). An exercise that can't have a target
 * (not weighted, or not in the program's workouts) keeps the space empty.
 */
function TargetSwitch({
  target,
  on,
  name,
  busy,
  onFlip,
}: {
  target: ProgramTarget | undefined;
  on: boolean;
  name: string;
  busy: boolean;
  onFlip: (exerciseId: string) => void;
}) {
  if (!target) return <span aria-hidden className="shrink-0 mr-4" style={{ width: TARGET_COLUMN }} />;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`Target for ${name}`}
      onClick={() => onFlip(target.exercise_id)}
      disabled={busy}
      // On wears the target's own orange, as the line in the client's workout and the builder's "Auto target on."
      style={{ width: TARGET_COLUMN }}
      // mt-3 centres it on the 52px name row, above the target line
      className={`shrink-0 mr-4 mt-3 h-7 rounded-full text-[11px] font-semibold border transition-colors duration-150 ${
        on ? 'bg-adherence-alert text-adherence-alert-text border-adherence-alert' : 'bg-paper-inset text-ink-muted border-line hover:bg-paper-deep'
      } ${busy ? 'opacity-50 cursor-wait' : 'cursor-pointer'}`}
    >
      {on ? 'On' : 'Off'}
    </button>
  );
}

/**
 * The last few workouts' top sets as one small line, so a list can be
 * skimmed. The dot is the latest; a lone workout is the dot on its own.
 */
function Sparkline({ values }: { values: number[] }) {
  if (values.length === 0) return <span aria-hidden className="shrink-0" style={{ width: SPARK.width }} />;
  if (values.length === 1) {
    return (
      <svg width={SPARK.width} height={SPARK.height} viewBox={`0 0 ${SPARK.width} ${SPARK.height}`} className="shrink-0 text-ink" role="img" aria-label="One workout so far">
        <circle cx={SPARK.width - SPARK.pad} cy={SPARK.height / 2} r={2.5} fill="currentColor" />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const x = (i: number) => SPARK.pad + (i * (SPARK.width - SPARK.pad * 2)) / (values.length - 1);
  // A flat run sits on the middle line
  const y = (v: number) => (span === 0 ? SPARK.height / 2 : SPARK.height - SPARK.pad - ((v - min) / span) * (SPARK.height - SPARK.pad * 2));
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const last = values.length - 1;
  const trend = values[last] > values[0] ? 'up' : values[last] < values[0] ? 'down' : 'level';
  return (
    <svg
      width={SPARK.width}
      height={SPARK.height}
      viewBox={`0 0 ${SPARK.width} ${SPARK.height}`}
      className="shrink-0 text-ink-muted"
      role="img"
      aria-label={`Last ${values.length} workouts, ${trend}`}
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(last)} cy={y(values[last])} r={2.5} className="text-ink" fill="currentColor" />
    </svg>
  );
}

type WeightRange = '30' | '90' | '365';

const RANGE_WORDS: Record<WeightRange, string> = { '30': 'the last 30 days', '90': 'the last 90 days', '365': 'the last year' };

/**
 * Body weight: the latest weigh-in, its 30-day change and a small line of
 * the last 90 days. A tap opens the full chart underneath; another closes it.
 */
function WeightCard({ weight, today }: { weight: ReturnType<typeof useBodyWeight>; today: string }) {
  const unit = useWeightUnit();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<WeightRange>('90');

  if (!weight.loaded) {
    return (
      <Card className="flex items-center gap-4 px-4 py-3.5" aria-busy="true" aria-label="Loading body weight">
        <div className="flex-1">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-[18px] w-16 mt-[7px]" />
          <Skeleton className="h-[11px] w-32 mt-[6px]" />
        </div>
        <Skeleton className="h-9 w-[120px]" />
      </Card>
    );
  }

  if (weight.failed) {
    return (
      <Card className="px-4 py-3.5">
        <div className="text-xs text-ink-muted">Body weight</div>
        <p className="text-xs text-danger mt-1.5" role="alert">
          Weigh-ins didn't load.{' '}
          <button type="button" onClick={weight.reload} className="font-medium underline underline-offset-2 hover:text-ink">
            Try again
          </button>
        </p>
      </Card>
    );
  }

  const trend = weight.trend;
  if (!trend) {
    return (
      <Card className="px-4 py-3.5">
        <div className="text-xs text-ink-muted">Body weight</div>
        <div className="text-sm text-ink mt-1">No weigh-ins yet</div>
      </Card>
    );
  }

  const change = changeOver(windowed(trend.points, trend.latest.date, 30), 30);
  const mini = windowed(trend.points, today, MINI_DAYS);
  const shown = windowed(trend.points, today, Number(range));

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Body weight, close the chart' : 'Body weight, open the chart'}
        className="w-full flex items-center gap-4 px-4 py-3.5 text-left hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
      >
        <span className="flex-1 min-w-0">
          <span className="block text-xs text-ink-muted">Body weight</span>
          <span className="block text-[18px] leading-[22px] font-semibold tracking-[-0.01em] tabular-nums text-ink mt-[3px]">
            {weightWords(trend.latest.kg, unit)}
          </span>
          <span className="block text-[11px] leading-[15px] text-ink-muted tabular-nums mt-px">
            {change ? changeInDays(change, 30, unit) : `on ${dayShort(trend.latest.date)}`}
          </span>
        </span>
        {open ? (
          <span className="text-xs font-medium text-ink-soft shrink-0">Close</span>
        ) : (
          mini.length > 0 && <TrendChart points={chartPoints(mini, unit)} compact byDate tone="ink" height={36} width={120} />
        )}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-1 animate-fade-in">
          <div className="flex justify-end mb-3">
            <SegmentedControl
              options={[
                { value: '30', label: '30 days' },
                { value: '90', label: '90 days' },
                { value: '365', label: 'Year' },
              ]}
              value={range}
              onChange={(v) => setRange(v as WeightRange)}
            />
          </div>
          {shown.length >= 2 ? (
            // Keyed by its range, so a label left on the chart goes away with the old range
            <TrendChart key={range} points={chartPoints(shown, unit)} byDate height={150} label={`Body weight, ${RANGE_WORDS[range]}`} />
          ) : (
            <p className="text-xs text-ink-muted py-6 text-center">
              {shown.length === 1 ? `One weigh-in in ${RANGE_WORDS[range]}.` : `No weigh-ins in ${RANGE_WORDS[range]}.`}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

function ProgressSkeleton({ narrow }: { narrow: boolean }) {
  return (
    <div className={`space-y-5 ${narrow ? 'max-w-2xl' : ''}`} aria-busy="true" aria-label="Loading progress">
      <div className="bg-paper-raised border border-line rounded-card flex items-center gap-4 px-4 py-3.5">
        <div className="flex-1">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-[18px] w-16 mt-[7px]" />
          <Skeleton className="h-[11px] w-32 mt-[6px]" />
        </div>
        <Skeleton className="h-9 w-[120px]" />
      </div>
      <div>
        <Skeleton className="h-3.5 w-20 mb-2 mx-0.5" />
        <div className="bg-paper-raised border border-line rounded-card divide-y divide-line-divider">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="min-h-[52px] flex items-center gap-4 px-4">
              <Skeleton className="h-3.5 w-36" />
              <span className="flex-1" />
              <Skeleton className="h-5 w-24" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
