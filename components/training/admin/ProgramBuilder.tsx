/**
 * ProgramBuilder - a weekly layout: tap the training days (M T W T F S S),
 * pick a saved workout for each, set the number of weeks, and optionally a
 * cardio habit. "Add phase" copies the layout so only what changes needs
 * changing; phases run back to back. A live line shows the total.
 */

import React, { useEffect, useState } from 'react';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import Input from '@/components/ui/Input';
import WorkoutBuilder from '@/components/training/admin/WorkoutBuilder';
import { NumBox, SectionLabel, SelectBox, TextArea } from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import type { Exercise, Program, ProgramContent, Workout } from '@/types/training';
import Portal from '../Portal';
import {
  cardioSummary,
  LIMITS,
  parseWhole,
  programProblem,
  programSummary,
  trainingErrorMessage,
  WEEKDAY_LETTER,
  WEEKDAY_LONG,
} from '@/utils/training';

interface ProgramBuilderProps {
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

interface PhaseDraft {
  name: string;
  weeks: string;
  on: boolean[];
  workout: (string | null)[];
}

const NEW_WORKOUT = '__new__';

const emptyPhase = (): PhaseDraft => ({ name: '', weeks: '8', on: Array(7).fill(false), workout: Array(7).fill(null) });

const toPhaseDrafts = (content: ProgramContent | undefined): PhaseDraft[] =>
  content?.phases.length
    ? content.phases.map((p) => ({
        name: p.name ?? '',
        weeks: String(p.weeks),
        on: p.days.map((d) => !!d),
        workout: p.days.map((d) => d ?? null),
      }))
    : [emptyPhase()];

export default function ProgramBuilder({
  program,
  canEdit,
  workouts: givenWorkouts,
  exercises,
  today,
  onClose,
  onSaved,
  onArchived,
  onWorkoutCreated,
  onExerciseCreated,
}: ProgramBuilderProps) {
  const asCopy = !!program && !canEdit;
  const [name, setName] = useState(asCopy ? `${program?.name} (copy)` : program?.name ?? '');
  const [notes, setNotes] = useState(program?.notes ?? '');
  const [phases, setPhases] = useState<PhaseDraft[]>(() => toPhaseDrafts(program?.content));
  const [cardioOn, setCardioOn] = useState(!!program?.content.cardio);
  const [cardioMinutes, setCardioMinutes] = useState(String(program?.content.cardio?.minutes ?? 30));
  const [cardioDays, setCardioDays] = useState<number[]>(program?.content.cardio?.days ?? []);
  const [workouts, setWorkouts] = useState<Workout[] | null>(givenWorkouts);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [newWorkoutFor, setNewWorkoutFor] = useState<{ phase: number; day: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState<'archive' | 'discard' | null>(null);

  useEffect(() => {
    if (givenWorkouts) setWorkouts(givenWorkouts);
  }, [givenWorkouts]);

  useEffect(() => {
    if (workouts) return;
    let live = true;
    setLoadError(null);
    db.training
      .listWorkouts()
      .then((list) => live && setWorkouts(list))
      .catch((err) => live && setLoadError(trainingErrorMessage(err, "Couldn't load your saved workouts.")));
    return () => {
      live = false;
    };
  }, [workouts, reloadKey]);

  const edit = (fn: () => void) => {
    fn();
    setDirty(true);
    setError(null);
  };

  const patchPhase = (index: number, patch: Partial<PhaseDraft>) =>
    edit(() => setPhases((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p))));

  const toggleDay = (phaseIndex: number, day: number) => {
    const phase = phases[phaseIndex];
    const on = [...phase.on];
    on[day] = !on[day];
    // The day's workout is kept when it's switched off, so switching it back on restores it
    patchPhase(phaseIndex, { on });
  };

  const setDayWorkout = (phaseIndex: number, day: number, value: string) => {
    if (value === NEW_WORKOUT) {
      setNewWorkoutFor({ phase: phaseIndex, day });
      return;
    }
    const workout = [...phases[phaseIndex].workout];
    workout[day] = value || null;
    patchPhase(phaseIndex, { workout });
  };

  /** The content as it stands, for the live line (days without a workout don't count yet) */
  const liveContent = (): ProgramContent => ({
    phases: phases.map((p) => ({
      name: p.name.trim() || null,
      weeks: Math.min(LIMITS.weeksMax, parseWhole(p.weeks) ?? 0),
      days: p.on.map((on, d) => (on ? p.workout[d] ?? 'pending' : null)),
    })),
    cardio: cardioOn && cardioDays.length > 0 ? { minutes: parseWhole(cardioMinutes) ?? 0, days: cardioDays } : null,
  });

  const workoutIds = new Set((workouts ?? []).map((w) => w.id));

  const collect = (): { ok: true; content: ProgramContent; name: string } | { ok: false; error: string } => {
    const cleanName = name.trim().replace(/\s+/g, ' ');
    for (let p = 0; p < phases.length; p++) {
      const phase = phases[p];
      const where = phases.length > 1 ? ` in ${phase.name.trim() || `phase ${p + 1}`}` : '';
      const weeks = parseWhole(phase.weeks);
      if (weeks == null || weeks < 1 || weeks > LIMITS.weeksMax) return { ok: false, error: `Set the weeks${where}: 1 to 52.` };
      if (phase.name.trim().length > 40) return { ok: false, error: 'Phase names can be up to 40 characters.' };
      for (let d = 0; d < 7; d++) {
        if (!phase.on[d]) continue;
        const id = phase.workout[d];
        if (!id) return { ok: false, error: `Pick a workout for ${WEEKDAY_LONG[d]}${where}.` };
        if (workouts && !workoutIds.has(id)) return { ok: false, error: `${WEEKDAY_LONG[d]}${where} uses a retired workout. Pick another.` };
      }
    }
    let cardio: ProgramContent['cardio'] = null;
    if (cardioOn) {
      const minutes = parseWhole(cardioMinutes);
      if (minutes == null || minutes < 1 || minutes > LIMITS.cardioMinutesMax) return { ok: false, error: 'Cardio needs a number of minutes from 1 to 600.' };
      if (cardioDays.length === 0) return { ok: false, error: 'Pick at least one cardio day.' };
      cardio = { minutes, days: [...cardioDays].sort((a, b) => a - b) };
    }
    const content: ProgramContent = {
      phases: phases.map((p) => ({
        name: p.name.trim() || null,
        weeks: parseWhole(p.weeks) ?? 1,
        days: p.on.map((on, d) => (on ? p.workout[d] : null)),
      })),
      cardio,
    };
    const problem = programProblem(cleanName, content);
    if (problem) return { ok: false, error: problem };
    if (notes.length > LIMITS.instructionsMax) return { ok: false, error: 'Notes can be up to 2,000 characters.' };
    return { ok: true, content, name: cleanName };
  };

  const save = async () => {
    const result = collect();
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setBusy(true);
    try {
      const input = { name: result.name, notes: notes.trim() || null, content: result.content };
      const saved = program && !asCopy ? await db.training.updateProgram(program.id, input) : await db.training.createProgram(input);
      toast.success(program && !asCopy ? 'Program saved' : `${saved.name} added to the library`);
      onSaved(saved);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't save the program. Try again."));
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!program) return;
    setConfirm(null);
    setBusy(true);
    try {
      await db.training.archiveProgram(program.id);
      toast.success(`${program.name} retired`);
      onArchived?.(program.id);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't retire it. Try again."));
      setBusy(false);
    }
  };

  const close = () => (dirty ? setConfirm('discard') : onClose());

  const live = liveContent();
  const liveOk = live.phases.every((p) => p.weeks >= 1);
  const sortedWorkouts = [...(workouts ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  if (newWorkoutFor) {
    return (
      <WorkoutBuilder
        target={{ kind: 'template', workout: null, canEdit: true }}
        exercises={exercises}
        today={today}
        onClose={() => setNewWorkoutFor(null)}
        onExerciseCreated={onExerciseCreated}
        onSaved={(saved) => {
          if (saved) {
            setWorkouts((prev) => [...(prev ?? []), saved]);
            onWorkoutCreated?.(saved);
            const { phase, day } = newWorkoutFor;
            const workout = [...phases[phase].workout];
            workout[day] = saved.id;
            patchPhase(phase, { workout });
          }
          setNewWorkoutFor(null);
        }}
      />
    );
  }

  const title = program ? (asCopy ? 'Copy program' : 'Edit program') : 'New program';

  return (
    <Portal>
      <div className="fixed inset-0 z-[65] bg-paper flex flex-col animate-fade-in" role="dialog" aria-modal="true" aria-label={title}>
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
              {asCopy && <p className="text-[11px] text-ink-muted truncate">Made by another coach. Saving makes your own copy.</p>}
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4">
          <div className="max-w-2xl mx-auto space-y-5 pb-10">
            <Input
              id="program-name"
              label="Program name"
              placeholder='e.g. "Upper/Lower 4 days"'
              value={name}
              onChange={(e) => edit(() => setName(e.target.value))}
              maxLength={120}
              autoFocus={!program}
            />
            <TextArea
              id="program-notes"
              label="Notes for the client (optional)"
              value={notes}
              onChange={(v) => edit(() => setNotes(v))}
              max={LIMITS.instructionsMax}
              rows={2}
              placeholder="Shown on their Today screen, e.g. Add 2.5 kg when you hit the top of the rep range on every set."
            />

            {loadError && !workouts && (
              <div className="rounded-card border border-danger/20 bg-danger-soft px-4 py-3 flex items-center justify-between gap-3" role="alert">
                <span className="text-sm text-danger">{loadError}</span>
                <Button size="sm" variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>
                  Try again
                </Button>
              </div>
            )}

            {phases.map((phase, p) => (
              <PhaseCard
                key={p}
                phase={phase}
                index={p}
                multi={phases.length > 1}
                workouts={sortedWorkouts}
                loading={!workouts && !loadError}
                failed={!workouts && !!loadError}
                onRename={(v) => patchPhase(p, { name: v })}
                onWeeks={(v) => patchPhase(p, { weeks: v })}
                onToggle={(d) => toggleDay(p, d)}
                onWorkout={(d, v) => setDayWorkout(p, d, v)}
                onRemove={() => edit(() => setPhases((prev) => prev.filter((_, i) => i !== p)))}
              />
            ))}

            {phases.length < LIMITS.phasesMax && (
              <div>
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() =>
                    edit(() =>
                      setPhases((prev) => {
                        const last = prev[prev.length - 1] ?? emptyPhase();
                        return [...prev, { name: '', weeks: last.weeks, on: [...last.on], workout: [...last.workout] }];
                      })
                    )
                  }
                >
                  + Add phase
                </Button>
                <p className="text-xs text-ink-muted mt-1.5 text-center">Copies the layout above. Phases run one after another.</p>
              </div>
            )}

            {/* Cardio habit */}
            <Card className="p-4">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span>
                  <span className="block text-sm font-semibold tracking-tight text-ink">Cardio habit</span>
                  <span className="block text-xs text-ink-muted">One tick on the days you choose, with minutes.</span>
                </span>
                <input
                  type="checkbox"
                  checked={cardioOn}
                  onChange={(e) => edit(() => setCardioOn(e.target.checked))}
                  className="h-5 w-5 accent-ink"
                />
              </label>
              {cardioOn && (
                <div className="mt-3 space-y-3 animate-fade-in">
                  <div className="flex items-center gap-2">
                    <NumBox value={cardioMinutes} onChange={(v) => edit(() => setCardioMinutes(v))} width="w-16" aria-label="Cardio minutes" />
                    <span className="text-xs text-ink-muted">minutes on</span>
                  </div>
                  <DayToggles
                    on={Array.from({ length: 7 }, (_, d) => cardioDays.includes(d + 1))}
                    onToggle={(d) =>
                      edit(() => setCardioDays((prev) => (prev.includes(d + 1) ? prev.filter((x) => x !== d + 1) : [...prev, d + 1])))
                    }
                    label="Cardio days"
                  />
                </div>
              )}
            </Card>

            {program && canEdit && onArchived && (
              <button onClick={() => setConfirm('archive')} disabled={busy} className="text-xs font-medium text-danger hover:underline">
                Retire this program
              </button>
            )}
          </div>
        </div>

        <div className="bg-paper-raised/85 backdrop-blur-sm border-t border-line" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
          <div className="max-w-2xl mx-auto px-4 py-3">
            <div className="mb-2 text-xs text-ink-soft tabular-nums text-center">
              {liveOk ? programSummary(live) : 'Set the number of weeks'}
              {live.cardio && live.cardio.minutes > 0 ? ` · ${cardioSummary(live)}` : ''}
            </div>
            {error && (
              <div className="mb-2 bg-danger-soft border border-danger/20 text-danger px-2.5 py-1.5 rounded-ctrl text-xs" role="alert">
                {error}
              </div>
            )}
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button className="flex-1" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : asCopy ? 'Save as my copy' : program ? 'Save program' : 'Add to library'}
              </Button>
            </div>
          </div>
        </div>

        <ConfirmDialog
          open={confirm === 'archive'}
          title={`Retire ${program?.name ?? 'this program'}?`}
          message="It leaves the library and can't be assigned again. Clients already on it keep going."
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

interface PhaseCardProps {
  phase: PhaseDraft;
  index: number;
  multi: boolean;
  workouts: Workout[];
  loading: boolean;
  /** The saved workouts didn't load (the builder shows Try again) */
  failed: boolean;
  onRename: (v: string) => void;
  onWeeks: (v: string) => void;
  onToggle: (day: number) => void;
  onWorkout: (day: number, value: string) => void;
  onRemove: () => void;
}

function PhaseCard({ phase, index, multi, workouts, loading, failed, onRename, onWeeks, onToggle, onWorkout, onRemove }: PhaseCardProps) {
  const known = new Set(workouts.map((w) => w.id));
  return (
    <Card className="p-4 space-y-4 animate-entry-in">
      {multi && (
        <div className="flex items-center gap-2">
          <div className="flex-1">
            <input
              value={phase.name}
              onChange={(e) => onRename(e.target.value)}
              placeholder={`Phase ${index + 1}`}
              maxLength={60}
              aria-label={`Phase ${index + 1} name`}
              className="w-full bg-transparent text-sm font-semibold tracking-tight text-ink placeholder:text-ink placeholder:font-semibold focus:outline-none border-b border-transparent focus:border-line-strong py-1"
            />
          </div>
          <button onClick={onRemove} className="text-xs font-medium text-ink-muted hover:text-danger min-h-[32px] px-1">
            Remove phase
          </button>
        </div>
      )}

      <div>
        <SectionLabel>Training days</SectionLabel>
        <DayToggles on={phase.on} onToggle={onToggle} label="Training days" />
      </div>

      {phase.on.some(Boolean) && (
        <div className="space-y-2">
          {phase.on.map((on, d) =>
            on ? (
              <div key={d} className="flex items-center gap-3 animate-fade-in">
                <span className="w-10 text-xs font-semibold text-ink-soft">{WEEKDAY_LONG[d].slice(0, 3)}</span>
                <div className="flex-1">
                  <SelectBox
                    id={`phase-${index}-day-${d}`}
                    value={phase.workout[d] ?? ''}
                    onChange={(e) => onWorkout(d, e.target.value)}
                    disabled={loading || failed}
                    aria-label={`Workout on ${WEEKDAY_LONG[d]}`}
                  >
                    <option value="">{loading ? 'Loading workouts…' : failed ? "Couldn't load workouts" : 'Choose a workout'}</option>
                    {phase.workout[d] && !known.has(phase.workout[d]!) && !loading && !failed && (
                      <option value={phase.workout[d]!}>Retired workout, pick another</option>
                    )}
                    {workouts.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                    <option value={NEW_WORKOUT}>+ New workout…</option>
                  </SelectBox>
                </div>
              </div>
            ) : null
          )}
        </div>
      )}

      <div className="flex items-center gap-2">
        <NumBox value={phase.weeks} onChange={onWeeks} width="w-14" aria-label="Number of weeks" />
        <span className="text-xs text-ink-muted">weeks</span>
      </div>
    </Card>
  );
}

function DayToggles({ on, onToggle, label }: { on: boolean[]; onToggle: (day: number) => void; label: string }) {
  return (
    <div className="flex gap-1.5" role="group" aria-label={label}>
      {WEEKDAY_LETTER.map((letter, d) => (
        <button
          key={d}
          type="button"
          onClick={() => onToggle(d)}
          aria-pressed={on[d]}
          aria-label={WEEKDAY_LONG[d]}
          className={`h-10 w-10 rounded-full text-sm font-semibold transition duration-150 ease-spring active:scale-[0.95] ${
            on[d] ? 'bg-ink text-white' : 'bg-paper-inset text-ink-muted border border-line hover:bg-paper-deep'
          }`}
        >
          {letter}
        </button>
      ))}
    </div>
  );
}
