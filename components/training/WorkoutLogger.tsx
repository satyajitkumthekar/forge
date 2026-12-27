/**
 * WorkoutLogger - the client's full-screen workout (mockup screens 3 and 4).
 *
 * Top: the name, the day and "Week 9 of 12" (or "your own workout"), and a ⋯
 * menu with Move and Remove. Under it a thin progress line, "5 of 17 sets done", and the
 * coach's note in two lines with More.
 *
 * The exercises are one list with one open at a time: the first unfinished
 * one opens; when its last set is ticked it folds about 600 ms later and the
 * next unfinished one opens. Finished ones fold to a tick and their top set;
 * the rest show their plan. An open exercise has its plan in one line and
 * two tabs: Sets (best set before today, the set table, Add set) and How to
 * do it (numbered steps, the tempo in words, body part and equipment, then the
 * form video).
 *
 * A set's number opens its small menu: make it a drop set, or delete it. A
 * drop set has a D in place of the number. Warm-up sets come first, each with
 * a W, the weight worked out from the first set (60%, or 30% and then 60%)
 * and a tick that only keeps your place; there is nothing to type, nothing is
 * logged and they count towards nothing. All of this changes that day's
 * workout only.
 *
 * The boxes of a set that isn't ticked yet show, faintly, what that set was
 * last time (weight and reps, the same numbers as the "Last time" column):
 * a straight tick saves exactly those, and typing over them saves what was
 * typed. A first time shows the coach's plan instead, and a range of reps
 * then has to be typed. Where the coach turned the target on for an
 * exercise, one orange line of plain words takes the place of the best set:
 * what to aim for today, worked out from what the client has lifted
 * (targetNote, or the coach's saved words). The boxes still show last
 * time, never the target, so a straight tick can't save a rep that wasn't
 * done.
 *
 * A workout's first superset is called Primary, its second Secondary and its
 * third Tertiary. Each of those is a card with its name and its rest in the
 * header; everything else (a walk, a single exercise, a fourth superset)
 * sits in plain cards between them. While the workout is being done (its own
 * day, from the first tick to Finish) the progress line also shows the
 * workout time, and ticking a set starts the rest: a small "Rest 2:28" at the
 * top of the screen beside the ⋯ menu, with nothing to press (the next tick
 * starts the next rest). The rest is the name's (2 min 30 sec, 1 min 30 sec,
 * 1 min); a line outside the named supersets rests for its own time when it
 * has one. The clocks live on this screen only: nothing about them is saved.
 *
 * Each tick saves that set on the spot; a failed save says so on the row and
 * nothing is held back to retry later. A future workout opens as a preview
 * ("Move to today" moves it); a past one that was never started offers the
 * same, and ticking a set logs it on its own day. Finish workout is the one
 * black button; a workout to do today that was only opened to look at (from
 * Calendar) says Start workout there until it is pressed or a set is ticked.
 */

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import UnitToggle from '@/components/ui/UnitToggle';
import OverflowMenu, { type OverflowMenuItem } from '@/components/ui/OverflowMenu';
import { Skeleton } from '@/components/ui/Skeleton';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import ExercisePickerSheet, { type PickOutcome } from '@/components/training/admin/ExercisePickerSheet';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import { loadWarmUpTicks, saveWarmUpTicks, type WarmUpTicks } from '@/lib/warm-up-ticks';
import { useWeightUnit } from '@/lib/weight-unit';
import type {
  ClientProgram,
  Equipment,
  Exercise,
  ExerciseHistory,
  HistorySet,
  LoggedSet,
  ProgressExercise,
  SetChange,
  SetTarget,
  TrainingSession,
  WorkoutBlock,
} from '@/types/training';
import Portal from './Portal';
import {
  dayMonth,
  dayShort,
  inMinutes,
  lastTimeFor,
  newBests,
  parseDecimal,
  parseWhole,
  plural,
  resolveSetEntry,
  startsToday,
  timeBoxText,
  trainingErrorMessage,
  typedSeconds,
  unloggedSetCount,
  type NewBest,
} from '@/utils/training';
import {
  addedByClient,
  bestLine,
  blockProgress,
  canMoveOrRemove,
  canChangeBlock,
  changeSets,
  changeWords,
  clockText,
  DROP_SET_SHORT,
  dropSetHow,
  dropSetNumbers,
  finishedLine,
  isTextOnly,
  firstUnfinished,
  foldedLine,
  howToFields,
  howToForLine,
  howToSteps,
  lastTimeLabels,
  namesList,
  nextUnfinished,
  supersetPlaces,
  supersetHow,
  supersetSentence,
  liveTargetNote,
  targetNote,
  planLine,
  restSecondsFor,
  restText,
  namedRestText,
  supersetLabel,
  supersetNames,
  workoutRuns,
  TEXT_ONLY_SECONDS,
  rowCount,
  sessionWeekLabel,
  SETS_MAX,
  setProgress,
  setText,
  shortSetText,
  tempoCode,
  tempoSentence,
  WARM_UP_MAX,
  WARM_UP_REPS,
  WARM_UP_SHORT,
  warmUpCount,
  warmUpHow,
  warmUpPercents,
  warmUpWeight,
} from '@/utils/training-workout';
import { liftKg, liftText, sameLift, type WeightUnit } from '@/utils/units';

interface WorkoutLoggerProps {
  sessionId: string;
  /** Shown straight away while the latest copy loads */
  initial?: TrainingSession | null;
  today: string;
  /** The client's programs (from the Train screen), for "Week 9 of 12" */
  programs?: ClientProgram[];
  /** changed: something was saved, so the calendar should refresh */
  onClose: (changed: boolean) => void;
  /** Opens the Train screen's day picker to move this workout */
  onMove?: (session: TrainingSession) => void;
  /** Another day's workout, opened from Calendar to be done today. It moves to
   *  today with its first tick, so just looking changes nothing. */
  asToday?: boolean;
  /** Opened with its Start button, so it doesn't ask to be started again */
  begun?: boolean;
}

/** What the boxes hold. `kg` is the weight box as typed, in the unit on screen
 *  (kg or lbs); `seconds` the time box as typed, in minutes for a run. */
type Typed = { reps: string; kg: string; seconds: string };
type Tab = 'sets' | 'how';

const EMPTY: Typed = { reps: '', kg: '', seconds: '' };
/** How long a finished exercise stays open before the next one opens */
const FOLD_DELAY_MS = 600;
const LIBRARY_TTL_MS = 10 * 60 * 1000;
/** How long "Rest over" stays up once the rest has run out */
const REST_OVER_MS = 6000;
/** A workout clock past this is one left open, not one being done: it isn't shown */
const CLOCK_MAX_MS = 6 * 60 * 60 * 1000;

const rowKey = (blockKey: string, index: number) => `${blockKey}:${index}`;

const toTyped = (set: LoggedSet, unit: WeightUnit, minutes: boolean): Typed => ({
  reps: set.reps != null ? String(set.reps) : '',
  kg: set.weight_kg != null ? liftText(Number(set.weight_kg), unit) : '',
  seconds: set.seconds != null ? timeBoxText(set.seconds, minutes) : '',
});

/** Whether the boxes still say exactly what was saved */
function matchesLogged(block: WorkoutBlock, typed: Typed, set: LoggedSet, unit: WeightUnit): boolean {
  const { kind } = block;
  if (kind === 'time') return typedSeconds(typed.seconds, inMinutes(block)) === set.seconds;
  const repsSame = parseWhole(typed.reps) === set.reps;
  if (kind === 'reps') return repsSame;
  const weight = typed.kg.trim() === '' ? null : parseDecimal(typed.kg);
  return repsSame && sameLift(weight, set.weight_kg == null ? null : Number(set.weight_kg), unit);
}

const hasTyped = (t: Typed | undefined) => !!t && (t.reps.trim() !== '' || t.kg.trim() !== '' || t.seconds.trim() !== '');

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The exercise library, read once every few minutes and shared by every
 * workout opened meanwhile: the how-to text, body part and equipment, and
 * the Add exercise list. A failed read is forgotten, so the next open reads again.
 */
let libraryCache: { at: number; load: Promise<Exercise[]> } | null = null;
function loadLibrary(): Promise<Exercise[]> {
  if (!libraryCache || Date.now() - libraryCache.at > LIBRARY_TTL_MS) {
    const load = db.training.listExercises();
    libraryCache = { at: Date.now(), load };
    load.catch(() => {
      if (libraryCache?.load === load) libraryCache = null;
    });
  }
  return libraryCache.load;
}

interface Summary {
  sets: number;
  exercises: number;
  minutes: number | null;
  bests: NewBest[];
}

interface ExerciseInfo {
  instructions: string | null;
  bodyPart: string | null;
  equipment: Equipment | null;
  videoId: string | null;
}

