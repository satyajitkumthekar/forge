/**
 * WorkoutBuilder - build or change a workout, full screen: its name, the
 * instructions shown before starting, then its exercises, each with its
 * sets ("3 sets × 8-12 reps @ 60 kg", or one line per set for a pyramid),
 * an optional tempo (up, pause at the top, down, pause at the bottom) and
 * its How to do it, which can be changed for this one workout (there are no
 * coach notes: the How to do it is the note). "Superset" ticks two or more
 * exercises and groups them (they move next to each other); "Drop set" marks
 * the sets of an exercise that are one.
 *
 * The exercises sit in the workout's three sections, a card each: Primary,
 * Secondary and Tertiary, each with its own rest after every set (the
 * section decides it, so a line in a section has no rest box of its own).
 * A new workout opens with all three; a section can be removed (its
 * exercises stay, outside the sections) and added back. A line outside the
 * sections (a walk) is a plain card and keeps its own rest box.
 *
 * What it changes depends on the target:
 *   template  a library workout (or your own copy of another coach's)
 *   session   one day of a client's calendar ("Edit this day"): only that
 *             day changes; exercises the client added stay theirs
 *   client    one of a client's program workouts. The caller decides what
 *             saving does: the client page saves it to the program after a
 *             sentence saying what changes on the calendar; the program
 *             editor takes it back into its draft.
 *
 * Quiet look: a header with the one black button, flat cards, the
 * exercises as rows split by hairlines, rare actions in a ⋯ menu.
 */

import React, { useEffect, useMemo, useState } from 'react';
import Card from '@/components/ui/Card';
import OverflowMenu from '@/components/ui/OverflowMenu';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import ExercisePickerSheet from '@/components/training/admin/ExercisePickerSheet';
import ExerciseFormSheet from '@/components/training/admin/ExerciseFormSheet';
import { BuilderHeader, CloseIcon, FieldLabel, NumBox, PillButton, PlusIcon, TextArea, TextBox } from '@/components/training/admin/fields';
import { TickBox } from '@/components/training/TrainToday';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import type { Exercise, ExerciseKind, SetTarget, TrainingSession, Workout, WorkoutBlock, WorkoutDraft, WorkoutSection } from '@/types/training';
import Portal from '../Portal';
import { newUuid } from '@/utils/training-habits';
import { tokens } from '@/lib/design-tokens';
import {
  builderGroups,
  canMoveLine,
  dropSetNumbers,
  dropSetWhere,
  HOW_TO_MAX,
  howToFields,
  moveLine,
  moveToSection,
  ownHowToText,
  restText,
  SECTION_NAME,
  SECTIONS,
  sectionInsertIndex,
  sectionRestText,
  sectionsOf,
  supersetPlaces,
  tempoSentence,
  tidySupersets,
  type HowToPart,
  type SupersetPlace,
} from '@/utils/training-workout';
import {
  allSetsSame,
  blockSummary,
  dayShort,
  isTextOnly,
  LIMITS,
  lineText,
  newBlockKey,
  parseDecimal,
  parseWhole,
  plural,
  tempoWords,
  nameTakenProblem,
  totalSets,
  trainingErrorMessage,
  workoutProblem,
} from '@/utils/training';
import { useWeightUnit } from '@/lib/weight-unit';
import { liftExample, liftKg, liftMaxWords, liftText, type WeightUnit } from '@/utils/units';

export type BuilderTarget =
  | { kind: 'template'; workout: Workout | null; canEdit: boolean }
  | { kind: 'session'; session: TrainingSession; clientName: string }
  | {
      kind: 'client';
      /** The program workout to change, or null for a new one (it gets a fresh uuid) */
      workout: WorkoutDraft | null;
      /** First name */
      clientName: string;
      /** The line under the title, e.g. "Upper/Lower 4 days · on Mon and Thu" */
      context?: string;
      /** The button's words: "Save changes", "Add to program", "Done" */
      saveLabel: string;
      /** What saving will do, as a sentence to confirm first; null saves straight away */
      preview?: (draft: WorkoutDraft) => Promise<string | null>;
      /** Save it, or hand it back to the program editor. Throws to show an error. */
      commit: (draft: WorkoutDraft) => Promise<void>;
      /** Offers "Remove from this program" (the program editor, for a workout off the schedule) */
      onRemove?: () => void;
    };

interface WorkoutBuilderProps {
  target: BuilderTarget;
  exercises?: Exercise[] | null;
  today: string;
  onClose: () => void;
  /** The saved library workout, or null after a client's workout was saved */
  onSaved: (saved: Workout | null) => void;
  onArchived?: (id: string) => void;
  onExerciseCreated?: (exercise: Exercise) => void;
  /** The names of the other workouts in the same library or program: this one can't reuse one */
  takenNames?: string[];
}

// ============================================
// DRAFTS: what the boxes hold while editing
// ============================================

interface SetDraft {
  repsMin: string;
  repsMax: string;
  /** The weight box as typed, in the unit on screen (kg or lbs) */
  kg: string;
  seconds: string;
  /** The saved weight the box opened with: typed back unchanged, it stays exactly that */
  kgWas?: number | null;
}

interface TempoDraft {
  up: string;
  top: string;
  down: string;
  bottom: string;
}

type OwnHowTo = Record<HowToPart, string | null>;
const USUAL_HOW_TO: OwnHowTo = { technique: null, tempo: null, attention: null };
const NO_HOW_TO: Record<HowToPart, string> = { technique: '', tempo: '', attention: '' };

/** The parts a saved line already has of its own */
const ownHowToDraft = (b: WorkoutBlock): OwnHowTo => {
  const own = howToFields(b.how_to);
  return { technique: own.technique || null, tempo: own.tempo || null, attention: own.attention || null };
};

interface BlockDraft {
  key: string;
  exercise_id: string;
  name: string;
  kind: ExerciseKind;
  /** This line's own How to do it, part by part: null follows the exercise's usual text */
  howTo: OwnHowTo;
  howToOpen: boolean;
  tempo: TempoDraft | null;
  vary: boolean;
  count: string;
  uniform: SetDraft;
  sets: SetDraft[];
  /** A day's workout only: the client added it (the server keeps it marked) */
  byClient: boolean;
  /** Shared by the exercises of one superset */
  superset: string | null;
  /** The section it is in: Primary, Secondary or Tertiary; null outside them */
  section: WorkoutSection | null;
  /** The sets that are drop sets, as set numbers from 1 (weighted exercises) */
  dropSets: number[];
  /** Seconds to rest after each set, as typed; null when no rest is set.
   *  A line in a section rests for the section's time: its own is not saved. */
  rest: string | null;
  /** A text-only line (a walk): what to do, as typed in its one box */
  text: string;
}

