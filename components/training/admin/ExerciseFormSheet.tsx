/**
 * ExerciseFormSheet - add or edit one library exercise: name, how it's
 * logged, body part, equipment and how-to text for the client. How it's
 * logged is fixed once created (logged history depends on it). Built-ins
 * and other coaches' exercises open read-only for a coach.
 */

import React, { useEffect, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import { Chips, FieldLabel, TextArea } from '@/components/training/admin/fields';
import { db } from '@/lib/database';
import type { BodyPart, Equipment, Exercise, ExerciseKind } from '@/types/training';
import { BODY_PARTS, EQUIPMENT, KIND_LABELS, LIMITS, trainingErrorMessage } from '@/utils/training';

interface ExerciseFormSheetProps {
  open: boolean;
  /** null = a new exercise */
  exercise: Exercise | null;
  initialName?: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved: (exercise: Exercise) => void;
  onArchived?: (id: string) => void;
}

const KIND_OPTIONS = (Object.keys(KIND_LABELS) as ExerciseKind[]).map((value) => ({ value, label: KIND_LABELS[value] }));
const BODY_OPTIONS = BODY_PARTS.map((value) => ({ value, label: value }));
const EQUIPMENT_OPTIONS = [{ value: 'none', label: 'None' }, ...EQUIPMENT.map((value) => ({ value, label: value }))] as const;

export default function ExerciseFormSheet({ open, exercise, initialName = '', canEdit, onClose, onSaved, onArchived }: ExerciseFormSheetProps) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ExerciseKind>('weight_reps');
  const [bodyPart, setBodyPart] = useState<BodyPart | null>(null);
  const [equipment, setEquipment] = useState<string>('none');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(exercise?.name ?? initialName);
    setKind(exercise?.kind ?? 'weight_reps');
    setBodyPart(exercise?.body_part ?? null);
    setEquipment(exercise?.equipment ?? 'none');
    setInstructions(exercise?.instructions ?? '');
    setError(null);
    setNameError(null);
    setBusy(false);
    setConfirmArchive(false);
  }, [open, exercise, initialName]);

  const save = async () => {
    const cleanName = name.trim().replace(/\s+/g, ' ');
    if (!cleanName) return setNameError('Give the exercise a name.');
    if (cleanName.length > LIMITS.nameMax) return setNameError('Names can be up to 80 characters.');
    if (!bodyPart) return setError('Pick a body part.');
    if (instructions.length > LIMITS.instructionsMax) return setError('Instructions can be up to 2,000 characters.');
    setBusy(true);
    setError(null);
    setNameError(null);
    const fields = {
      name: cleanName,
      body_part: bodyPart,
      equipment: equipment === 'none' ? null : (equipment as Equipment),
      instructions: instructions.trim() || null,
    };
    try {
      const saved = exercise
        ? await db.training.updateExercise(exercise.id, fields)
        : await db.training.createExercise({ ...fields, kind });
      onSaved(saved);
    } catch (err) {
      const message = trainingErrorMessage(err, "Couldn't save the exercise. Try again.");
      if ((err as { code?: string })?.code === '23505') setNameError(message);
      else setError(message);
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!exercise) return;
    setConfirmArchive(false);
    setBusy(true);
    try {
      await db.training.archiveExercise(exercise.id);
      onArchived?.(exercise.id);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't retire it. Try again."));
      setBusy(false);
    }
  };

  const readOnly = !canEdit;
  const title = exercise ? (readOnly ? exercise.name : 'Edit exercise') : 'New exercise';

  return (
    <>
      <Sheet
        open={open}
        size="lg"
        busy={busy}
        title={title}
        subtitle={
          exercise
            ? `${exercise.is_builtin ? 'Built in' : 'Custom'}${readOnly ? (exercise.is_builtin ? ' · only an admin can change it' : ' · made by another coach') : ''}`
            : 'Added to the library for every client workout'
        }
        onClose={onClose}
        footer={
          readOnly ? (
            <Button variant="secondary" className="flex-1" onClick={onClose}>
              Close
            </Button>
          ) : (
            <>
              <Button variant="secondary" className="flex-1" onClick={onClose} disabled={busy}>
                Cancel
              </Button>
              <Button className="flex-1" onClick={save} disabled={busy}>
                {busy ? 'Saving…' : exercise ? 'Save' : 'Add exercise'}
              </Button>
            </>
          )
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!readOnly) save();
          }}
        >
          <Input
            id="exercise-name"
            label="Name"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameError(null);
            }}
            placeholder='e.g. "Smith machine squat"'
            disabled={readOnly}
            autoFocus={!exercise}
            error={nameError ?? undefined}
            maxLength={120}
          />

          <div>
            <FieldLabel>How it's logged</FieldLabel>
            <Chips options={KIND_OPTIONS} value={kind} onChange={setKind} disabled={!!exercise || readOnly} ariaLabel="How it's logged" />
            <p className="mt-1.5 text-xs text-ink-muted">
              {exercise
                ? 'Fixed once created, because logged sets depend on it.'
                : kind === 'weight_reps'
                  ? 'The client logs kg and reps for each set.'
                  : kind === 'reps'
                    ? 'The client logs reps only (bodyweight moves like pull-ups).'
                    : 'The client logs seconds for each set (holds like a plank).'}
            </p>
          </div>

          <div>
            <FieldLabel>Body part</FieldLabel>
            <Chips options={BODY_OPTIONS} value={bodyPart} onChange={(v) => { setBodyPart(v); setError(null); }} disabled={readOnly} ariaLabel="Body part" />
          </div>

          <div>
            <FieldLabel>Equipment</FieldLabel>
            <Chips options={EQUIPMENT_OPTIONS} value={equipment} onChange={setEquipment} disabled={readOnly} ariaLabel="Equipment" />
          </div>

          {readOnly ? (
            exercise?.instructions ? (
              <div>
                <FieldLabel>How to do it</FieldLabel>
                <p className="text-sm text-ink-soft whitespace-pre-line break-words">{exercise.instructions}</p>
              </div>
            ) : null
          ) : (
            <TextArea
              id="exercise-instructions"
              label="How to do it (optional)"
              value={instructions}
              onChange={setInstructions}
              max={LIMITS.instructionsMax}
              rows={4}
              placeholder="Short cues the client sees under the exercise, e.g. Feet flat, squeeze the glutes at the top."
            />
          )}

          {error && (
            <p className="text-xs text-danger" role="alert">
              {error}
            </p>
          )}

          {exercise && canEdit && onArchived && (
            <button
              type="button"
              onClick={() => setConfirmArchive(true)}
              disabled={busy}
              className="text-xs font-medium text-danger hover:underline"
            >
              Retire this exercise
            </button>
          )}
        </form>
      </Sheet>

      <ConfirmDialog
        open={open && confirmArchive}
        title={`Retire ${exercise?.name ?? 'this exercise'}?`}
        message="It leaves the library and the pickers. Workouts that use it and everything already logged keep it."
        confirmLabel="Retire"
        destructive
        onConfirm={archive}
        onCancel={() => setConfirmArchive(false)}
      />
    </>
  );
}