export default function WorkoutLogger({ sessionId, initial, today, programs = [], onClose, onMove, asToday = false, begun: openedToDo = false }: WorkoutLoggerProps) {
  const [session, setSession] = useState<TrainingSession | null>(initial ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [warmTicks, setWarmTicks] = useState<WarmUpTicks>(() => loadWarmUpTicks(today));
  /** The open exercise; undefined until the workout is known, null when all are folded */
  const [openKey, setOpenKey] = useState<string | null | undefined>(undefined);
  const [tabs, setTabs] = useState<Record<string, Tab>>({});
  const [library, setLibrary] = useState<Exercise[] | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [fallback, setFallback] = useState<Record<string, ExerciseInfo>>({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const unit = useWeightUnit();
  /** What the Add exercise list says about last time, once it has loaded */
  const [lastTimeExercises, setLastTimeExercises] = useState<ProgressExercise[] | undefined>(undefined);
  /** The current program's first day, for the target line (with lastTimeExercises) */
  const [programStart, setProgramStart] = useState<{ id: string; from: string } | null>(null);
  const [lastTimesFailed, setLastTimesFailed] = useState(false);
  const lastTimes = useMemo(
    () => (lastTimeExercises ? lastTimeLabels(lastTimeExercises, unit) : undefined),
    [lastTimeExercises, unit]
  );
  const [removingBlock, setRemovingBlock] = useState<string | null>(null);
  const [swapping, setSwapping] = useState<WorkoutBlock | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<WorkoutBlock | null>(null);
  const [pastChoice, setPastChoice] = useState(false);
  const [begun, setBegun] = useState(openedToDo);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'finish' | 'keep' | 'close' | 'remove' | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  /** A finished workout opens to look at; Edit workout unlocks its numbers */
  const [editing, setEditing] = useState(false);
  /** The rest running after the set just ticked: the row that started it and when it ends */
  const [rest, setRest] = useState<{ row: string; endsAt: number } | null>(null);
  const endRest = useCallback(() => setRest(null), []);
  const changed = useRef(false);
  // The move to today that a first tick starts, so two quick ticks share it
  const movingHere = useRef<Promise<unknown> | null>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // One change to the sets at a time: the next one, and any tick, waits for it
  const setsChange = useRef<Promise<boolean>>(Promise.resolve(true));
  const latest = useRef(session);
  latest.current = session;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const blockEls = useRef(new Map<string, HTMLDivElement>());
  const askedNotes = useRef(new Set<string>());

  const typedNow = useRef(typed);
  typedNow.current = typed;

  // The unit as it is right now, for a load that answers after it was switched
  const unitNow = useRef(unit);
  unitNow.current = unit;

  const seedTyped = (s: TrainingSession) => {
    const next: Record<string, Typed> = {};
    for (const set of s.sets) {
      next[rowKey(set.block_key, set.set_index)] = toTyped(set, unitNow.current, inMinutes(s.blocks.find((b) => b.key === set.block_key)));
    }
    setTyped(next);
  };

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const fresh = await db.training.getSession(sessionId);
      if (!fresh) {
        setLoadError('This workout is no longer on your calendar.');
        return;
      }
      setSession(fresh);
      seedTyped(fresh);
    } catch (err) {
      setLoadError(trainingErrorMessage(err, "Couldn't open this workout. Check your connection and try again."));
    }
  }, [sessionId]);

  useEffect(() => {
    if (initial) seedTyped(initial);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const loadLib = useCallback(() => {
    setLibraryError(null);
    loadLibrary()
      .then(setLibrary)
      .catch((err) => setLibraryError(trainingErrorMessage(err, "Couldn't load the exercises. Check your connection and try again.")));
  }, []);

  useEffect(() => {
    loadLib();
  }, [loadLib]);

  // "last time 100 × 5" in Add exercise is a nice extra: if it can't load,
  // the list works without it (and the next time the list opens asks again)
  const lastTimesAsked = useRef(false);
  const loadLastTimes = useCallback(
    (userId: string) => {
      if (lastTimesAsked.current) return;
      lastTimesAsked.current = true;
      setLastTimesFailed(false);
      db.training
        .progress(userId, today)
        .then((p) => {
          setLastTimeExercises(p.exercises);
          setProgramStart(p.current_program ? { id: p.current_program.id, from: p.current_program.start_date } : null);
        })
        .catch(() => {
          lastTimesAsked.current = false;
          setLastTimesFailed(true);
        });
    },
    [today]
  );

  // The target line goes by the heaviest weight held, which takes every
  // earlier workout. Asked once when the workout has a target switched on.
  // Until it answers there is no line; if it can't, the line goes by last
  // time alone.
  const wantsTargets = !!session && session.status === 'planned' && session.blocks.some((b) => b.auto_target === true && b.kind === 'weight_reps');
  const targetUser = session?.user_id;
  useEffect(() => {
    if (wantsTargets && targetUser) loadLastTimes(targetUser);
  }, [wantsTargets, targetUser, loadLastTimes]);
  /** The earlier workouts a target goes by, by exercise id, once they have
   *  loaded: this same workout (a target belongs to its rep range, and the
   *  same exercise in another workout may have another), and from the start
   *  of the program when the workout is part of the current one. */
  const thisSession = session?.id;
  const sessionDay = session?.session_date;
  const sessionName = session?.name;
  const sessionProgram = session?.client_program_id;
  const earlier = useMemo(() => {
    if (!lastTimeExercises || !sessionDay) return null;
    const from = programStart && sessionProgram === programStart.id ? programStart.from : null;
    const out = new Map<string, { sets: HistorySet[] }[]>();
    for (const exercise of lastTimeExercises) {
      out.set(
        exercise.exercise_id,
        exercise.sessions.filter(
          (s) => s.session_id !== thisSession && s.date <= sessionDay && s.workout === sessionName && (!from || s.date >= from)
        )
      );
    }
    return out;
  }, [lastTimeExercises, programStart, thisSession, sessionDay, sessionName, sessionProgram]);

  // A workout with nothing in it yet (one just started from scratch) opens
  // straight onto Add exercises
  const autoPicked = useRef(false);
  useEffect(() => {
    if (!session || autoPicked.current) return;
    autoPicked.current = true;
    if (session.blocks.length === 0 && session.status === 'planned') {
      setPickerOpen(true);
      loadLastTimes(session.user_id);
    }
  }, [session, loadLastTimes]);

  // The first unfinished exercise opens, once the workout is known
  useEffect(() => {
    if (!session || openKey !== undefined) return;
    setOpenKey(firstUnfinished(session.blocks, session.sets) ?? null);
  }, [session, openKey]);

  // Exercises since retired from the library still get their how-to
  const blockIds = session ? Array.from(new Set(session.blocks.map((b) => b.exercise_id))).sort().join(',') : '';
  useEffect(() => {
    if (!library || !blockIds) return;
    const known = new Set(library.map((e) => e.id));
    const missing = blockIds.split(',').filter((id) => !known.has(id) && !askedNotes.current.has(id));
    if (missing.length === 0) return;
    missing.forEach((id) => askedNotes.current.add(id));
    db.training
      .exerciseNotes(missing)
      .then((rows) =>
        setFallback((prev) => {
          const next = { ...prev };
          for (const row of rows) next[row.id] = { instructions: row.instructions, bodyPart: null, equipment: row.equipment, videoId: row.video_id ?? null };
          return next;
        })
      )
      .catch(() => undefined);
  }, [library, blockIds]);

  // An exercise that opens comes into view (its name at the top) if it isn't
  useEffect(() => {
    if (!openKey) return;
    const el = blockEls.current.get(openKey);
    const scroller = scrollRef.current;
    if (!el || !scroller) return;
    const r = el.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    if (r.top < s.top + 4 || r.top > s.bottom - 220) {
      scroller.scrollBy({ top: r.top - s.top - 8, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }, [openKey]);

  useEffect(
    () => () => {
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
    },
    []
  );

  const logged = useMemo(() => {
    const map = new Map<string, LoggedSet>();
    for (const set of session?.sets ?? []) map.set(rowKey(set.block_key, set.set_index), set);
    return map;
  }, [session]);

  // Switching kg | lbs: every weight box keeps its weight and shows it in the
  // new unit. A box that still shows its saved set goes back to that exact weight,
  // and so does one typed but not ticked, however often the unit is switched.
  const shownIn = useRef(unit);
  const switched = useRef(new Map<string, { kg: number; text: Partial<Record<WeightUnit, string>> }>());
  /** The exact weight behind a box whose words came from switching the unit */
  const behind = (key: string, text: string, inUnit: WeightUnit) => {
    const was = switched.current.get(key);
    return was && was.text[inUnit] === text ? was.kg : undefined;
  };
  useEffect(() => {
    const from = shownIn.current;
    shownIn.current = unit;
    if (from === unit) return;
    setTyped((prev) => {
      const next: Record<string, Typed> = {};
      for (const [key, t] of Object.entries(prev)) {
        const weight = t.kg.trim() === '' ? null : parseDecimal(t.kg);
        if (weight == null) {
          next[key] = t;
          continue;
        }
        const kg = behind(key, t.kg, from) ?? liftKg(weight, from, [logged.get(key)?.weight_kg]);
        next[key] = { ...t, kg: liftText(kg, unit) };
        switched.current.set(key, { kg, text: { [from]: t.kg, [unit]: next[key].kg } });
      }
      return next;
    });
    // Only when the unit is switched
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unit]);

  const libraryById = useMemo(() => new Map((library ?? []).map((e) => [e.id, e])), [library]);

  // Supersets: their exercises open and fold together
  const places = useMemo(() => supersetPlaces(session?.blocks ?? []), [session]);
  const sameGroup = (a: string | null | undefined, b: string) => a === b || (!!a && (places.get(a)?.keys.includes(b) ?? false));

  // What each superset is called (Primary, Secondary, Tertiary, by their order), and the list as cards
  const names = useMemo(() => supersetNames(session?.blocks ?? []), [session]);
  const runs = useMemo(() => workoutRuns(session?.blocks ?? []), [session]);

  // The sets that are a new personal best: each exercise's best set today, when
  // it beats the best before (the first time there is nothing to beat)
  const bestRows = useMemo(() => new Set(session ? newBests(session).map((b) => rowKey(b.set.block_key, b.set.set_index)) : []), [session]);

  // The workout clock runs from the first tick until Finish, on the workout's own day
  const startedMs = session?.started_at ? new Date(session.started_at).getTime() : null;
  const clockOn =
    !!session && !summary && session.status === 'planned' && session.session_date === today && session.sets.length > 0 && startedMs != null && !Number.isNaN(startedMs);

  // ============================================
  // LOADING AND ERROR
  // ============================================

  if (!session) {
    return (
      <Shell title="Workout" onBack={() => onClose(false)}>
        {loadError ? (
          <div className="text-center py-16">
            <p className="text-sm text-ink" role="alert">
              {loadError}
            </p>
            <Button variant="text" size="sm" onClick={load}>
              Try again
            </Button>
          </div>
        ) : (
          <div aria-label="Loading the workout">
            <Skeleton className="h-[3px] w-full rounded-full" />
            <Skeleton className="h-3 w-28 mt-2" />
            <Skeleton className="h-3 w-full mt-4" />
            <Skeleton className="h-3 w-2/3 mt-1.5" />
            <div className="mt-4 rounded-card border border-line bg-paper-raised divide-y divide-line-divider">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="px-4 py-3.5">
                  <Skeleton className="h-3.5 w-36" />
                  <Skeleton className="h-3 w-44 mt-1.5" />
                </div>
              ))}
            </div>
          </div>
        )}
      </Shell>
    );
  }

  // ============================================
  // WHAT THIS WORKOUT ALLOWS
  // ============================================

  const toBeToday = asToday && startsToday(session, today);
  const isFuture = session.session_date > today && !toBeToday;
  const isRemoved = session.status === 'removed';
  const locked = session.status === 'done' && !editing;
  const readOnly = isFuture || isRemoved || locked;
  const neverStarted = session.status === 'planned' && session.sets.length === 0;
  const showPastChoice = !readOnly && !toBeToday && neverStarted && session.session_date < today && !pastChoice;
  const toStart = !begun && neverStarted && session.blocks.length > 0 && (toBeToday || session.session_date === today);
  const mine = addedByClient(session);
  const subtitle = [dayShort(toBeToday ? today : session.session_date), mine ? 'your own workout' : sessionWeekLabel(session, programs)].filter(Boolean).join(' · ');
  const progress = setProgress(session.blocks, session.sets);
  const loggedCount = session.sets.length;
  const notTicked = unloggedSetCount(session);

  const targetFor = (block: WorkoutBlock, index: number): SetTarget | undefined => block.sets[index] ?? block.sets[block.sets.length - 1];

  const unsavedCount = (() => {
    let n = 0;
    for (const block of session.blocks) {
      for (let i = 0; i < rowCount(block, session.sets); i++) {
        const key = rowKey(block.key, i);
        const set = logged.get(key);
        const t = typed[key];
        if (set ? t && !matchesLogged(block, t, set, unit) : hasTyped(t)) n++;
      }
    }
    return n;
  })();

  // A line in a named superset rests for as long as the name says (the card's
  // header says so once); any other line keeps its own rest in its plan
  const restWords = (block: WorkoutBlock): string | null => {
    const name = names.get(block.key);
    if (name) return namedRestText(name);
    const own = restSecondsFor(block, null);
    return own ? restText(own) : null;
  };
  const forPlan = (block: WorkoutBlock): WorkoutBlock => (names.get(block.key) ? { ...block, rest_seconds: null } : block);

  const exerciseInfo = (id: string): ExerciseInfo | null => {
    const e = libraryById.get(id);
    if (e) return { instructions: e.instructions, bodyPart: e.body_part, equipment: e.equipment, videoId: e.video_id ?? null };
    return fallback[id] ?? null;
  };

  // ============================================
  // OPENING AND FOLDING
  // ============================================

  const cancelAdvance = () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
    advanceTimer.current = null;
  };

  const toggleBlock = (key: string) => {
    cancelAdvance();
    setOpenKey((current) => (sameGroup(current, key) ? null : key));
  };

  // After the last set of an exercise is ticked: a moment to see it, then
  // it folds and the next unfinished one opens (unless they moved on)
  const scheduleAdvance = (blockKey: string) => {
    cancelAdvance();
    advanceTimer.current = setTimeout(() => {
      advanceTimer.current = null;
      const s = latest.current;
      if (!s) return;
      const block = s.blocks.find((b) => b.key === blockKey);
      if (!block || !blockProgress(block, s.sets).finished) return;
      // A superset stays open until every exercise in it is finished
      const group = supersetPlaces(s.blocks).get(blockKey)?.keys ?? [blockKey];
      const unfinished = group.some((key) => {
        const b = s.blocks.find((other) => other.key === key);
        return !!b && !blockProgress(b, s.sets).finished;
      });
      if (unfinished) return;
      setOpenKey((current) => (current && group.includes(current) ? nextUnfinished(s.blocks, s.sets, group[group.length - 1]) : current));
    }, FOLD_DELAY_MS);
  };

  // ============================================
  // TICKING SETS
  // ============================================

  const setRowError = (key: string, message: string | null) =>
    setRowErrors((prev) => {
      const next = { ...prev };
      if (message) next[key] = message;
      else delete next[key];
      return next;
    });

  const markSaving = (key: string, on: boolean) =>
    setSaving((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const failMessage = (err: unknown, setNumber: number) => {
    const message = trainingErrorMessage(err, '');
    if (!message || message.startsWith("Couldn't reach")) return `Couldn't save set ${setNumber}. Check your connection and tap again.`;
    return message;
  };

  const tick = async (block: WorkoutBlock, index: number) => {
    const key = rowKey(block.key, index);
    if (saving.has(key) || readOnly) return;
    const existing = logged.get(key);
    const current = typed[key] ?? EMPTY;

    const textOnly = isTextOnly(block);

    // A ticked set with unchanged numbers: untick it (the numbers stay in the boxes)
    if (existing && (textOnly || matchesLogged(block, current, existing, unit))) {
      markSaving(key, true);
      setRowError(key, null);
      try {
        if (!(await setsChange.current)) return;
        await db.training.clearSet(session.id, block.key, index);
        changed.current = true;
        setRest((r) => (r?.row === key ? null : r));
        setSession((s) => {
          if (!s) return s;
          const sets = s.sets.filter((x) => !(x.block_key === block.key && x.set_index === index));
          return {
            ...s,
            sets,
            status: sets.length === 0 && s.status === 'done' ? 'planned' : s.status,
            started_at: sets.length === 0 ? null : s.started_at,
          };
        });
      } catch (err) {
        setRowError(key, failMessage(err, index + 1));
      } finally {
        markSaving(key, false);
      }
      return;
    }

    // A walk has nothing to type: its tick saves the time it was given, if any
    const resolved = textOnly
      ? ({ ok: true, set: { reps: null, weight_kg: null, seconds: targetFor(block, index)?.seconds || TEXT_ONLY_SECONDS } } as const)
      : // Typed back unchanged, the saved weight or last time's stays exactly what it was.
        // A box left blank takes the number it shows: last time's for this set.
        resolveSetEntry(
          block.kind,
          targetFor(block, index),
          current,
          unit,
          [behind(key, current.kg, unit), existing?.weight_kg, lastTimeFor(session.history[block.exercise_id]?.last, index)?.weight_kg],
          lastTimeFor(session.history[block.exercise_id]?.last, index),
          inMinutes(block)
        );
    if (!resolved.ok) {
      setRowError(key, resolved.error);
      return;
    }
    const wasFinished = blockProgress(block, session.sets).finished;
    markSaving(key, true);
    setRowError(key, null);
    try {
      // A set just added or deleted has to be in place first. If that failed, its rows went back and this tick goes with it.
      if (!(await setsChange.current)) return;
      // The first tick of a workout brought to today moves it here first
      if (toBeToday) {
        movingHere.current ??= db.training.moveSession(session.id, today, today).catch((err) => {
          movingHere.current = null;
          throw err;
        });
        await movingHere.current;
        changed.current = true;
        setSession((s) => (s ? { ...s, session_date: today } : s));
      }
      const day = toBeToday ? today : session.session_date;
      const saved = await db.training.logSet(session.id, block.key, index, resolved.set, today);
      changed.current = true;
      setTyped((prev) => ({ ...prev, [key]: toTyped(saved, unitNow.current, inMinutes(block)) }));
      setSession((s) => {
        if (!s) return s;
        const sets = s.sets.filter((x) => !(x.block_key === block.key && x.set_index === index));
        sets.push(saved);
        return { ...s, sets, started_at: s.started_at ?? new Date().toISOString() };
      });
      setPastChoice(true);
      setBegun(true);
      if (!wasFinished) scheduleAdvance(block.key);
      // A new set starts the rest: its superset's time by name, or the line's own. Not for a
      // walk, a corrected set, another day's workout, or when no set is left to rest for.
      if (!existing && !textOnly && session.status === 'planned' && day === today) {
        const seconds = restSecondsFor(block, names.get(block.key));
        const setsNow = [...(latest.current?.sets ?? session.sets).filter((x) => !(x.block_key === block.key && x.set_index === index)), saved];
        const moreToDo = session.blocks.some((b) => !isTextOnly(b) && !blockProgress(b, setsNow).finished);
        setRest(seconds && moreToDo ? { row: key, endsAt: Date.now() + seconds * 1000 } : null);
      }
    } catch (err) {
      setRowError(key, failMessage(err, index + 1));
    } finally {
      markSaving(key, false);
    }
  };

  // ============================================
  // CHANGING THE SETS
  // ============================================

  /** What the rows of one exercise hold, moved up a place where a set was deleted */
  const rowsAfterDelete = <V,>(rows: [string, V][], blockKey: string, index: number): [string, V][] =>
    rows.flatMap(([key, value]): [string, V][] => {
      if (!key.startsWith(`${blockKey}:`)) return [[key, value]];
      const at = Number(key.slice(blockKey.length + 1));
      return at === index ? [] : [[at > index ? rowKey(blockKey, at - 1) : key, value]];
    });

  // It shows straight away; if the save fails, the exercise goes back to how it was and says so
  const saveSetsChange = async (blockKey: string, change: SetChange, index: number): Promise<boolean> => {
    const before = latest.current;
    const was = before?.blocks.find((b) => b.key === blockKey);
    if (!before || !was) return false;
    const mine = (key: string) => key.startsWith(`${blockKey}:`);
    const typedWas = Object.entries(typedNow.current).filter(([key]) => mine(key));
    const switchedWas = new Map(switched.current);
    const wasFinished = blockProgress(was, before.sets).finished;

    setSession((s) => s && changeSets(s, blockKey, change, index));
    if (change === 'delete') {
      setTyped((prev) => Object.fromEntries(rowsAfterDelete(Object.entries(prev), blockKey, index)));
      setRowErrors((prev) => Object.fromEntries(rowsAfterDelete(Object.entries(prev), blockKey, index)));
      switched.current = new Map(rowsAfterDelete([...switched.current], blockKey, index));
      setRest((r) => (r?.row === rowKey(blockKey, index) ? null : r));
    }
    try {
      await db.training.changeSets(before.id, blockKey, change, index);
      changed.current = true;
      if (change === 'warm_up_delete') setWarmTick(blockKey, (ticks) => ticks.filter((n) => n !== index).map((n) => (n > index ? n - 1 : n)));
      // The last set to do was deleted: on to the next exercise, as after its last tick
      const now = changeSets(before, blockKey, change, index).blocks.find((b) => b.key === blockKey);
      if (change === 'delete' && !wasFinished && now && blockProgress(now, latest.current?.sets ?? []).finished) scheduleAdvance(blockKey);
      return true;
    } catch (err) {
      setSession((s) =>
        s && {
          ...s,
          status: before.status,
          started_at: s.started_at ?? before.started_at,
          blocks: s.blocks.map((b) => (b.key === blockKey ? was : b)),
          // Only a delete touched what was logged; a tick may have been saved meanwhile
          sets: change === 'delete' ? [...s.sets.filter((x) => x.block_key !== blockKey), ...before.sets.filter((x) => x.block_key === blockKey)] : s.sets,
        }
      );
      if (change === 'delete') {
        setTyped((prev) => ({ ...Object.fromEntries(Object.entries(prev).filter(([key]) => !mine(key))), ...Object.fromEntries(typedWas) }));
        switched.current = switchedWas;
      }
      toast.error(trainingErrorMessage(err, `Couldn't save that change to ${was.name}. Check your connection and try again.`));
      return false;
    }
  };

  const changeTheSets = (blockKey: string, change: SetChange, index = 0) => {
    const run = setsChange.current.then(() => saveSetsChange(blockKey, change, index));
    setsChange.current = run;
    run.then(() => {
      // Nothing waits behind it: a later tick starts fresh
      if (setsChange.current === run) setsChange.current = Promise.resolve(true);
    });
  };

  const warmTicksOf = (blockKey: string) => warmTicks[`${session.id}:${blockKey}`] ?? [];

  const setWarmTick = (blockKey: string, change: (ticks: number[]) => number[]) =>
    setWarmTicks((prev) => {
      const key = `${session.id}:${blockKey}`;
      const next = { ...prev, [key]: change(prev[key] ?? []) };
      saveWarmUpTicks(today, next);
      return next;
    });

  const tickWarmUp = (blockKey: string, index: number) => {
    if (readOnly) return;
    setBegun(true);
    setWarmTick(blockKey, (ticks) => (ticks.includes(index) ? ticks.filter((n) => n !== index) : [...ticks, index]));
  };

  // ============================================
  // THE WHOLE WORKOUT
  // ============================================

  const moveToToday = async () => {
    setBusy(true);
    try {
      await db.training.moveSession(session.id, today, today);
      changed.current = true;
      setSession({ ...session, session_date: today });
      setPastChoice(true);
      toast.success(`${session.name} moved to today`);
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't move it. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    setBusy(true);
    try {
      await db.training.restoreSession(session.id);
      changed.current = true;
      setSession({ ...session, status: 'planned', removed_by_client: false });
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't restore it. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const removeWorkout = async () => {
    setConfirm(null);
    setBusy(true);
    try {
      // One they added goes for good; their coach's is marked removed (and can come back)
      if (mine) await db.training.deleteSession(session.id);
      else await db.training.removeSession(session.id);
      toast.success(mine ? `${session.name} removed` : `${session.name} removed. You can restore it from Calendar.`);
      onClose(true);
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't remove it. Check your connection and try again."));
      setBusy(false);
    }
  };

  // After a swap or a delete, Finish first asks whether the workout keeps it
  const swaps = changeWords(session);
  const askThenFinish = () => (swaps ? setConfirm('keep') : finish(false));

  const finish = async (keep: boolean) => {
    setConfirm(null);
    setBusy(true);
    try {
      if (keep) {
        try {
          await db.training.keepChanges(session.id, today);
        } catch (err) {
          toast.error(trainingErrorMessage(err, "Couldn't save the change to your workout. Check your connection and try again."));
          return;
        }
        changed.current = true;
        setSession((s) => (s ? { ...s, changes: null } : s));
      }
      await db.training.finishSession(session.id);
      changed.current = true;
      cancelAdvance();
      setRest(null);
      const now = new Date();
      const started = session.started_at ? new Date(session.started_at) : null;
      const minutes = started ? Math.round((now.getTime() - started.getTime()) / 60000) : null;
      setSummary({
        sets: session.sets.length,
        exercises: new Set(session.sets.map((s) => s.block_key)).size,
        minutes: minutes != null && minutes >= 1 && minutes <= 300 ? minutes : null,
        bests: newBests(session),
      });
      setSession({ ...session, changes: keep ? null : session.changes, status: 'done', completed_at: session.completed_at ?? now.toISOString() });
      if (keep) toast.success(`${session.name} updated`);
    } catch (err) {
      toast.error(trainingErrorMessage(err, "Couldn't finish the workout. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  };

  const requestClose = () => {
    if (unsavedCount > 0 && !readOnly && !summary) setConfirm('close');
    else onClose(changed.current);
  };

  // ============================================
  // ADDING AND REMOVING EXERCISES
  // ============================================

  const openPicker = () => {
    setPickerOpen(true);
    if (!library) loadLib();
    loadLastTimes(session.user_id);
  };

  // One at a time, in the order ticked; one that fails is named and stays ticked
  const addPicked = async (picked: Exercise[]): Promise<PickOutcome | void> => {
    const before = new Set(session.blocks.map((b) => b.key));
    let fresh: TrainingSession | null = null;
    const failed: { exercise: Exercise; message: string }[] = [];
    for (const exercise of picked) {
      try {
        fresh = await db.training.addExercise(session.id, exercise.id, today);
      } catch (err) {
        failed.push({ exercise, message: trainingErrorMessage(err, '') });
      }
    }
    if (fresh) {
      const next = fresh;
      changed.current = true;
      setSession(next);
      const firstNew = next.blocks.find((b) => !before.has(b.key));
      if (firstNew) setOpenKey((current) => current ?? firstNew.key);
    }
    if (failed.length === 0) {
      setPickerOpen(false);
      return;
    }
    const first = failed[0].message;
    const reason = !first || first.startsWith("Couldn't reach") ? 'Check your connection and try again.' : first;
    return {
      failedIds: failed.map((f) => f.exercise.id),
      error: `Couldn't add ${namesList(failed.map((f) => f.exercise.name))}. ${reason}`,
    };
  };

  const openSwap = (block: WorkoutBlock) => {
    setSwapping(block);
    if (!library) loadLib();
    loadLastTimes(session.user_id);
  };

  // The new one takes the old one's place, so what was open stays open
  const swapPicked = async (picked: Exercise[]): Promise<PickOutcome | void> => {
    const old = swapping;
    if (!old) return;
    try {
      const fresh = await db.training.swapExercise(session.id, old.key, picked[0].id, today);
      const before = new Set(session.blocks.map((b) => b.key));
      const next = fresh.blocks.find((b) => !before.has(b.key));
      changed.current = true;
      setSession(fresh);
      if (next) setOpenKey((current) => (current === old.key ? next.key : current));
      setSwapping(null);
    } catch (err) {
      const message = trainingErrorMessage(err, '');
      const reason = !message || message.startsWith("Couldn't reach") ? 'Check your connection and try again.' : message;
      return { failedIds: [picked[0].id], error: `Couldn't swap ${old.name}. ${reason}` };
    }
  };

  const removeBlock = async (block: WorkoutBlock) => {
    setConfirmDelete(null);
    setRemovingBlock(block.key);
    try {
      const fresh = await db.training.removeExercise(session.id, block.key);
      changed.current = true;
      setSession(fresh);
      setOpenKey((current) => (current === block.key ? firstUnfinished(fresh.blocks, fresh.sets) : current));
    } catch (err) {
      toast.error(trainingErrorMessage(err, `Couldn't delete ${block.name}. Check your connection and try again.`));
    } finally {
      setRemovingBlock(null);
    }
  };

  // ============================================
  // THE SCREEN
  // ============================================

  const menuItems: OverflowMenuItem[] = [];
  if (!summary) {
    if (onMove && canMoveOrRemove(session)) menuItems.push({ label: 'Move', onPress: () => onMove(session) });
    if (canMoveOrRemove(session)) menuItems.push({ label: 'Remove', destructive: true, onPress: () => setConfirm('remove') });
  }

  const footer = summary ? (
    <Button fullWidth className="min-h-[48px]" onClick={() => onClose(true)}>
      Done
    </Button>
  ) : isRemoved ? (
    <Button fullWidth className="min-h-[48px]" onClick={restore} disabled={busy}>
      {busy ? 'Restoring…' : 'Restore workout'}
    </Button>
  ) : isFuture ? (
    neverStarted ? (
      <Button fullWidth className="min-h-[48px]" onClick={moveToToday} disabled={busy}>
        {busy ? 'Moving…' : 'Move to today'}
      </Button>
    ) : null
  ) : locked ? (
    <Button fullWidth className="min-h-[48px]" onClick={() => setEditing(true)}>
      Edit workout
    </Button>
  ) : session.status === 'done' ? (
    <Button fullWidth className="min-h-[48px]" onClick={requestClose}>
      Done
    </Button>
  ) : toStart ? (
    <Button fullWidth className="min-h-[48px]" onClick={() => setBegun(true)}>
      Start workout
    </Button>
  ) : (
    <Button
      fullWidth
      className="min-h-[48px]"
      onClick={() => (notTicked > 0 ? setConfirm('finish') : askThenFinish())}
      disabled={busy || loggedCount === 0}
    >
      {busy ? 'Finishing…' : 'Finish workout'}
    </Button>
  );
  // The rest shows only while the workout is being done
  const resting = !!rest && !summary && !isRemoved && !isFuture && !locked && session.status !== 'done';

  const renderSets = (block: WorkoutBlock, history: ExerciseHistory | undefined) => {
    const count = rowCount(block, session.sets);
    const drops = dropSetNumbers(block);
    const warmUps = warmUpPercents(warmUpCount(block));
    // The warm-ups go by the weight of the first set: typed or ticked today, else the one its box shows
    const firstKey = rowKey(block.key, 0);
    const typedFirst = parseDecimal(typed[firstKey]?.kg ?? '');
    const firstWeight =
      typedFirst != null
        ? liftKg(typedFirst, unit, [behind(firstKey, typed[firstKey].kg, unit)])
        : lastTimeFor(history?.last, 0)?.weight_kg ?? targetFor(block, 0)?.weight_kg;
    // A row that is still saving keeps its place
    const rowsBusy = [...saving].some((key) => key.startsWith(`${block.key}:`));
    // What to do with the weight today, where the coach turned the target on
    // (a workout still to do). It goes by this workout's earlier days; the
    // first day of a workout, and a history that can't load, go by last time.
    const targetOn = session.status === 'planned' && block.auto_target === true && block.kind === 'weight_reps';
    const past = earlier?.get(block.exercise_id);
    const lastOnly = history?.last ? [history.last] : [];
    // A target the coach saved in words takes its place, dated, until the
    // client has done the exercise once more
    const written = targetOn ? liveTargetNote(block.target_note, session.user_id, history?.last?.date) : null;
    // The library says whether it is a dumbbell, which sets the size of the next step
    const waiting = !written && targetOn && ((!earlier && !lastTimesFailed) || (!library && !libraryError));
    const target =
      targetOn && !written && !waiting
        ? targetNote(block, past && past.length > 0 ? past : lastOnly, unit, exerciseInfo(block.exercise_id)?.equipment)
        : null;
    return (
      <>
        {written ? (
          <div className="mt-3">
            <p className="text-[13px] leading-[1.45] tabular-nums text-clay-text break-words">{written.text}</p>
            <p className="text-[11px] leading-[15px] text-ink-muted mt-0.5">Set {dayMonth(written.on)}</p>
          </div>
        ) : waiting ? (
          <div className="mt-3 h-[38px]" aria-hidden="true" />
        ) : target ? (
          <p className="mt-3 text-[13px] leading-[1.45] tabular-nums text-clay-text">{target}</p>
        ) : (
          <div className="text-xs text-ink-muted tabular-nums mt-3">{bestLine(block.kind, history?.best, today, unit)}</div>
        )}

        <div className={`grid ${gridCols(block.kind)} gap-2 items-center mt-3 text-[11px] text-ink-muted`}>
          <span>Set</span>
          <span>Last time</span>
          {block.kind === 'weight_reps' && <span className="text-center">{unit}</span>}
          <span className="text-center">{block.kind !== 'time' ? 'Reps' : inMinutes(block) ? 'Minutes' : 'Seconds'}</span>
          <span className="sr-only">Tick</span>
        </div>
        {warmUps.map((percent, i) => (
          <WarmUpRow
            key={`w${i}`}
            index={i}
            percent={percent}
            weight={warmUpWeight(firstWeight, percent, unit)}
            unit={unit}
            ticked={warmTicksOf(block.key).includes(i)}
            // Ticks aren't kept past the day, so a finished workout doesn't show empty ones
            hasTick={session.status !== 'done' || warmTicksOf(block.key).includes(i)}
            disabled={readOnly}
            onTick={() => tickWarmUp(block.key, i)}
            onDelete={() => changeTheSets(block.key, 'warm_up_delete', i)}
          />
        ))}
        {warmUps.length > 0 && <p className="-mt-1 pb-1.5 text-[11px] text-ink-muted">{WARM_UP_SHORT}</p>}
        {Array.from({ length: count }, (_, i) => {
          const key = rowKey(block.key, i);
          const set = logged.get(key);
          const t = typed[key] ?? EMPTY;
          const last = lastTimeFor(history?.last, i);
          return (
            <SetRow
              key={key}
              kind={block.kind}
              minutes={inMinutes(block)}
              index={i}
              target={targetFor(block, i)}
              last={last ? shortSetText(block.kind, last, unit) : null}
              lastSet={last}
              unit={unit}
              typed={t}
              logged={!!set}
              dirty={!!set && !matchesLogged(block, t, set, unit)}
              saving={saving.has(key)}
              error={rowErrors[key] ?? null}
              disabled={readOnly}
              drop={drops.includes(i + 1)}
              dropHow={drops[0] === i + 1}
              best={bestRows.has(key)}
              menu={
                readOnly
                  ? []
                  : [
                      ...(block.kind === 'weight_reps'
                        ? [
                            drops.includes(i + 1)
                              ? { label: 'Make it a normal set', onPress: () => changeTheSets(block.key, 'drop_off', i) }
                              : { label: 'Make it a drop set', onPress: () => changeTheSets(block.key, 'drop_on', i) },
                          ]
                        : []),
                      ...(count > 1 ? [{ label: 'Delete set', destructive: true, onPress: () => changeTheSets(block.key, 'delete', i) }] : []),
                    ]
              }
              menuDisabled={rowsBusy}
              onChange={(patch) => {
                setTyped((prev) => ({ ...prev, [key]: { ...(prev[key] ?? EMPTY), ...patch } }));
                if (rowErrors[key]) setRowError(key, null);
              }}
              onTick={() => tick(block, i)}
            />
          );
        })}
        {!readOnly && (
          <div className="flex gap-6">
            {count < SETS_MAX && <RowButton onPress={() => changeTheSets(block.key, 'add')}>Add set</RowButton>}
            {/* A warm-up comes before the first set, so it is offered until that one is ticked */}
            {block.kind === 'weight_reps' && warmUps.length < WARM_UP_MAX && !session.sets.some((s) => s.block_key === block.key) && (
              <RowButton onPress={() => changeTheSets(block.key, 'warm_up_add')}>Add warm-up</RowButton>
            )}
          </div>
        )}
      </>
    );
  };

  /** A walk: nothing to fill in, one tick when it is done */
  const renderDone = (block: WorkoutBlock) => {
    const key = rowKey(block.key, 0);
    const isLogged = logged.has(key);
    const isSaving = saving.has(key);
    const error = rowErrors[key] ?? null;
    return (
      <>
        <div className="flex items-center justify-between gap-3 h-12 mt-2">
          <span className="text-sm text-ink">{isLogged ? 'Done' : 'Tick it when you have done it'}</span>
          <TickButton
            look={tickLook({ saving: isSaving, ticked: isLogged, error: !!error, ready: false, disabled: readOnly })}
            saving={isSaving}
            disabled={readOnly || isSaving}
            pressed={isLogged}
            label={isLogged ? `Untick ${block.name}` : `Tick ${block.name} as done`}
            onTick={() => tick(block, 0)}
          />
        </div>
        {error && (
          <p className="pb-1.5 text-[11px] text-danger" role="alert">
            {error}
          </p>
        )}
      </>
    );
  };

  const renderHow = (block: WorkoutBlock) => {
    const info = exerciseInfo(block.exercise_id);
    // The line's own parts where the coach changed them for this workout, the exercise's usual ones otherwise
    const own = howToFields(block.how_to);
    const how = howToForLine(info?.instructions, block.how_to);
    const steps = howToSteps(how.technique);
    // The parts are named once there is a tempo or an attention cue in words;
    // text from before the three parts shows as plain steps, as it always did.
    const named = !!(how.tempo || how.attention);
    const partLabel = 'mb-0.5 text-xs text-ink-muted';
    const partText = 'text-sm leading-[1.45] text-ink break-words';
    const where = [info?.bodyPart, info?.equipment].filter(Boolean).join(' · ');
    return (
      <div className="pb-2">
        {steps.length > 0 ? (
          <div className="mt-3.5">
            {named && <div className={partLabel}>Technique</div>}
            {steps.length === 1 ? (
              <p className={partText}>{steps[0]}</p>
            ) : (
              <ol>
                {steps.map((step, i) => (
                  <li key={i} className="flex gap-2.5 py-[5px] text-sm leading-[1.45] text-ink">
                    <span className="w-4 shrink-0 text-ink-muted tabular-nums">{i + 1}</span>
                    <span className="min-w-0 break-words">{step}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : !info && !libraryError && library === null ? (
          <div className="mt-3.5 space-y-2" aria-label="Loading how to do it">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-5/6" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        ) : !info && libraryError ? (
          <div className="mt-3.5">
            <p className="text-[13px] text-ink" role="alert">
              {libraryError}
            </p>
            <Button variant="text" size="sm" onClick={loadLib}>
              Try again
            </Button>
          </div>
        ) : named ? null : (
          <p className="mt-3.5 text-[13px] text-ink-muted">No steps written for this one yet.</p>
        )}
        {/* Tempo: this line's own words first, then its tempo boxes, then the exercise's usual one.
            Bolder than the rest: the videos never say it, so here is the only place to find it. */}
        {block.tempo && !own.tempo && !named ? (
          <p className="mt-3.5 text-[13px] leading-[1.45] text-ink tabular-nums">
            <span className="text-ink-muted">Tempo {tempoCode(block.tempo)}: </span>
            <span className="font-semibold">{tempoSentence(block.tempo)}.</span>
          </p>
        ) : own.tempo || block.tempo || how.tempo ? (
          <div className="mt-3.5">
            <div className={partLabel}>Tempo</div>
            <p className={`${partText} font-semibold tabular-nums`}>{own.tempo || (block.tempo ? `${tempoSentence(block.tempo)}.` : how.tempo)}</p>
          </div>
        ) : null}
        {how.attention && (
          <div className="mt-3.5">
            <div className={partLabel}>Attention</div>
            <p className={`${partText} whitespace-pre-line`}>{how.attention}</p>
          </div>
        )}
        {warmUpCount(block) > 0 && <p className="mt-3.5 text-[13px] leading-[1.45] text-ink">{warmUpHow(warmUpCount(block))}</p>}
        {dropSetNumbers(block).length > 0 && (
          <p className="mt-3.5 text-[13px] leading-[1.45] text-ink">{dropSetHow(dropSetNumbers(block), block.sets.length)}</p>
        )}
        {places.get(block.key) && (
          <p className="mt-3.5 text-[13px] leading-[1.45] text-ink">
            {supersetSentence(
              (places.get(block.key)?.keys ?? [])
                .filter((key) => key !== block.key)
                .map((key) => session.blocks.find((b) => b.key === key)?.name ?? '')
                .filter(Boolean),
              restWords(block),
              names.get(block.key) ? supersetLabel(names.get(block.key)) : null
            )}
          </p>
        )}
        {where && <p className="mt-2.5 text-xs text-ink-muted">{where}</p>}
        {info?.videoId && <ExerciseVideo key={info.videoId} videoId={info.videoId} name={block.name} />}
      </div>
    );
  };

  const renderOpen = (block: WorkoutBlock) => {
    const tab = tabs[block.key] ?? 'sets';
    const ids = { sets: `${block.key}-sets`, how: `${block.key}-how` };
    return (
      <div className={`px-4 pt-3.5 pb-2.5 animate-entry-in ${removingBlock === block.key ? 'opacity-60' : ''}`}>
        <div className="flex items-start gap-2">
          <button type="button" onClick={() => toggleBlock(block.key)} aria-expanded className="min-w-0 flex-1 text-left">
            <span className="block text-[15px] font-semibold text-ink break-words">{block.name}</span>
            <span className="block text-xs text-ink-muted tabular-nums mt-0.5">{planLine(forPlan(block), unit)}</span>
          </button>
          {!locked && canChangeBlock(session, block) && (
            <OverflowMenu
              accessibilityLabel={`Swap or delete ${block.name}`}
              icon={<SwapIcon />}
              className="-mr-2.5 -mt-2.5"
              disabled={removingBlock !== null}
              items={[
                { label: 'Swap exercise', onPress: () => openSwap(block) },
                { label: 'Delete exercise', destructive: true, onPress: () => setConfirmDelete(block) },
              ]}
            />
          )}
        </div>
        <div role="tablist" aria-label={block.name} className="flex gap-5 mt-3 border-b border-line-divider">
          {(['sets', 'how'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`${ids[t]}-tab`}
              aria-selected={tab === t}
              aria-controls={`${ids[t]}-panel`}
              onClick={() => setTabs((prev) => ({ ...prev, [block.key]: t }))}
              className={`h-8 text-[13px] font-medium transition-colors duration-150 ${
                tab === t ? 'text-ink shadow-[inset_0_-2px_0_rgb(var(--c-ink))]' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t === 'sets' ? (isTextOnly(block) ? 'To do' : 'Sets') : 'How to do it'}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`${ids[tab]}-panel`} aria-labelledby={`${ids[tab]}-tab`}>
          {tab !== 'sets' ? renderHow(block) : isTextOnly(block) ? renderDone(block) : renderSets(block, session.history?.[block.exercise_id])}
        </div>
      </div>
    );
  };

  const renderFolded = (block: WorkoutBlock) => {
    const finished = blockProgress(block, session.sets).finished;
    return (
      <button
        type="button"
        onClick={() => toggleBlock(block.key)}
        aria-expanded={false}
        className="w-full min-h-[58px] px-4 py-2.5 flex items-center gap-3 text-left hover:bg-paper-inset/50 active:bg-paper-inset transition-colors duration-150"
      >
        <span className="w-[18px] shrink-0 flex justify-center">
          {finished && (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" className="text-ink" aria-label="Done">
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </svg>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium text-ink break-words">{block.name}</span>
          <span className="block text-xs text-ink-muted tabular-nums mt-px">
            {finished ? finishedLine(block, session.sets, unit) : foldedLine(forPlan(block), session.sets, unit)}
          </span>
        </span>
      </button>
    );
  };

  const workoutBody = (
    <>
      {session.blocks.length > 0 && (
        <div>
          <div className="h-[3px] rounded-full bg-paper-deep overflow-hidden">
            <div
              className="h-full rounded-full bg-clay transition-[width] duration-200 ease-out"
              style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
            />
          </div>
          <div className="flex items-baseline justify-between gap-3 text-xs text-ink-muted tabular-nums mt-[7px]">
            <span>
              {progress.done} of {plural(progress.total, 'set')} done
            </span>
            <span className="flex items-baseline gap-3">
              {clockOn && startedMs != null && <WorkoutClock startedMs={startedMs} />}
              {session.blocks.some((b) => b.kind === 'weight_reps') && <UnitToggle quiet className="-mr-1.5" />}
            </span>
          </div>
        </div>
      )}

      {isFuture && (
        <Notice>
          Planned for {dayShort(session.session_date)}.
        </Notice>
      )}
      {isRemoved && (
        <Notice>{session.removed_by_client ? 'You removed this workout.' : 'Your coach removed this workout.'} Restore it to log it.</Notice>
      )}
      {showPastChoice && (
        <Notice>
          Planned for {dayShort(session.session_date)}.
          <span className="flex -mb-2">
            <Button variant="text" size="sm" onClick={moveToToday} disabled={busy}>
              {busy ? 'Moving…' : 'Move to today'}
            </Button>
          </span>
        </Notice>
      )}
      {session.status === 'done' && <Notice>{locked ? 'Finished.' : 'Change a number, then tap its tick to save it.'}</Notice>}

      {session.instructions && <CoachNote text={session.instructions} />}

      {session.blocks.length === 0 ? (
        <div className="text-center pt-14 pb-2">
          <p className="text-[13px] text-ink-muted">No exercises yet</p>
        </div>
      ) : (
        <div className="mt-3.5 space-y-3.5">
          {runs.map((run) => {
            return (
              <Card key={run.keys[0]} className="overflow-hidden">
                {/* A named superset: its name where "Superset" used to be, and its rest, once */}
                {run.name && (
                  <div className="px-4 pt-[11px] pb-2.5 border-b border-line-divider">
                    <h2 className="t-label">{supersetLabel(run.name)}</h2>
                    <p className="mt-1 text-[13px] leading-[1.45] text-ink tabular-nums">{supersetHow(namedRestText(run.name))}</p>
                  </div>
                )}
                {run.keys.map((key, i) => {
                  const block = session.blocks.find((b) => b.key === key);
                  if (!block) return null;
                  return (
                    <div
                      key={block.key}
                      ref={(el) => {
                        if (el) blockEls.current.set(block.key, el);
                        else blockEls.current.delete(block.key);
                      }}
                      className={`relative ${i > 0 ? 'border-t border-line-divider' : ''}`}
                    >
                      {places.get(block.key) && <span aria-hidden className="bg-ink" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 }} />}
                      {!run.name && places.get(block.key)?.position === 0 && (
                        <div className="px-4 pt-2.5 -mb-1.5">
                          <div className="text-xs font-medium text-ink-soft">Superset</div>
                          <p className="mt-1 text-[13px] leading-[1.45] text-ink tabular-nums">{supersetHow(restWords(block))}</p>
                        </div>
                      )}
                      {sameGroup(openKey, block.key) ? renderOpen(block) : renderFolded(block)}
                    </div>
                  );
                })}
              </Card>
            );
          })}
        </div>
      )}

      {!isRemoved && !locked && (
        <div className={session.blocks.length === 0 ? 'flex justify-center' : ''}>
          <Button variant="text" onClick={openPicker} className="mt-1.5 px-0.5">
            <PlusIcon />
            Add exercise
          </Button>
        </div>
      )}
    </>
  );

  const summaryBody = summary && (
    <>
      <div className="text-center pt-10 pb-6 animate-entry-in">
        <div className="mx-auto h-14 w-14 rounded-full bg-ink text-ink-on flex items-center justify-center">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
        <h2 className="mt-4 t-title-sm">Workout done</h2>
        <p className="mt-1 text-[13px] text-ink-muted tabular-nums">
          {plural(summary.sets, 'set')} · {plural(summary.exercises, 'exercise')}
          {summary.minutes ? ` · ${summary.minutes} min` : ''}
        </p>
      </div>
      {summary.bests.length > 0 && (
        <Card className="p-4 animate-entry-in">
          <div className="t-label mb-2">{summary.bests.length === 1 ? 'New best' : 'New bests'}</div>
          <div className="space-y-1.5">
            {summary.bests.map((best) => (
              <div key={best.name} className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-ink">{best.name}</span>
                <span className="text-sm font-semibold text-clay-text tabular-nums">{setText(best.kind, best.set, unit)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );

  return (
    <Shell
      title={session.name}
      subtitle={subtitle}
      menu={menuItems.length > 0 ? <OverflowMenu items={menuItems} accessibilityLabel={`More for ${session.name}`} disabled={busy} /> : null}
      status={resting && rest ? <RestTimer key={rest.endsAt} endsAt={rest.endsAt} onClose={endRest} /> : null}
      onBack={summary ? () => onClose(true) : requestClose}
      footer={footer}
      scrollRef={scrollRef}
    >
      {summaryBody || workoutBody}

      <ExercisePickerSheet
        open={pickerOpen || swapping !== null}
        single={swapping !== null}
        exercises={library}
        onClose={() => {
          setPickerOpen(false);
          setSwapping(null);
        }}
        onPick={swapping ? swapPicked : addPicked}
        notes={lastTimes}
        loadError={library ? null : libraryError}
        onRetry={loadLib}
      />

      <ConfirmDialog
        open={confirmDelete !== null}
        title={`Delete ${confirmDelete?.name ?? 'this exercise'}?`}
        message="It comes off this workout."
        confirmLabel="Delete"
        destructive
        onConfirm={() => confirmDelete && removeBlock(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />

      <ConfirmDialog
        open={confirm === 'finish'}
        title={`${plural(notTicked, 'set')} not ticked`}
        message="Finish anyway? Only the ticked sets are saved."
        confirmLabel="Finish"
        cancelLabel="Keep going"
        onConfirm={() => {
          setConfirm(null);
          askThenFinish();
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'keep'}
        title={`Save this as your new ${session.name}?`}
        message={`${swaps} If you save it, ${session.name} stays this way from now on. If not, only this one is different.`}
        confirmLabel="Yes, save"
        cancelLabel="Just this once"
        onConfirm={() => finish(true)}
        onCancel={() => finish(false)}
        onDismiss={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'close'}
        title="Some numbers aren't saved"
        message={`${plural(unsavedCount, 'set')} ${unsavedCount === 1 ? 'has' : 'have'} numbers that aren't ticked. A set only saves when you tap its tick.`}
        confirmLabel="Close anyway"
        cancelLabel="Keep logging"
        destructive
        onConfirm={() => onClose(changed.current)}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'remove'}
        title={`Remove ${session.name}?`}
        message={
          mine
            ? "You added this workout, so removing it deletes it. This can't be undone."
            : 'It comes off your calendar and your coach sees it was removed. You can restore it from Calendar.'
        }
        confirmLabel="Remove"
        destructive
        onConfirm={removeWorkout}
        onCancel={() => setConfirm(null)}
      />
    </Shell>
  );
}

// ============================================
// PIECES
// ============================================

const gridCols = (kind: WorkoutBlock['kind']) =>
  kind === 'weight_reps' ? 'grid-cols-[28px_minmax(0,1fr)_62px_62px_40px]' : 'grid-cols-[28px_minmax(0,1fr)_92px_40px]';

/** The time now, kept ticking while the piece that asks is on screen */
function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** "Workout time 12:34", counted from the first tick. A workout left open for hours shows none. */
function WorkoutClock({ startedMs }: { startedMs: number }) {
  const elapsed = useNow(1000) - startedMs;
  if (elapsed < 0 || elapsed > CLOCK_MAX_MS) return null;
  const text = clockText(elapsed / 1000);
  return (
    <span role="timer" aria-label={`Workout time ${text}`}>
      Workout time <span className="text-ink">{text}</span>
    </span>
  );
}

/**
 * The rest after a set: a small "Rest 2:28" at the top of the screen, beside
 * the ⋯ menu. Nothing to press: ticking the next set starts the next rest.
 * It is worked out from the clock, so it is still right after the phone was
 * locked. When it runs out it says "Rest over" (with a short buzz where the
 * phone can), then clears itself.
 */
function RestTimer({ endsAt, onClose }: { endsAt: number; onClose: () => void }) {
  const now = useNow(250);
  const over = now >= endsAt;
  const gone = now >= endsAt + REST_OVER_MS;
  const left = clockText(Math.max(0, Math.ceil((endsAt - now) / 1000)));
  useEffect(() => {
    if (!over) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(200);
    } catch {
      // No buzz on this phone: the screen says it
    }
  }, [over]);
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  return (
    <span className="text-sm font-semibold text-clay-text tabular-nums whitespace-nowrap animate-fade-in" role="timer" aria-label={over ? 'Rest over' : `Rest, ${left} left`}>
      {over ? 'Rest over' : `Rest ${left}`}
    </span>
  );
}

function SwapIcon() {
  return (
    <svg className="text-ink-muted" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 8h13M15 5l3 3-3 3" />
      <path d="M19 16H6M9 13l-3 3 3 3" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** The Bunny Stream library the form videos are in */
const VIDEO_LIBRARY = 693813;

/**
 * The exercise's form video, under the words of How to do it. On a phone it is
 * as wide as they are. It is filmed upright, so on a big screen it is as
 * wide as it can be with the whole video on screen, and never under 300px:
 * narrower than that, the player's own row of buttons is cut off. Nothing is
 * fetched until How to do it is opened, and nothing plays until the client
 * presses play.
 */
function ExerciseVideo({ videoId, name }: { videoId: string; name: string }) {
  const [ready, setReady] = useState(false);
  return (
    <div className="relative mt-3.5 mx-auto w-full md:max-w-[clamp(300px,calc((100dvh-12rem)*9/16),420px)] aspect-[9/16] overflow-hidden rounded-card bg-paper-inset">
      {!ready && <Skeleton className="absolute inset-0" />}
      <iframe
        src={`https://iframe.mediadelivery.net/embed/${VIDEO_LIBRARY}/${videoId}?autoplay=false&preload=false&playsinline=true&compactControls=true`}
        title={`${name}: form video`}
        className="absolute inset-0 h-full w-full border-0"
        allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen
        onLoad={() => setReady(true)}
      />
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className="mt-3.5 text-[13px] leading-[1.45] text-ink-soft">{children}</div>;
}

/** The coach's note for the whole workout: two lines, with More for the rest */
function CoachNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [clamped, setClamped] = useState(false);
  const ref = useRef<HTMLParagraphElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    observer?.observe(el);
    return () => observer?.disconnect();
  }, [text, open]);

  return (
    <div className="mt-3.5 text-[13px] leading-[1.45] text-ink-soft">
      <p ref={ref} className={`whitespace-pre-line break-words ${open ? '' : 'line-clamp-2'}`}>
        <span className="text-ink-muted">From your coach: </span>
        {text}
      </p>
      {(clamped || open) && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="min-h-[32px] text-[13px] font-medium text-ink hover:text-ink-soft transition-colors duration-150"
        >
          {open ? 'Less' : 'More'}
        </button>
      )}
    </div>
  );
}

function Shell({
  title,
  subtitle,
  menu,
  status,
  onBack,
  footer,
  scrollRef,
  children,
}: {
  title: string;
  subtitle?: string;
  menu?: React.ReactNode;
  /** A small line of words before the menu (the rest running) */
  status?: React.ReactNode;
  onBack: () => void;
  footer?: React.ReactNode;
  scrollRef?: React.Ref<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <Portal>
      <div className="fixed inset-0 z-[65] bg-paper flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label={title}>
        <header className="shrink-0 px-1 md:px-6" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top, 0px))' }}>
          <div className="max-w-2xl mx-auto flex items-center gap-0.5 min-h-[52px]">
            <button
              type="button"
              onClick={onBack}
              className="w-11 h-11 shrink-0 flex items-center justify-center rounded-ctrl text-ink hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150 md:-ml-3"
              aria-label="Close workout"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" />
              </svg>
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 min-w-0">
                <h1 className="t-title-sm truncate">{title}</h1>
              </div>
              {subtitle && <div className="mt-px text-xs text-ink-muted truncate">{subtitle}</div>}
            </div>
            {status && <div className={`shrink-0 pl-2 ${menu ? 'pr-0.5' : 'pr-3'}`}>{status}</div>}
            {menu}
          </div>
        </header>
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 md:px-6">
          <div className="max-w-2xl mx-auto pt-2 pb-8">{children}</div>
        </div>
        {footer && (
          <div className="shrink-0 bg-paper px-4 md:px-6" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
            <div className="max-w-2xl mx-auto pt-2 pb-4">{footer}</div>
          </div>
        )}
      </div>
    </Portal>
  );
}

/** A quiet text button under the set table */
function RowButton({ children, onPress }: { children: React.ReactNode; onPress: () => void }) {
  return (
    <button type="button" onClick={onPress} className="h-9 text-[13px] font-medium text-ink-soft hover:text-ink transition-colors duration-150">
      {children}
    </button>
  );
}

/**
 * The first thing on a set's row: its number, W for a warm-up or D for a drop
 * set. Where there is something to change it is a small box, like the ones
 * for the numbers, and opens the set's menu.
 */
function SetBadge({ text, label, items, disabled = false }: { text: string; label: string; items: OverflowMenuItem[]; disabled?: boolean }) {
  const look = text === 'D' ? 'font-semibold text-adherence-alert-text' : text === 'W' ? 'font-semibold text-ink' : 'text-ink-soft';
  if (items.length === 0) {
    return (
      <span className={`text-[13px] tabular-nums ${look}`} aria-label={label}>
        {text}
      </span>
    );
  }
  return (
    <OverflowMenu
      align="start"
      accessibilityLabel={`${label}: change or delete`}
      className="-mx-2 hover:!bg-transparent active:!bg-transparent !bg-transparent"
      disabled={disabled}
      items={items}
      icon={
        <span className={`h-7 w-7 rounded-lg flex items-center justify-center text-[13px] tabular-nums ${look} ${text === 'D' ? 'bg-alert-soft' : 'bg-paper-inset'}`}>
          {text}
        </span>
      }
    />
  );
}

/** How the round tick looks in each state */
function tickLook(state: { saving: boolean; ticked: boolean; error: boolean; ready: boolean; disabled: boolean }): string {
  return state.saving
    ? 'border-[1.5px] border-line-strong'
    : state.ticked
      ? 'bg-ink text-ink-on'
      : state.error
        ? 'border-[1.5px] border-danger text-danger'
        : state.ready
          ? 'border-[1.5px] border-ink text-ink'
          : state.disabled
            ? 'border-[1.5px] border-line text-transparent'
            : 'border-[1.5px] border-ink-faint text-transparent group-hover:border-ink-muted';
}

/** The round tick at the end of a set row, and of a line that is just words */
function TickButton({ look, saving, disabled, pressed, label, onTick }: { look: string; saving: boolean; disabled: boolean; pressed: boolean; label: string; onTick: () => void }) {
  return (
    <button
      type="button"
      onClick={onTick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      className="group h-11 w-11 -mx-0.5 justify-self-center flex items-center justify-center rounded-full disabled:cursor-not-allowed"
    >
      <span className={`h-8 w-8 rounded-full flex items-center justify-center transition-colors duration-150 ${look}`}>
        {saving ? (
          <svg className="animate-spin h-4 w-4 text-ink-muted" viewBox="0 0 24 24" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        ) : (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        )}
      </span>
    </button>
  );
}

/** A warm-up set: what to load and how many reps, with only a tick to give */
function WarmUpRow({
  index,
  percent,
  weight,
  unit,
  ticked,
  hasTick,
  disabled,
  onTick,
  onDelete,
}: {
  index: number;
  percent: number;
  /** The number to load, or null while the first set's weight isn't known */
  weight: string | null;
  unit: WeightUnit;
  ticked: boolean;
  hasTick: boolean;
  disabled: boolean;
  onTick: () => void;
  onDelete: () => void;
}) {
  const number = 'text-center text-[15px] font-medium text-ink tabular-nums';
  return (
    <div className={`grid ${gridCols('weight_reps')} gap-2 items-center h-12`}>
      <SetBadge text="W" label={`Warm-up ${index + 1}`} items={disabled ? [] : [{ label: 'Delete warm-up', destructive: true, onPress: onDelete }]} />
      <span className="text-[13px] text-ink-muted tabular-nums">{percent}%</span>
      <span className={number} aria-label={weight ? `${weight} ${unit}` : `${percent}% of your weight`}>
        {weight ?? '–'}
      </span>
      <span className={number} aria-label="6 to 8 reps">
        {WARM_UP_REPS}
      </span>
      {hasTick && (
        <TickButton
          look={tickLook({ saving: false, ticked, error: false, ready: false, disabled })}
          saving={false}
          disabled={disabled}
          pressed={ticked}
          label={ticked ? `Untick warm-up ${index + 1}` : `Tick warm-up ${index + 1}`}
          onTick={onTick}
        />
      )}
    </div>
  );
}

interface SetRowProps {
  kind: WorkoutBlock['kind'];
  /** A run: its time is typed in minutes */
  minutes: boolean;
  index: number;
  target: SetTarget | undefined;
  last: string | null;
  /** The same set last time: what its blank boxes show, and what a straight tick saves */
  lastSet: HistorySet | null;
  /** The unit the weight box is typed in */
  unit: WeightUnit;
  typed: Typed;
  logged: boolean;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  disabled: boolean;
  /** Marked as a drop set, by the coach or the client */
  drop?: boolean;
  /** Say under it how to do one (once per exercise, under its first) */
  dropHow?: boolean;
  /** What tapping its number offers; none leaves a plain number */
  menu: OverflowMenuItem[];
  menuDisabled?: boolean;
  /** Ticked, and the heaviest (or most, or longest) they have ever done */
  best?: boolean;
  onChange: (patch: Partial<Typed>) => void;
  onTick: () => void;
}

function SetRow({ kind, minutes, index, target, last, lastSet, unit, typed, logged, dirty, saving, error, disabled, drop = false, dropHow = false, menu, menuDisabled = false, best = false, onChange, onTick }: SetRowProps) {
  // A blank box means "the number it shows": last time's for this set, else the coach's plan
  const range = target ? (target.reps_min != null && target.reps_max != null && target.reps_max !== target.reps_min ? `${target.reps_min}–${target.reps_max}` : target.reps_min ?? target.reps_max ?? null) : null;
  const repsHint = lastSet?.reps != null ? String(lastSet.reps) : range != null ? String(range) : 'reps';
  const kgHint = lastSet?.weight_kg != null ? liftText(Number(lastSet.weight_kg), unit) : target?.weight_kg != null ? liftText(Number(target.weight_kg), unit) : unit;
  const plannedOrLast = lastSet?.seconds ?? target?.seconds;
  const timeHint = plannedOrLast != null ? timeBoxText(plannedOrLast, minutes) : minutes ? 'min' : 'sec';
  // A soft fill, no outline: the outline shows only while typing, and on an error
  // A new best reads in orange, its numbers as well as the words under it
  const pb = best && logged && !dirty;
  const box = `h-10 w-full px-1 rounded-ctrl border bg-paper-inset text-center text-[15px] font-medium tabular-nums placeholder:text-ink-muted placeholder:font-normal focus:outline-none focus:border-ink-muted focus:bg-paper-raised transition-colors duration-150 ${
    pb ? 'text-clay-text' : 'text-ink disabled:text-ink-muted'
  } ${error ? 'border-danger' : 'border-transparent'}`;
  const onEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      onTick();
    }
  };
  const look = tickLook({ saving, ticked: logged && !dirty, error: !!error, ready: dirty || hasTyped(typed), disabled });

  return (
    <div>
      <div className={`grid ${gridCols(kind)} gap-2 items-center h-12`}>
        <SetBadge text={drop ? 'D' : String(index + 1)} label={drop ? `Set ${index + 1}, drop set` : `Set ${index + 1}`} items={menu} disabled={menuDisabled} />
        <span className="text-[13px] text-ink-muted tabular-nums truncate" title={last ?? undefined}>
          {last ?? '–'}
        </span>
        {kind === 'weight_reps' && (
          <input
            className={box}
            inputMode="decimal"
            enterKeyHint="next"
            placeholder={kgHint}
            value={typed.kg}
            disabled={disabled}
            onChange={(e) => onChange({ kg: e.target.value })}
            aria-label={`Set ${index + 1} ${unit}`}
          />
        )}
        {kind !== 'time' ? (
          <input
            className={box}
            inputMode="numeric"
            enterKeyHint="done"
            placeholder={repsHint}
            value={typed.reps}
            disabled={disabled}
            onChange={(e) => onChange({ reps: e.target.value })}
            onKeyDown={onEnter}
            aria-label={`Set ${index + 1} reps`}
          />
        ) : (
          <input
            className={box}
            inputMode={minutes ? 'decimal' : 'numeric'}
            enterKeyHint="done"
            placeholder={timeHint}
            value={typed.seconds}
            disabled={disabled}
            onChange={(e) => onChange({ seconds: e.target.value })}
            onKeyDown={onEnter}
            aria-label={`Set ${index + 1} ${minutes ? 'minutes' : 'seconds'}`}
          />
        )}
        <TickButton
          look={look}
          saving={saving}
          disabled={disabled || saving}
          pressed={logged && !dirty}
          label={logged ? (dirty ? `Save the change to set ${index + 1}` : `Untick set ${index + 1}`) : `Tick set ${index + 1}`}
          onTick={onTick}
        />
      </div>
      {error && (
        <p className="pb-1.5 text-[11px] text-danger" role="alert">
          {error}
        </p>
      )}
      {dropHow && <p className="-mt-1 pb-1.5 text-[11px] font-medium text-adherence-alert-text">{DROP_SET_SHORT}</p>}
      {pb && (
        <p className="-mt-1 pb-1.5 text-[11px] font-semibold text-clay-text animate-entry-in" role="status">
          New PB
        </p>
      )}
      {dirty && !error && <p className="pb-1.5 text-[11px] text-ink-soft">Changed. Tap the tick to save.</p>}
    </div>
  );
}