const toSetDraft = (t: SetTarget | undefined, unit: WeightUnit): SetDraft => ({
  repsMin: t?.reps_min != null ? String(t.reps_min) : '',
  repsMax: t?.reps_max != null && t.reps_max !== t.reps_min ? String(t.reps_max) : '',
  kg: t?.weight_kg != null ? liftText(Number(t.weight_kg), unit) : '',
  seconds: t?.seconds != null ? String(t.seconds) : '',
  kgWas: t?.weight_kg != null ? Number(t.weight_kg) : null,
});

const toDraft = (b: WorkoutBlock, unit: WeightUnit, section: WorkoutSection | null): BlockDraft => ({
  key: b.key,
  exercise_id: b.exercise_id,
  name: b.name,
  kind: b.kind,
  howTo: ownHowToDraft(b),
  howToOpen: false,
  tempo: b.tempo ? { up: String(b.tempo.up), top: String(b.tempo.top), down: String(b.tempo.down), bottom: String(b.tempo.bottom) } : null,
  vary: b.sets.length > 1 && !allSetsSame(b.sets),
  count: String(b.sets.length || 3),
  uniform: toSetDraft(b.sets[0], unit),
  sets: b.sets.map((t) => toSetDraft(t, unit)),
  byClient: b.added_by_client === true,
  superset: b.superset ?? null,
  section,
  dropSets: dropSetNumbers(b),
  rest: b.rest_seconds ? String(b.rest_seconds) : null,
  text: isTextOnly(b) ? lineText(b) : '',
});

const fromExercise = (e: Exercise, section: WorkoutSection | null = null): BlockDraft => ({
  key: newBlockKey(),
  exercise_id: e.id,
  name: e.name,
  kind: e.kind,
  howTo: USUAL_HOW_TO,
  howToOpen: false,
  tempo: null,
  vary: false,
  count: '3',
  uniform: e.kind === 'time' ? { repsMin: '', repsMax: '', kg: '', seconds: '30' } : { repsMin: '8', repsMax: '12', kg: '', seconds: '' },
  sets: [],
  byClient: false,
  superset: null,
  section,
  dropSets: [],
  rest: null,
  text: '',
});

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseSet(kind: ExerciseKind, d: SetDraft, label: string, unit: WeightUnit): Parsed<SetTarget> {
  if (kind === 'time') {
    const raw = d.seconds.trim();
    if (!raw) return { ok: true, value: { seconds: null } };
    const n = parseWhole(raw);
    if (n == null || n < 1 || n > LIMITS.secondsMax) return { ok: false, error: `${label}: seconds should be a whole number from 1 to 86400.` };
    return { ok: true, value: { seconds: n } };
  }
  const minRaw = d.repsMin.trim();
  const maxRaw = d.repsMax.trim();
  let min = minRaw ? parseWhole(minRaw) : null;
  let max = maxRaw ? parseWhole(maxRaw) : null;
  if ((minRaw && min == null) || (maxRaw && max == null)) return { ok: false, error: `${label}: reps should be whole numbers.` };
  if (min == null && max != null) {
    min = max;
    max = null;
  }
  if (min != null && max != null && max === min) max = null;
  if ((min ?? 0) > LIMITS.repsMax || (max ?? 0) > LIMITS.repsMax) return { ok: false, error: `${label}: reps go up to 1000.` };
  if (min != null && max != null && max < min) return { ok: false, error: `${label}: a rep range goes from the lower number to the higher one.` };
  let kg: number | null = null;
  if (kind === 'weight_reps' && d.kg.trim()) {
    const typed = parseDecimal(d.kg);
    if (typed == null) return { ok: false, error: `${label}: weight should be a number, like ${liftExample(unit)}.` };
    kg = liftKg(typed, unit, [d.kgWas]);
    if (kg > LIMITS.weightMax) return { ok: false, error: `${label}: weight goes up to ${liftMaxWords(unit)}.` };
  }
  return { ok: true, value: { reps_min: min, reps_max: max, weight_kg: kind === 'weight_reps' ? kg : null } };
}

function parseTempoPart(raw: string, allowX: boolean): number | 'X' | null {
  const s = raw.trim();
  if (!s) return 0;
  if (allowX && s.toUpperCase() === 'X') return 'X';
  const n = parseWhole(s);
  return n != null && n <= LIMITS.tempoMax ? n : null;
}

function toBlock(d: BlockDraft, usual: Record<HowToPart, string> = NO_HOW_TO, unit: WeightUnit = 'kg'): Parsed<WorkoutBlock> {
  // A walk is just its words: one open set stands in for the sets it doesn't have
  if (isTextOnly(d)) {
    const text = d.text.trim();
    if (text.length > LIMITS.lineTextMax) return { ok: false, error: `${d.name}: keep it to ${LIMITS.lineTextMax} characters.` };
    const howTo = ownHowToText(d.howTo, usual);
    if (howTo.length > LIMITS.instructionsMax) return { ok: false, error: `${d.name}: How to do it can be up to 2,000 characters.` };
    return {
      ok: true,
      value: {
        key: d.key,
        exercise_id: d.exercise_id,
        name: d.name,
        kind: d.kind,
        notes: null,
        ...(howTo ? { how_to: howTo } : {}),
        text,
        tempo: null,
        sets: [{ seconds: null }],
        ...(d.superset ? { superset: d.superset } : {}),
        section: d.section ?? 'none',
      },
    };
  }
  let sets: SetTarget[];
  if (d.vary) {
    if (d.sets.length < 1 || d.sets.length > LIMITS.setsMax) return { ok: false, error: `${d.name}: give it 1 to 20 sets.` };
    sets = [];
    for (let i = 0; i < d.sets.length; i++) {
      const parsed = parseSet(d.kind, d.sets[i], `${d.name}, set ${i + 1}`, unit);
      if (!parsed.ok) return parsed;
      sets.push(parsed.value);
    }
  } else {
    const count = parseWhole(d.count);
    if (count == null || count < 1 || count > LIMITS.setsMax) return { ok: false, error: `${d.name}: give it 1 to 20 sets.` };
    const parsed = parseSet(d.kind, d.uniform, d.name, unit);
    if (!parsed.ok) return parsed;
    sets = Array.from({ length: count }, () => ({ ...parsed.value }));
  }
  let tempo: WorkoutBlock['tempo'] = null;
  if (d.tempo) {
    const up = parseTempoPart(d.tempo.up, true);
    const top = parseTempoPart(d.tempo.top, false);
    const down = parseTempoPart(d.tempo.down, false);
    const bottom = parseTempoPart(d.tempo.bottom, false);
    if (up == null || top == null || down == null || bottom == null) {
      return { ok: false, error: `${d.name}: tempo takes whole seconds from 0 to 20, or X for Up.` };
    }
    tempo = { up, top: top as number, down: down as number, bottom: bottom as number };
  }
  // Only the parts that differ from what the client would read anyway are the line's own
  const howTo = ownHowToText(d.howTo, { ...usual, tempo: tempo ? tempoSentence(tempo) : usual.tempo });
  if (howTo.length > LIMITS.instructionsMax) return { ok: false, error: `${d.name}: How to do it can be up to 2,000 characters.` };
  const drops = d.kind === 'weight_reps' ? dropSetNumbers({ sets, drop_sets: d.dropSets }) : [];
  // A line in a section rests for the section's time, so it carries none of its own
  let rest: number | null = null;
  if (d.rest != null && !d.section) {
    rest = parseWhole(d.rest);
    if (rest == null || rest < 1 || rest > LIMITS.restMax) return { ok: false, error: `${d.name}: rest takes whole seconds from 1 to 900.` };
  }
  return {
    ok: true,
    value: {
      key: d.key,
      exercise_id: d.exercise_id,
      name: d.name,
      kind: d.kind,
      notes: null,
      ...(howTo ? { how_to: howTo } : {}),
      tempo,
      sets,
      ...(d.superset ? { superset: d.superset } : {}),
      section: d.section ?? 'none',
      ...(drops.length ? { drop_sets: drops } : {}),
      ...(rest ? { rest_seconds: rest } : {}),
    },
  };
}

