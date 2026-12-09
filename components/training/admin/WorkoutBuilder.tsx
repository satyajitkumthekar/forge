/**
 * WorkoutBuilder - build a library workout, or change one client's planned
 * workout. Name, instructions shown before starting, then exercises: each
 * with its sets ("3 sets × 8-12 reps @ 60 kg", or one line per set for a
 * pyramid), an optional tempo (up, pause at the top, down, pause at the
 * bottom) and a note. Same full-screen feel as the meal builder.
 *
 * Saving a client's workout asks: just this one, or every upcoming copy of
 * it in their program. Clients keep their own copies, so editing a library
 * workout never changes a program someone is already on.
 */

import React, { useEffect, useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import Input from '@/components/ui/Input';
import Sheet from '@/components/training/Sheet';
import ExercisePickerSheet from '@/components/training/admin/ExercisePickerSheet';
import ExerciseFormSheet from '@/components/training/admin/ExerciseFormSheet';
import { NumBox, SectionLabel, TextArea } from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import type { Exercise, ExerciseKind, SetTarget, TrainingSession, Workout, WorkoutBlock } from '@/types/training';
import Portal from '../Portal';
import {
  allSetsSame,
  blockSummary,
  dayShort,
  formatKg,
  LIMITS,
  newBlockKey,
  parseDecimal,
  parseWhole,
  plural,
  tempoWords,
  totalSets,
  trainingErrorMessage,
  workoutProblem,
} from '@/utils/training';

export type BuilderTarget =
  | { kind: 'template'; workout: Workout | null; canEdit: boolean }
  | { kind: 'session'; session: TrainingSession; clientName: string };

interface WorkoutBuilderProps {
  target: BuilderTarget;
  exercises?: Exercise[] | null;
  today: string;
  onClose: () => void;
  /** The saved library workout, or null after changing a client's workout */
  onSaved: (saved: Workout | null) => void;
  onArchived?: (id: string) => void;
  onExerciseCreated?: (exercise: Exercise) => void;
}

// ============================================
// DRAFTS: what the boxes hold while editing
// ============================================

interface SetDraft {
  repsMin: string;
  repsMax: string;
  kg: string;
  seconds: string;
}

interface TempoDraft {
  up: string;
  top: string;
  down: string;
  bottom: string;
}

interface BlockDraft {
  key: string;
  exercise_id: string;
  name: string;
  kind: ExerciseKind;
  notes: string;
  notesOpen: boolean;
  tempo: TempoDraft | null;
  vary: boolean;
  count: string;
  uniform: SetDraft;
  sets: SetDraft[];
}

const toSetDraft = (t: SetTarget | undefined): SetDraft => ({
  repsMin: t?.reps_min != null ? String(t.reps_min) : '',
  repsMax: t?.reps_max != null && t.reps_max !== t.reps_min ? String(t.reps_max) : '',
  kg: t?.weight_kg != null ? formatKg(Number(t.weight_kg)) : '',
  seconds: t?.seconds != null ? String(t.seconds) : '',
});

const toDraft = (b: WorkoutBlock): BlockDraft => ({
  key: b.key,
  exercise_id: b.exercise_id,
  name: b.name,
  kind: b.kind,
  notes: b.notes ?? '',
  notesOpen: !!b.notes,
  tempo: b.tempo ? { up: String(b.tempo.up), top: String(b.tempo.top), down: String(b.tempo.down), bottom: String(b.tempo.bottom) } : null,
  vary: b.sets.length > 1 && !allSetsSame(b.sets),
  count: String(b.sets.length || 3),
  uniform: toSetDraft(b.sets[0]),
  sets: b.sets.map(toSetDraft),
});

const fromExercise = (e: Exercise): BlockDraft => ({
  key: newBlockKey(),
  exercise_id: e.id,
  name: e.name,
  kind: e.kind,
  notes: '',
  notesOpen: false,
  tempo: null,
  vary: false,
  count: '3',
  uniform: e.kind === 'time' ? { repsMin: '', repsMax: '', kg: '', seconds: '30' } : { repsMin: '8', repsMax: '12', kg: '', seconds: '' },
  sets: [],
});

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseSet(kind: ExerciseKind, d: SetDraft, label: string): Parsed<SetTarget> {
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
    kg = parseDecimal(d.kg);
    if (kg == null) return { ok: false, error: `${label}: weight should be a number, like 62.5.` };
    if (kg > LIMITS.weightMax) return { ok: false, error: `${label}: weight goes up to 1000 kg.` };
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

function toBlock(d: BlockDraft): Parsed<WorkoutBlock> {
  let sets: SetTarget[];
  if (d.vary) {
    if (d.sets.length < 1 || d.sets.length > LIMITS.setsMax) return { ok: false, error: `${d.name}: give it 1 to 20 sets.` };
    sets = [];
    for (let i = 0; i < d.sets.length; i++) {
      const parsed = parseSet(d.kind, d.sets[i], `${d.name}, set ${i + 1}`);
      if (!parsed.ok) return parsed;
      sets.push(parsed.value);
    }
  } else {
    const count = parseWhole(d.count);
    if (count == null || count < 1 || count > LIMITS.setsMax) return { ok: false, error: `${d.name}: give it 1 to 20 sets.` };
    const parsed = parseSet(d.kind, d.uniform, d.name);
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
  const notes = d.notes.trim();
  if (notes.length > LIMITS.notesMax) return { ok: false, error: `${d.name}: notes can be up to 500 characters.` };
  return {
    ok: true,
    value: { key: d.key, exercise_id: d.exercise_id, name: d.name, kind: d.kind, notes: notes || null, tempo, sets },
  };
}

// ============================================
// BUILDER
// ============================================

export default function WorkoutBuilder({ target, exercises: givenExercises, today, onClose, onSaved, onArchived, onExerciseCreated }: WorkoutBuilderProps) {
  const source = target.kind === 'template' ? target.workout : target.session;
  const canEdit = target.kind === 'session' || target.canEdit;
  const asCopy = target.kind === 'template' && !!target.workout && !target.canEdit;

  const [name, setName] = useState(() => (asCopy ? `${source?.name} (copy)` : source?.name ?? ''));
  const [instructions, setInstructions] = useState(source?.instructions ?? '');
  const [blocks, setBlocks] = useState<BlockDraft[]>(() => (source?.blocks ?? []).map(toDraft));
  const [exercises, setExercises] = useState<Exercise[] | null>(givenExercises ?? null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scopeFor, setScopeFor] = useState<{ name: string; instructions: string | null; blocks: WorkoutBlock[] } | null>(null);
  const [confirm, setConfirm] = useState<'archive' | 'discard' | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (givenExercises) setExercises(givenExercises);
  }, [givenExercises]);

  useEffect(() => {
    if (exercises || !pickerOpen) return;
    db.training
      .listExercises()
      .then(setExercises)
      .catch((err) => {
        toast.error(trainingErrorMessage(err, "Couldn't load the exercise library."));
        setPickerOpen(false);
      });
  }, [pickerOpen, exercises]);

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    setError(null);
  };

  const updateBlock = (index: number, patch: Partial<BlockDraft>) =>
    edit(() => setBlocks((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b))));

  const moveBlock = (index: number, by: number) =>
    edit(() =>
      setBlocks((prev) => {
        const next = [...prev];
        const [item] = next.splice(index, 1);
        next.splice(index + by, 0, item);
        return next;
      })
    );

  const removeBlock = (index: number) => edit(() => setBlocks((prev) => prev.filter((_, i) => i !== index)));

  const collect = (): Parsed<{ name: string; instructions: string | null; blocks: WorkoutBlock[] }> => {
    const parsed: WorkoutBlock[] = [];
    for (const draft of blocks) {
      const result = toBlock(draft);
      if (!result.ok) return result;
      parsed.push(result.value);
    }
    const cleanName = name.trim().replace(/\s+/g, ' ');
    const problem = workoutProblem(cleanName, parsed);
    if (problem) return { ok: false, error: problem };
    if (instructions.length > LIMITS.instructionsMax) return { ok: false, error: 'Instructions can be up to 2,000 characters.' };
    return { ok: true, value: { name: cleanName, instructions: instructions.trim() || null, blocks: parsed } };
  };

  const save = async () => {
    const result = collect();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (target.kind === 'session') {
      if (target.session.workout_id && target.session.client_program_id) setScopeFor(result.value);
      else saveSession(result.value, 'one');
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

  const saveSession = async (value: { name: string; instructions: string | null; blocks: WorkoutBlock[] }, scope: 'one' | 'upcoming') => {
    if (target.kind !== 'session') return;
    setScopeFor(null);
    setBusy(true);
    try {
      const changed = await db.training.updateSession(target.session.id, value, scope, today);
      toast.success(scope === 'one' ? 'Workout updated' : `Updated ${plural(changed, 'workout')}`);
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

  const close = () => (dirty ? setConfirm('discard') : onClose());

  const title =
    target.kind === 'session'
      ? `Edit ${target.session.name}`
      : target.workout
        ? asCopy
          ? 'Copy workout'
          : 'Edit workout'
        : 'New workout';
  const subtitle =
    target.kind === 'session'
      ? `${target.clientName} · ${dayShort(target.session.session_date)}`
      : asCopy
        ? 'Made by another coach. Saving makes your own copy.'
        : undefined;

  const parsedCount = blocks.reduce((sum, b) => sum + (b.vary ? b.sets.length : parseWhole(b.count) ?? 0), 0);

  return (
    <Portal>
      <div className="fixed inset-0 z-[65] bg-paper flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label={title}>
        {/* Header */}
        <div className="bg-paper-raised border-b border-line px-4 md:px-6 py-3" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))' }}>
          <div className="max-w-2xl mx-auto flex items-center gap-2">
            <button
              onClick={close}
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center text-ink-soft hover:bg-paper-inset active:bg-paper-deep rounded-ctrl transition duration-150"
              aria-label="Back"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div className="min-w-0">
              <h1 className="text-base font-semibold tracking-tight text-ink truncate">{title}</h1>
              {subtitle && <p className="text-[11px] text-ink-muted truncate">{subtitle}</p>}
            </div>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4">
          <div className="max-w-2xl mx-auto space-y-4 pb-10">
            <Input
              id="workout-name"
              label="Workout name"
              placeholder='e.g. "Upper A"'
              value={name}
              onChange={(e) => edit(() => setName(e.target.value))}
              maxLength={120}
              autoFocus={!source}
            />
            <TextArea
              id="workout-instructions"
              label="Instructions (optional)"
              value={instructions}
              onChange={(v) => edit(() => setInstructions(v))}
              max={LIMITS.instructionsMax}
              rows={2}
              placeholder="Shown before they start, e.g. Warm up 5 minutes on the bike first."
            />

            <div>
              <SectionLabel right={blocks.length > 0 ? <span className="text-xs text-ink-muted tabular-nums">{plural(blocks.length, 'exercise')} · {plural(parsedCount, 'set')}</span> : undefined}>
                Exercises
              </SectionLabel>
              {blocks.length === 0 ? (
                <div className="rounded-card border border-dashed border-line-strong px-4 py-8 text-center">
                  <p className="text-sm font-medium text-ink">No exercises yet</p>
                  <p className="text-xs text-ink-muted mt-1">Add them from the library. You can set sets, reps, kg and tempo for each.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {blocks.map((block, index) => (
                    <BlockEditor
                      key={block.key}
                      block={block}
                      index={index}
                      last={index === blocks.length - 1}
                      onChange={(patch) => updateBlock(index, patch)}
                      onMove={(by) => moveBlock(index, by)}
                      onRemove={() => removeBlock(index)}
                    />
                  ))}
                </div>
              )}
              <Button variant="secondary" fullWidth className="mt-3" onClick={() => setPickerOpen(true)} disabled={blocks.length >= LIMITS.blocksMax}>
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                Add exercise
              </Button>
            </div>

            {target.kind === 'template' && target.workout && target.canEdit && onArchived && (
              <button onClick={() => setConfirm('archive')} disabled={busy} className="text-xs font-medium text-danger hover:underline">
                Retire this workout
              </button>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="bg-paper-raised/85 backdrop-blur-sm border-t border-line" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
          <div className="max-w-2xl mx-auto px-4 py-3">
            {error && (
              <div className="mb-2 bg-danger-soft border border-danger/20 text-danger px-2.5 py-1.5 rounded-ctrl text-xs" role="alert">
                {error}
              </div>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button className="flex-1" onClick={save} disabled={busy || (!canEdit && !asCopy)}>
                {busy ? 'Saving…' : asCopy ? 'Save as my copy' : target.kind === 'session' ? 'Save changes' : target.workout ? 'Save workout' : 'Add to library'}
              </Button>
            </div>
          </div>
        </div>

        <ExercisePickerSheet
          open={pickerOpen}
          exercises={exercises}
          onClose={() => setPickerOpen(false)}
          onPick={(picked) => {
            setPickerOpen(false);
            const room = LIMITS.blocksMax - blocks.length;
            if (picked.length > room) {
              toast.info(
                room > 0
                  ? `A workout holds up to ${LIMITS.blocksMax} exercises, so only the first ${plural(room, 'exercise')} went in.`
                  : `A workout holds up to ${LIMITS.blocksMax} exercises. Remove one to add another.`
              );
            }
            if (room > 0) edit(() => setBlocks((prev) => [...prev, ...picked.map(fromExercise)].slice(0, LIMITS.blocksMax)));
          }}
          onCreate={(typed) => {
            setPickerOpen(false);
            setCreating(typed);
          }}
        />

        <ExerciseFormSheet
          open={creating !== null}
          exercise={null}
          initialName={creating ?? ''}
          canEdit
          onClose={() => setCreating(null)}
          onSaved={(created) => {
            setCreating(null);
            setExercises((prev) => (prev ? [...prev, created].sort((a, b) => a.name.localeCompare(b.name)) : prev));
            onExerciseCreated?.(created);
            if (blocks.length < LIMITS.blocksMax) {
              edit(() => setBlocks((prev) => [...prev, fromExercise(created)].slice(0, LIMITS.blocksMax)));
              toast.success(`${created.name} added to the library`);
            } else {
              toast.info(`${created.name} is in the library. This workout already has ${LIMITS.blocksMax} exercises, so remove one to add it.`);
            }
          }}
        />

        <Sheet
          open={!!scopeFor}
          title="Save the change for"
          subtitle={target.kind === 'session' ? `${target.clientName}'s calendar` : undefined}
          onClose={() => setScopeFor(null)}
        >
          {scopeFor && target.kind === 'session' && (
            <div className="space-y-2">
              <ScopeOption
                title="Just this workout"
                detail={`${target.session.name} on ${dayShort(target.session.session_date)}`}
                onPress={() => saveSession(scopeFor, 'one')}
              />
              <ScopeOption
                title={`All upcoming ${target.session.name}`}
                detail="Every planned copy in this program from today on, including any you changed one at a time. Workouts already started or done stay as they were."
                onPress={() => saveSession(scopeFor, 'upcoming')}
              />
            </div>
          )}
        </Sheet>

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

function ScopeOption({ title, detail, onPress }: { title: string; detail: string; onPress: () => void }) {
  return (
    <button
      onClick={onPress}
      className="w-full text-left rounded-card border border-line bg-paper-raised px-4 py-3 hover:bg-paper-inset active:bg-paper-deep transition duration-150"
    >
      <div className="text-sm font-semibold text-ink">{title}</div>
      <div className="text-xs text-ink-muted mt-0.5">{detail}</div>
    </button>
  );
}

// ============================================
// ONE EXERCISE
// ============================================

interface BlockEditorProps {
  block: BlockDraft;
  index: number;
  last: boolean;
  onChange: (patch: Partial<BlockDraft>) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
}

function BlockEditor({ block, index, last, onChange, onMove, onRemove }: BlockEditorProps) {
  const preview = toBlock(block);
  const setsFromCount = () => {
    const n = Math.min(LIMITS.setsMax, Math.max(1, parseWhole(block.count) ?? 3));
    return Array.from({ length: n }, () => ({ ...block.uniform }));
  };

  return (
    <Card className="p-4 animate-entry-in">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 h-6 w-6 shrink-0 rounded-full bg-paper-inset border border-line text-[11px] font-semibold text-ink-soft flex items-center justify-center tabular-nums">
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold tracking-tight text-ink break-words">{block.name}</div>
          <div className="text-xs text-ink-muted mt-0.5 tabular-nums">
            {preview.ok ? blockSummary(preview.value) : <span className="text-danger">{preview.error.replace(`${block.name}: `, '').replace(`${block.name}, `, '')}</span>}
          </div>
        </div>
        <div className="flex items-center -mr-2 -mt-1 shrink-0">
          <IconButton label="Move up" onPress={() => onMove(-1)} disabled={index === 0} path="M5 15l7-7 7 7" />
          <IconButton label="Move down" onPress={() => onMove(1)} disabled={last} path="M19 9l-7 7-7-7" />
          <IconButton label={`Remove ${block.name}`} onPress={onRemove} path="M6 18L18 6M6 6l12 12" />
        </div>
      </div>

      {/* Targets */}
      <div className="mt-3 pl-8">
        {block.vary ? (
          <div className="space-y-2">
            {block.sets.map((set, i) => (
              <div key={i} className="flex items-center gap-2 flex-wrap">
                <span className="w-12 text-xs font-medium text-ink-muted">Set {i + 1}</span>
                <TargetBoxes kind={block.kind} value={set} onChange={(patch) => onChange({ sets: block.sets.map((s, j) => (j === i ? { ...s, ...patch } : s)) })} />
                {block.sets.length > 1 && (
                  <IconButton label={`Remove set ${i + 1}`} onPress={() => onChange({ sets: block.sets.filter((_, j) => j !== i) })} path="M6 18L18 6M6 6l12 12" small />
                )}
              </div>
            ))}
            {block.sets.length < LIMITS.setsMax && (
              <button
                onClick={() => onChange({ sets: [...block.sets, { ...(block.sets[block.sets.length - 1] ?? block.uniform) }] })}
                className="min-h-[32px] text-xs font-medium text-ink-soft hover:text-ink"
              >
                + Add set
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <NumBox value={block.count} onChange={(v) => onChange({ count: v })} aria-label="Number of sets" width="w-12" />
            <span className="text-xs text-ink-muted">sets ×</span>
            <TargetBoxes kind={block.kind} value={block.uniform} onChange={(patch) => onChange({ uniform: { ...block.uniform, ...patch } })} />
          </div>
        )}

        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <LinkButton
            onPress={() =>
              block.vary
                ? onChange({ vary: false, count: String(block.sets.length), uniform: { ...(block.sets[0] ?? block.uniform) } })
                : onChange({ vary: true, sets: setsFromCount() })
            }
          >
            {block.vary ? 'Same for every set' : 'Vary by set'}
          </LinkButton>
          {!block.tempo && <LinkButton onPress={() => onChange({ tempo: { up: '1', top: '0', down: '3', bottom: '0' } })}>+ Tempo</LinkButton>}
          {!block.notesOpen && <LinkButton onPress={() => onChange({ notesOpen: true })}>+ Note</LinkButton>}
        </div>

        {block.tempo && (
          <div className="mt-3 rounded-ctrl bg-paper-inset border border-line px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Tempo (seconds)</span>
              <button onClick={() => onChange({ tempo: null })} className="text-xs text-ink-muted hover:text-ink">
                Remove
              </button>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  ['up', 'Up'],
                  ['top', 'Top'],
                  ['down', 'Down'],
                  ['bottom', 'Bottom'],
                ] as const
              ).map(([part, label]) => (
                <label key={part} className="flex flex-col items-center gap-1">
                  <NumBox
                    value={block.tempo![part]}
                    onChange={(v) => onChange({ tempo: { ...block.tempo!, [part]: v } })}
                    width="w-full"
                    inputMode={part === 'up' ? 'text' : 'numeric'}
                    placeholder="0"
                    aria-label={`Tempo ${label}`}
                  />
                  <span className="text-[11px] text-ink-muted">{label}</span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-ink-soft">
              {preview.ok && preview.value.tempo ? tempoWords(preview.value.tempo) : 'Whole seconds from 0 to 20. X in Up means explosive.'}
            </p>
          </div>
        )}

        {block.notesOpen && (
          <div className="mt-3">
            <TextArea
              id={`note-${block.key}`}
              value={block.notes}
              onChange={(v) => onChange({ notes: v })}
              max={LIMITS.notesMax}
              rows={2}
              placeholder="Note for this exercise, e.g. Pause 1 second on the chest."
            />
          </div>
        )}
      </div>
    </Card>
  );
}

function TargetBoxes({ kind, value, onChange }: { kind: ExerciseKind; value: SetDraft; onChange: (patch: Partial<SetDraft>) => void }) {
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
      <span className="text-xs text-ink-faint">–</span>
      <NumBox value={value.repsMax} onChange={(v) => onChange({ repsMax: v })} placeholder="max" aria-label="Top of the rep range (optional)" width="w-14" />
      <span className="text-xs text-ink-muted">reps</span>
      {kind === 'weight_reps' && (
        <>
          <span className="text-xs text-ink-muted">@</span>
          <NumBox value={value.kg} onChange={(v) => onChange({ kg: v })} placeholder="kg" aria-label="Weight in kg (optional)" width="w-16" decimal />
          <span className="text-xs text-ink-muted">kg</span>
        </>
      )}
    </span>
  );
}

function IconButton({ label, onPress, path, disabled, small }: { label: string; onPress: () => void; path: string; disabled?: boolean; small?: boolean }) {
  return (
    <button
      onClick={onPress}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={`${small ? 'min-w-[32px] min-h-[32px]' : 'min-w-[36px] min-h-[36px]'} flex items-center justify-center rounded-ctrl text-ink-muted hover:bg-paper-inset hover:text-ink active:bg-paper-deep transition duration-150 disabled:opacity-30 disabled:cursor-not-allowed`}
    >
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={path} />
      </svg>
    </button>
  );
}

function LinkButton({ children, onPress }: { children: React.ReactNode; onPress: () => void }) {
  return (
    <button onClick={onPress} className="min-h-[32px] text-xs font-medium text-ink-soft underline underline-offset-2 decoration-line-strong hover:text-ink">
      {children}
    </button>
  );
}

/** For the library list: "6 exercises · 18 sets" */
export const workoutLine = (blocks: WorkoutBlock[]) => `${plural(blocks.length, 'exercise')} · ${plural(totalSets(blocks), 'set')}`;