type Collected = { name: string; instructions: string | null; blocks: WorkoutBlock[] };

// ============================================
// BUILDER
// ============================================

export default function WorkoutBuilder({
  target,
  exercises: givenExercises,
  today,
  onClose,
  onSaved,
  onArchived,
  onExerciseCreated,
  takenNames,
}: WorkoutBuilderProps) {
  const source = target.kind === 'template' ? target.workout : target.kind === 'session' ? target.session : target.workout;
  const canEdit = target.kind !== 'template' || target.canEdit;
  const asCopy = target.kind === 'template' && !!target.workout && !target.canEdit;

  const [name, setName] = useState(() => (asCopy ? `${source?.name} (copy)` : source?.name ?? ''));
  const [instructions, setInstructions] = useState(source?.instructions ?? '');
  // The unit the weight boxes are typed in: the client's for a client's
  // workout, the coach's own for a library one. Read once, so the boxes and
  // the save always agree (kilograms are what is saved either way).
  const shownUnit = useWeightUnit();
  const [unit] = useState<WeightUnit>(shownUnit);
  const [blocks, setBlocks] = useState<BlockDraft[]>(() => {
    const sections = sectionsOf(source?.blocks ?? []);
    return (source?.blocks ?? []).map((b) => toDraft(b, unit, sections.get(b.key) ?? null));
  });
  // The sections this workout has, with or without exercises in them yet: a
  // new workout starts with all three, a saved one with the ones it uses
  const [openSections, setOpenSections] = useState<WorkoutSection[]>(() => {
    if (!source) return [...SECTIONS];
    const used = new Set(sectionsOf(source.blocks).values());
    return SECTIONS.filter((section) => used.has(section));
  });
  // A new program workout's id, picked once so a preview and its save agree
  const [draftId] = useState(() => (target.kind === 'client' ? target.workout?.id ?? newUuid() : ''));
  const [exercises, setExercises] = useState<Exercise[] | null>(givenExercises ?? null);
  // The exercise list is open to add to a section, or outside them ('none'); null when shut
  const [pickFor, setPickFor] = useState<WorkoutSection | 'none' | null>(null);
  const pickerOpen = pickFor !== null;
  const [creating, setCreating] = useState<{ name: string; section: WorkoutSection | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'archive' | 'discard' | 'remove' | null>(null);
  const [confirmSave, setConfirmSave] = useState<{ draft: WorkoutDraft; sentence: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  // Making a superset: the exercises ticked so far (null when not picking)
  const [picking, setPicking] = useState<string[] | null>(null);

  useEffect(() => {
    if (givenExercises) setExercises(givenExercises);
  }, [givenExercises]);

  // The library is fetched when it's first needed: to pick an exercise, or to show one's usual How to do it
  const howToOpen = blocks.some((b) => b.howToOpen);
  useEffect(() => {
    if (exercises || (!pickerOpen && !howToOpen)) return;
    db.training
      .listExercises()
      .then(setExercises)
      .catch((err) => {
        toast.error(trainingErrorMessage(err, "Couldn't load the exercise library."));
        setPickFor(null);
        setBlocks((prev) => prev.map((b) => (b.howToOpen ? { ...b, howToOpen: false } : b)));
      });
  }, [pickerOpen, howToOpen, exercises]);
  const usualHowTo = useMemo(() => (exercises ? new Map(exercises.map((e) => [e.id, howToFields(e.instructions)])) : null), [exercises]);

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    setError(null);
  };

  const updateBlock = (index: number, patch: Partial<BlockDraft>) => {
    const apply = () => setBlocks((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)));
    // Opening or hiding How to do it is only looking: it isn't a change to save
    if (Object.keys(patch).every((key) => key === 'howToOpen')) apply();
    else edit(apply);
  };

  // One step up or down: among its section's exercises, or (outside the sections) past a whole section
  const moveBlock = (key: string, by: -1 | 1) => edit(() => setBlocks((prev) => moveLine(prev, key, by)));

  // To another section, or out of them (null). A superset moves whole.
  const changeSection = (key: string, section: WorkoutSection | null) => {
    const keys = places.get(key)?.keys ?? [key];
    edit(() => setBlocks((prev) => moveToSection(prev, keys, section)));
    if (section) setOpenSections((prev) => (prev.includes(section) ? prev : [...prev, section]));
  };

  // The section goes; its exercises stay in the workout, outside the sections
  const removeSection = (section: WorkoutSection) => {
    const inIt = blocks.filter((b) => b.section === section).length;
    if (inIt > 0) edit(() => setBlocks((prev) => prev.map((b) => (b.section === section ? { ...b, section: null } : b))));
    setOpenSections((prev) => prev.filter((s) => s !== section));
    if (inIt > 0) toast.info(`${SECTION_NAME[section]} removed. Its ${plural(inIt, 'exercise')} ${inIt === 1 ? 'is' : 'are'} still in the workout, outside the sections.`);
  };

  // New exercises join the end of their section, or the end of the workout
  const addBlocks = (added: BlockDraft[], section: WorkoutSection | null) =>
    edit(() =>
      setBlocks((prev) => {
        const at = section ? sectionInsertIndex(prev, section) ?? prev.length : prev.length;
        const fit = added.slice(0, Math.max(0, LIMITS.blocksMax - prev.length));
        return [...prev.slice(0, at), ...fit, ...prev.slice(at)];
      })
    );

  const removeBlock = (index: number) => edit(() => setBlocks((prev) => prev.filter((_, i) => i !== index)));

  const places = supersetPlaces(blocks);

  // The ticked exercises become one superset, next to each other where the first one was
  const makeSuperset = () => {
    if (!picking || picking.length < 2) return;
    const keys = new Set(picking);
    const id = newBlockKey();
    edit(() =>
      setBlocks((prev) => {
        const first = prev.findIndex((b) => keys.has(b.key));
        const before = prev.slice(0, first);
        const group = prev.filter((b) => keys.has(b.key)).map((b) => ({ ...b, superset: id, section: prev[first].section }));
        const after = prev.slice(first).filter((b) => !keys.has(b.key));
        return [...before, ...group, ...after];
      })
    );
    setPicking(null);
  };

  const ungroup = (keys: string[]) =>
    edit(() => setBlocks((prev) => prev.map((b) => (keys.includes(b.key) ? { ...b, superset: null } : b))));

  const collect = (): Parsed<Collected> => {
    const parsed: WorkoutBlock[] = [];
    for (const draft of blocks) {
      const result = toBlock(draft, usualHowTo?.get(draft.exercise_id), unit);
      if (!result.ok) return result;
      parsed.push(result.value);
    }
    const cleanName = name.trim().replace(/\s+/g, ' ');
    const problem = workoutProblem(cleanName, parsed) ?? (takenNames ? nameTakenProblem('workout', cleanName, takenNames) : null);
    if (problem) return { ok: false, error: problem };
    if (instructions.length > LIMITS.instructionsMax) return { ok: false, error: 'Instructions can be up to 2,000 characters.' };
    return { ok: true, value: { name: cleanName, instructions: instructions.trim() || null, blocks: tidySupersets(parsed) } };
  };

  const save = async () => {
    const result = collect();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (target.kind === 'session') return saveSession(result.value);
    if (target.kind === 'client') {
      const draft: WorkoutDraft = { id: draftId, ...result.value, source_workout_id: target.workout?.source_workout_id ?? null };
      if (!target.preview) return commitClient(draft);
      setBusy(true);
      try {
        const sentence = await target.preview(draft);
        setBusy(false);
        if (sentence) setConfirmSave({ draft, sentence });
        else commitClient(draft);
      } catch (err) {
        setError(trainingErrorMessage(err, "Couldn't check what this changes. Try again."));
        setBusy(false);
      }
      return;
    }
    setBusy(true);
    try {
      const saved =
        target.workout && !asCopy
          ? await db.training.updateWorkout(target.workout.id, result.value)
          : await db.training.createWorkout(result.value);
      toast.success(target.workout && !asCopy ? 'Workout saved' : `${saved.name} added to the library`);
      onSaved(saved);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save the workout. Try again."));
      setBusy(false);
    }
  };

  const commitClient = async (draft: WorkoutDraft) => {
    if (target.kind !== 'client') return;
    setConfirmSave(null);
    setBusy(true);
    try {
      await target.commit(draft);
      onSaved(null);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save the workout. Try again."));
      setBusy(false);
    }
  };

  const saveSession = async (value: Collected) => {
    if (target.kind !== 'session') return;
    setBusy(true);
    try {
      await db.training.updateSession(target.session.id, value, 'one', today);
      toast.success(`${value.name} on ${dayShort(target.session.session_date)} updated`);
      onSaved(null);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save the change. Try again."));
      setBusy(false);
    }
  };

  const archive = async () => {
    if (target.kind !== 'template' || !target.workout) return;
    setConfirm(null);
    setBusy(true);
    try {
      await db.training.archiveWorkout(target.workout.id);
      toast.success(`${target.workout.name} retired`);
      onArchived?.(target.workout.id);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't retire it. Try again."));
      setBusy(false);
    }
  };

  const close = () => (dirty && !busy ? setConfirm('discard') : !busy && onClose());

  const title =
    target.kind === 'session'
      ? `Edit ${target.session.name}`
      : target.kind === 'client'
        ? target.workout
          ? `Edit ${target.workout.name}`
          : 'New workout'
        : target.workout
          ? asCopy
            ? 'Copy workout'
            : 'Edit workout'
          : 'New workout';
  const subtitle =
    target.kind === 'session'
      ? `${target.clientName}'s workout on ${dayShort(target.session.session_date)}. Only this day changes.`
      : target.kind === 'client'
        ? target.context ?? `${target.clientName}'s own copy. Your library stays as it is.`
        : asCopy
          ? 'Made by another coach. Saving makes your own copy.'
          : target.workout
            ? 'In your library. Programs already given to clients keep their own copy.'
            : 'For your library';
  const saveLabel = asCopy
    ? 'Save as my copy'
    : target.kind === 'session'
      ? 'Save this day'
      : target.kind === 'client'
        ? target.saveLabel
        : target.workout
          ? 'Save workout'
          : 'Add to library';

  // A walk is one tick, whatever its hidden set boxes hold
  const setCount = blocks.reduce((sum, b) => sum + (isTextOnly(b) ? 1 : b.vary ? b.sets.length : parseWhole(b.count) ?? 0), 0);
  const clientName = target.kind === 'template' ? null : target.clientName;
  // The cards: each section (even an empty one), and the lines outside them
  const groups = builderGroups(blocks, openSections);
  const indexByKey = new Map(blocks.map((b, i) => [b.key, i]));
  const missingSections = SECTIONS.filter((section) => !groups.some((g) => g.section === section));
  const full = blocks.length >= LIMITS.blocksMax;
  const addLabel = full
    ? `A workout holds up to ${LIMITS.blocksMax} exercises`
    : groups.some((g) => g.section)
      ? 'Add exercise outside the sections'
      : 'Add exercise';

  return (
    <Portal>
      <div className="fixed inset-0 z-[65] bg-paper flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label={title}>
        <BuilderHeader
          title={title}
          subtitle={subtitle}
          onBack={close}
          backDisabled={busy}
          action={
            <PillButton onPress={save} disabled={busy || (!canEdit && !asCopy)}>
              {busy ? 'Saving…' : saveLabel}
            </PillButton>
          }
        />

        <div className="flex-1 overflow-y-auto">
          <div className="max-w-[760px] mx-auto px-4 md:px-6 py-5 space-y-3.5 pb-16">
            {error && (
              <div className="rounded-[12px] border border-danger/25 bg-paper-raised px-4 py-3 text-[13px] text-danger animate-fade-in" role="alert">
                {error}
              </div>
            )}

            <Card className="p-5 space-y-4">
              <div>
                <FieldLabel htmlFor="workout-name">Workout name</FieldLabel>
                <TextBox
                  id="workout-name"
                  value={name}
                  onChange={(e) => edit(() => setName(e.target.value))}
                  maxLength={120}
                  placeholder="e.g. Upper A"
                  autoFocus={!source}
                  className="w-full !h-[42px] md:!text-[15px]"
                />
              </div>
              <TextArea
                id="workout-instructions"
                label="Instructions (optional)"
                value={instructions}
                onChange={(v) => edit(() => setInstructions(v))}
                max={LIMITS.instructionsMax}
                rows={2}
                placeholder="Shown before the workout starts, e.g. Warm up 5 minutes on the bike first."
              />
            </Card>

            <div className="flex items-baseline justify-between gap-3 px-1 pt-2">
              <h2 className="text-[13px] font-semibold text-ink">{picking ? 'Tick the exercises for the superset' : 'Exercises'}</h2>
              {picking ? (
                <span className="flex items-center gap-5 -my-2">
                  <QuietButton onPress={() => setPicking(null)}>Cancel</QuietButton>
                  <button
                    type="button"
                    onClick={makeSuperset}
                    disabled={picking.length < 2}
                    className="min-h-[36px] text-[13px] font-medium text-ink hover:text-ink-soft disabled:text-ink-faint disabled:cursor-not-allowed transition-colors duration-150"
                  >
                    Make superset
                  </button>
                </span>
              ) : (
                blocks.length > 0 && (
                  <span className="flex items-center gap-5 -my-2">
                    <span className="text-xs text-ink-muted tabular-nums">
                      {plural(blocks.length, 'exercise')} · {plural(setCount, 'set')}
                    </span>
                    {blocks.length > 1 && <QuietButton onPress={() => setPicking([])}>Superset</QuietButton>}
                  </span>
                )
              )}
            </div>

            {groups.map((group, groupIndex) => (
              <Card key={group.section ?? `outside-${group.keys[0]}`}>
                {group.section && (
                  <div className="flex items-center justify-between gap-3 pl-5 pr-2 pt-2 pb-1">
                    <div className="min-w-0 flex items-baseline gap-2.5 flex-wrap">
                      <h3 className="text-[13px] font-semibold text-ink">{SECTION_NAME[group.section]}</h3>
                      <span className="text-xs text-ink-muted tabular-nums">rest {sectionRestText(group.section)} after every set</span>
                    </div>
                    <OverflowMenu
                      items={[{ label: 'Remove section', onPress: () => removeSection(group.section as WorkoutSection) }]}
                      accessibilityLabel={`More for ${SECTION_NAME[group.section]}`}
                      disabled={busy || picking !== null}
                    />
                  </div>
                )}
                {group.keys.length === 0 ? (
                  <p className="px-5 pb-3 text-xs text-ink-muted">Nothing in {group.section ? SECTION_NAME[group.section] : 'here'} yet</p>
                ) : (
                  <div className={`divide-y divide-line-divider ${group.section ? 'border-t border-line-divider' : ''}`}>
                    {group.keys.map((key) => {
                      const index = indexByKey.get(key) ?? -1;
                      const block = blocks[index];
                      if (!block) return null;
                      return (
                        <BlockEditor
                          key={block.key}
                          block={block}
                          index={index}
                          canUp={canMoveLine(blocks, block.key, -1)}
                          canDown={canMoveLine(blocks, block.key, 1)}
                          clientName={clientName}
                          place={places.get(block.key)}
                          usual={usualHowTo ? usualHowTo.get(block.exercise_id) ?? NO_HOW_TO : null}
                          picking={picking ? picking.includes(block.key) : null}
                          onPick={() => setPicking((prev) => (prev ? (prev.includes(block.key) ? prev.filter((k) => k !== block.key) : [...prev, block.key]) : prev))}
                          onUngroup={() => ungroup(places.get(block.key)?.keys ?? [])}
                          onChange={(patch) => updateBlock(index, patch)}
                          onMove={(by) => moveBlock(block.key, by)}
                          onSection={(section) => changeSection(block.key, section)}
                          onRemove={() => removeBlock(index)}
                          unit={unit}
                        />
                      );
                    })}
                  </div>
                )}
                {group.section ? (
                  <AddRow
                    label={`Add to ${SECTION_NAME[group.section]}`}
                    disabled={full || busy || picking !== null}
                    onPress={() => setPickFor(group.section as WorkoutSection)}
                  />
                ) : (
                  // The last card, when its lines are outside the sections, ends with the plain Add row
                  groupIndex === groups.length - 1 && <AddRow label={addLabel} disabled={full || busy || picking !== null} onPress={() => setPickFor('none')} />
                )}
              </Card>
            ))}

            {(groups.length === 0 || groups[groups.length - 1].section) && (
              <Card>
                {groups.length === 0 && (
                  <div className="px-5 pt-4 pb-4">
                    <p className="text-sm font-medium text-ink">No exercises yet</p>
                    <p className="text-xs text-ink-muted mt-0.5">Add them from the library. Each gets its own sets, reps, kg and tempo.</p>
                  </div>
                )}
                <AddRow alone={groups.length > 0} label={addLabel} disabled={full || busy || picking !== null} onPress={() => setPickFor('none')} />
              </Card>
            )}

            {missingSections.length > 0 && picking === null && (
              <div className="px-1 -mt-1.5">
                <QuietButton onPress={() => setOpenSections((prev) => SECTIONS.filter((section) => prev.includes(section) || missingSections.includes(section)))}>
                  {missingSections.length === 1 ? `Add ${SECTION_NAME[missingSections[0]]} section` : 'Add sections'}
                </QuietButton>
              </div>
            )}

            {target.kind === 'template' && target.workout && target.canEdit && onArchived && (
              <button type="button" onClick={() => setConfirm('archive')} disabled={busy} className="min-h-[44px] text-[13px] font-medium text-danger hover:opacity-80">
                Retire this workout
              </button>
            )}
            {target.kind === 'client' && target.onRemove && (
              <button type="button" onClick={() => setConfirm('remove')} disabled={busy} className="min-h-[44px] text-[13px] font-medium text-danger hover:opacity-80">
                Remove from this program
              </button>
            )}
          </div>
        </div>

        <ExercisePickerSheet
          open={pickerOpen}
          exercises={exercises}
          onClose={() => setPickFor(null)}
          onPick={(picked) => {
            const section = pickFor && pickFor !== 'none' ? pickFor : null;
            setPickFor(null);
            const room = LIMITS.blocksMax - blocks.length;
            if (picked.length > room) {
              toast.info(
                room > 0
                  ? `A workout holds up to ${LIMITS.blocksMax} exercises, so only the first ${plural(room, 'exercise')} went in.`
                  : `A workout holds up to ${LIMITS.blocksMax} exercises. Remove one to add another.`
              );
            }
            if (room > 0) addBlocks(picked.map((exercise) => fromExercise(exercise, section)), section);
          }}
          onCreate={(typed) => {
            setCreating({ name: typed, section: pickFor && pickFor !== 'none' ? pickFor : null });
            setPickFor(null);
          }}
        />

        <ExerciseFormSheet
          open={creating !== null}
          exercise={null}
          initialName={creating?.name ?? ''}
          canEdit
          onClose={() => setCreating(null)}
          onSaved={(created) => {
            const section = creating?.section ?? null;
            setCreating(null);
            setExercises((prev) => (prev ? [...prev, created].sort((a, b) => a.name.localeCompare(b.name)) : prev));
            onExerciseCreated?.(created);
            if (blocks.length < LIMITS.blocksMax) {
              addBlocks([fromExercise(created, section)], section);
              toast.success(`${created.name} added to the library`);
            } else {
              toast.info(`${created.name} is in the library. This workout already has ${LIMITS.blocksMax} exercises, so remove one to add it.`);
            }
          }}
        />

        <ConfirmDialog
          open={!!confirmSave}
          title={target.kind === 'client' ? `Save changes to ${target.clientName}'s program?` : 'Save changes?'}
          message={confirmSave?.sentence}
          confirmLabel="Save"
          cancelLabel="Keep editing"
          onConfirm={() => confirmSave && commitClient(confirmSave.draft)}
          onCancel={() => setConfirmSave(null)}
        />
        <ConfirmDialog
          open={confirm === 'archive'}
          title={`Retire ${source?.name ?? 'this workout'}?`}
          message="It leaves the library and the pickers. Programs that use it need a different workout before they can be assigned again. Clients already on it keep their copy."
          confirmLabel="Retire"
          destructive
          onConfirm={archive}
          onCancel={() => setConfirm(null)}
        />
        <ConfirmDialog
          open={confirm === 'remove'}
          title={`Remove ${source?.name ?? 'this workout'}?`}
          message="It leaves this program when you save the program. Days it's already on stay as they are."
          confirmLabel="Remove"
          destructive
          onConfirm={() => {
            setConfirm(null);
            if (target.kind === 'client') target.onRemove?.();
          }}
          onCancel={() => setConfirm(null)}
        />
        <ConfirmDialog
          open={confirm === 'discard'}
          title="Leave without saving?"
          message="Your changes to this workout will be lost."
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
// ONE EXERCISE
// ============================================

interface BlockEditorProps {
  block: BlockDraft;
  index: number;
  /** Whether it can move one step up, and down */
  canUp: boolean;
  canDown: boolean;
  clientName: string | null;
  /** Its superset, when it's in one */
  place?: SupersetPlace;
  /** The exercise's usual How to do it from the library; null while it loads */
  usual: Record<HowToPart, string> | null;
  /** While a superset is being made: whether this one is ticked (null otherwise) */
  picking: boolean | null;
  onPick: () => void;
  onUngroup: () => void;
  onChange: (patch: Partial<BlockDraft>) => void;
  onMove: (by: -1 | 1) => void;
  /** To another section, or out of them (null); a superset moves whole */
  onSection: (section: WorkoutSection | null) => void;
  onRemove: () => void;
  /** The unit the weight boxes are typed in */
  unit: WeightUnit;
}

/** The ink bar down the left of a superset's exercises */
const SupersetBar = () => <span aria-hidden className="bg-ink" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 }} />;

function BlockEditor({ block, index, canUp, canDown, clientName, place, usual, picking, onPick, onUngroup, onChange, onMove, onSection, onRemove, unit }: BlockEditorProps) {
  const preview = toBlock(block, undefined, unit);
  // What the client reads when the coach changes nothing: tempo boxes on this line come before the exercise's usual tempo
  const base = usual && { ...usual, tempo: preview.ok && preview.value.tempo ? tempoSentence(preview.value.tempo) : usual.tempo };
  const ownParts = (Object.keys(block.howTo) as HowToPart[]).filter((part) => (block.howTo[part] ?? '').trim().length > 0);
  // Typed back to exactly the usual words: the line follows the exercise again
  const setHowTo = (part: HowToPart, text: string) => onChange({ howTo: { ...block.howTo, [part]: base && text === base[part] ? null : text } });
  const setsFromCount = () => {
    const n = Math.min(LIMITS.setsMax, Math.max(1, parseWhole(block.count) ?? 3));
    return Array.from({ length: n }, () => ({ ...block.uniform }));
  };

  // A superset stays together, so the menu says the whole superset moves
  const what = place ? 'superset ' : '';
  const menu = [
    ...(canUp ? [{ label: 'Move up', onPress: () => onMove(-1) }] : []),
    ...(canDown ? [{ label: 'Move down', onPress: () => onMove(1) }] : []),
    ...SECTIONS.filter((section) => section !== block.section).map((section) => ({
      label: `Move ${what}to ${SECTION_NAME[section]}`,
      onPress: () => onSection(section),
    })),
    ...(block.section ? [{ label: `Take ${what}out of ${SECTION_NAME[block.section]}`, onPress: () => onSection(null) }] : []),
    { label: 'Remove', onPress: onRemove, destructive: true },
  ];
  // A line in a section rests for the section's time, which its card says
  const ownRest = block.section === null;

  const drops = preview.ok ? dropSetNumbers(preview.value) : [];
  const textOnly = isTextOnly(block);
  const summary = !preview.ok
    ? ''
    : textOnly
      ? blockSummary(preview.value, unit)
      : `${blockSummary(preview.value, unit)}${drops.length ? ` · drop set on ${dropSetWhere(drops, preview.value.sets.length)}` : ''}${
          ownRest && preview.value.rest_seconds ? ` · rest ${restText(preview.value.rest_seconds)}` : ''
        }`;
  const setCount = block.vary ? block.sets.length : Math.min(LIMITS.setsMax, Math.max(1, parseWhole(block.count) ?? 3));
  // A drop set on a set that is no longer there doesn't count
  const dropOn = block.kind === 'weight_reps' && block.dropSets.some((n) => n <= setCount);

  // How to do it, as the client reads it: the same boxes for every kind of line
  const howToBoxes = (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs text-ink-muted">How to do it, as {clientName ?? 'the client'} reads it. A change here is for this workout only.</span>
        <button type="button" onClick={() => onChange({ howToOpen: false })} className="min-h-[36px] px-1 text-xs text-ink-muted hover:text-ink shrink-0">
          Hide
        </button>
      </div>
      {base ? (
        <>
          <TextArea
            id={`how-technique-${block.key}`}
            label="Technique"
            value={block.howTo.technique ?? base.technique}
            onChange={(v) => setHowTo('technique', v)}
            max={HOW_TO_MAX.technique}
            rows={3}
          />
          <TextArea
            id={`how-tempo-${block.key}`}
            label="Tempo"
            value={block.howTo.tempo ?? base.tempo}
            onChange={(v) => setHowTo('tempo', v)}
            max={HOW_TO_MAX.tempo}
            rows={1}
          />
          <TextArea
            id={`how-attention-${block.key}`}
            label="Attention"
            value={block.howTo.attention ?? base.attention}
            onChange={(v) => setHowTo('attention', v)}
            max={HOW_TO_MAX.attention}
            rows={3}
          />
          {ownParts.length > 0 && <QuietButton onPress={() => onChange({ howTo: USUAL_HOW_TO })}>Use the usual text</QuietButton>}
        </>
      ) : (
        <p className="text-xs text-ink-muted">Loading…</p>
      )}
    </div>
  );

  // Making a superset: every exercise is one row to tick
  if (picking !== null) {
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={picking}
        onClick={onPick}
        className="relative w-full flex items-center gap-3 px-5 py-3 text-left hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150"
      >
        {place && <SupersetBar />}
        <TickBox on={picking} size={18} />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium text-ink break-words">{block.name}</span>
          <span className="block text-xs text-ink-muted mt-px tabular-nums">{[summary, place ? 'in a superset' : ''].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
    );
  }

  return (
    <div className="relative px-5 py-4 animate-entry-in">
      {place && <SupersetBar />}
      {place?.position === 0 && (
        <div className="flex items-center justify-between -mt-2 mb-1">
          <span className="text-xs font-medium text-ink-soft">Superset of {place.keys.length}</span>
          <QuietButton onPress={onUngroup}>Ungroup</QuietButton>
        </div>
      )}
      <div className="flex items-start gap-3">
        <span className="w-5 shrink-0 pt-px text-[13px] text-ink-muted tabular-nums">{index + 1}</span>
        <div className="min-w-0 flex-1">
          <div className="text-[15px] font-medium text-ink break-words">{block.name}</div>
          {/* A walk's words are in its box below, so they are not repeated here */}
          {textOnly && preview.ok ? (
            block.byClient && clientName ? <div className="text-xs text-ink-muted mt-px">Added by {clientName}</div> : null
          ) : (
            <div className="text-xs text-ink-muted mt-px tabular-nums">
              {preview.ok ? (
                summary
              ) : (
                <span className="text-danger">{preview.error.replace(`${block.name}: `, '').replace(`${block.name}, `, '')}</span>
              )}
              {block.byClient && clientName ? ` · added by ${clientName}` : ''}
            </div>
          )}
        </div>
        <OverflowMenu items={menu} accessibilityLabel={`More for ${block.name}`} className="-mr-3 -mt-2.5" />
      </div>

      {textOnly ? (
        <div className="mt-3 pl-8 space-y-3">
          <TextBox
            value={block.text}
            onChange={(e) => onChange({ text: e.target.value })}
            maxLength={LIMITS.lineTextMax}
            placeholder="e.g. 20 min at 15 incline, 3 kmph"
            aria-label={`What to do for ${block.name}`}
            className="w-full !h-[42px] md:!text-[15px]"
          />
          {block.howToOpen && howToBoxes}
          {!block.howToOpen && (
            <div className="flex flex-wrap gap-x-5">
              <QuietButton onPress={() => onChange({ howToOpen: true })}>{ownParts.length > 0 ? 'How to do it (changed)' : 'How to do it'}</QuietButton>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 pl-8 space-y-3">
          {block.vary ? (
            <div className="space-y-2">
              {block.sets.map((set, i) => (
                <div key={i} className="flex items-center gap-2 flex-wrap">
                  <span className="w-11 text-xs text-ink-muted">Set {i + 1}</span>
                  <TargetBoxes kind={block.kind} unit={unit} value={set} onChange={(patch) => onChange({ sets: block.sets.map((s, j) => (j === i ? { ...s, ...patch } : s)) })} />
                  {block.sets.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          sets: block.sets.filter((_, j) => j !== i),
                          // The drop sets after it move up one
                          dropSets: block.dropSets.filter((n) => n !== i + 1).map((n) => (n > i + 1 ? n - 1 : n)),
                        })
                      }
                      aria-label={`Remove set ${i + 1}`}
                      className="w-8 h-8 flex items-center justify-center rounded-full text-ink-muted hover:text-ink hover:bg-paper-inset transition-colors duration-150"
                    >
                      <CloseIcon />
                    </button>
                  )}
                </div>
              ))}
              {block.sets.length < LIMITS.setsMax && (
                <QuietButton onPress={() => onChange({ sets: [...block.sets, { ...(block.sets[block.sets.length - 1] ?? block.uniform) }] })}>
                  Add a set
                </QuietButton>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <NumBox value={block.count} onChange={(v) => onChange({ count: v })} aria-label="Number of sets" width="w-12" />
              <span className="text-xs text-ink-muted">sets ×</span>
              <TargetBoxes kind={block.kind} unit={unit} value={block.uniform} onChange={(patch) => onChange({ uniform: { ...block.uniform, ...patch } })} />
            </div>
          )}

          {block.tempo && (
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="w-11 text-xs text-ink-muted">Tempo</span>
                {(
                  [
                    ['up', 'Up'],
                    ['top', 'Top'],
                    ['down', 'Down'],
                    ['bottom', 'Bottom'],
                  ] as const
                ).map(([part, label]) => (
                  <NumBox
                    key={part}
                    value={block.tempo![part]}
                    onChange={(v) => onChange({ tempo: { ...block.tempo!, [part]: v } })}
                    width="w-11"
                    inputMode={part === 'up' ? 'text' : 'numeric'}
                    placeholder={label}
                    aria-label={`Tempo ${label}, seconds`}
                    title={label}
                  />
                ))}
                <button type="button" onClick={() => onChange({ tempo: null })} className="min-h-[36px] px-1 text-xs text-ink-muted hover:text-ink">
                  Remove
                </button>
              </div>
              <p className="mt-1 pl-[52px] text-xs text-ink-muted">
                {preview.ok && preview.value.tempo ? tempoWords(preview.value.tempo) : 'Up, top, down, bottom: whole seconds from 0 to 20. X in Up means explosive.'}
              </p>
            </div>
          )}

          {block.howToOpen && howToBoxes}

          {ownRest && block.rest != null && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="w-11 text-xs text-ink-muted">Rest</span>
              <NumBox value={block.rest} onChange={(v) => onChange({ rest: v })} width="w-16" placeholder="sec" aria-label="Rest after each set, seconds" />
              <span className="text-xs text-ink-muted">seconds</span>
              <button type="button" onClick={() => onChange({ rest: null })} className="min-h-[36px] px-1 text-xs text-ink-muted hover:text-ink">
                Remove
              </button>
            </div>
          )}

          {dropOn && (
            <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Drop set on">
              <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                <DropDot />
                Drop set on set
              </span>
              {Array.from({ length: setCount }, (_, i) => {
                const n = i + 1;
                const on = block.dropSets.includes(n);
                return (
                  <button
                    key={n}
                    type="button"
                    aria-pressed={on}
                    aria-label={`Set ${n}`}
                    onClick={() => onChange({ dropSets: on ? block.dropSets.filter((x) => x !== n) : [...block.dropSets, n].sort((a, b) => a - b) })}
                    className={`h-8 min-w-[32px] px-2 rounded-full border text-[13px] tabular-nums transition-colors duration-150 ${
                      on ? 'font-medium' : 'border-line text-ink-muted hover:text-ink hover:border-line-strong'
                    }`}
                    style={on ? { borderColor: tokens.colors.alert.DEFAULT, background: tokens.colors.alert.soft, color: tokens.colors.adherence.alert.text } : undefined}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap gap-x-5">
            <QuietButton
              onPress={() =>
                block.vary
                  ? onChange({ vary: false, count: String(block.sets.length), uniform: { ...(block.sets[0] ?? block.uniform) } })
                  : onChange({ vary: true, sets: setsFromCount() })
              }
            >
              {block.vary ? 'Same for every set' : 'Vary by set'}
            </QuietButton>
            {!block.tempo && <QuietButton onPress={() => onChange({ tempo: { up: '1', top: '0', down: '3', bottom: '0' } })}>Add tempo</QuietButton>}
            {ownRest && block.rest == null && <QuietButton onPress={() => onChange({ rest: '60' })}>Add rest</QuietButton>}
            {!block.howToOpen && (
              <QuietButton onPress={() => onChange({ howToOpen: true })}>{ownParts.length > 0 ? 'How to do it (changed)' : 'How to do it'}</QuietButton>
            )}
            {block.kind === 'weight_reps' && (
              <QuietButton onPress={() => onChange({ dropSets: dropOn ? [] : [setCount] })}>{dropOn ? 'Remove drop set' : 'Drop set'}</QuietButton>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function TargetBoxes({
  kind,
  unit,
  value,
  onChange,
}: {
  kind: ExerciseKind;
  unit: WeightUnit;
  value: SetDraft;
  onChange: (patch: Partial<SetDraft>) => void;
}) {
  if (kind === 'time') {
    return (
      <span className="flex items-center gap-1.5">
        <NumBox value={value.seconds} onChange={(v) => onChange({ seconds: v })} placeholder="sec" aria-label="Seconds" width="w-16" />
        <span className="text-xs text-ink-muted">seconds</span>
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 flex-wrap">
      <NumBox value={value.repsMin} onChange={(v) => onChange({ repsMin: v })} placeholder="reps" aria-label="Reps (or the low end of a range)" width="w-14" />
      <span className="text-xs text-ink-muted">to</span>
      <NumBox value={value.repsMax} onChange={(v) => onChange({ repsMax: v })} placeholder="max" aria-label="Top of the rep range (optional)" width="w-14" />
      <span className="text-xs text-ink-muted">reps</span>
      {kind === 'weight_reps' && (
        <>
          <span className="text-xs text-ink-muted">@</span>
          <NumBox value={value.kg} onChange={(v) => onChange({ kg: v })} placeholder={unit} aria-label={`Weight in ${unit} (optional)`} width="w-16" decimal />
          <span className="text-xs text-ink-muted">{unit}</span>
        </>
      )}
    </span>
  );
}

/** The orange dot that marks a drop set */
const DropDot = () => (
  <span aria-hidden className="inline-block rounded-full shrink-0" style={{ width: 7, height: 7, background: tokens.colors.alert.DEFAULT }} />
);

/** The full-width "Add ..." row at the foot of a card, or (alone) a card of its own */
function AddRow({ label, disabled, onPress, alone = false }: { label: string; disabled: boolean; onPress: () => void; alone?: boolean }) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className={`w-full min-h-[48px] px-5 flex items-center gap-2 text-sm font-medium text-ink hover:bg-paper-inset/60 transition-colors duration-150 disabled:text-ink-faint disabled:cursor-not-allowed ${
        alone ? 'rounded-card' : 'rounded-b-card border-t border-line-divider'
      }`}
    >
      <PlusIcon />
      {label}
    </button>
  );
}

function QuietButton({ children, onPress }: { children: React.ReactNode; onPress: () => void }) {
  return (
    <button type="button" onClick={onPress} className="min-h-[36px] text-[13px] font-medium text-ink-soft hover:text-ink transition-colors duration-150">
      {children}
    </button>
  );
}

/** For lists: "6 exercises · 18 sets" */
export const workoutLine = (blocks: WorkoutBlock[]) => `${plural(blocks.length, 'exercise')} · ${plural(totalSets(blocks), 'set')}`;
