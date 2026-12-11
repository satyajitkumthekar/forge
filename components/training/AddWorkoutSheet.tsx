/**
 * AddWorkoutSheet - the client puts a workout on a day (6 days ago to 2
 * months ahead): Start from scratch, one of their program's workouts, or one
 * they saved. Each choice is a whole tappable row; a saved one's ⋯ holds
 * Delete. The program's workouts come in the order its schedule uses them,
 * marked "already on today" when that day has one made from it.
 * Adding or deleting fails visibly here; nothing is retried.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Sheet from '@/components/training/Sheet';
import ConfirmDialog from '@/components/training/ConfirmDialog';
import Button from '@/components/ui/Button';
import OverflowMenu from '@/components/ui/OverflowMenu';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import type { AddWorkoutSource, ClientProgram, ClientWorkout, TrainingSession } from '@/types/training';
import { nextProgram, plural, programOn, trainingErrorMessage } from '@/utils/training';
import { alreadyOnDay, dayTitle, orderProgramWorkouts } from '@/utils/training-workout';

interface AddWorkoutSheetProps {
  /** The day to add to; null keeps the sheet closed */
  date: string | null;
  userId: string;
  today: string;
  /** All of the client's programs: "From your program" lists the one on that day */
  programs: ClientProgram[];
  /** Workouts already on the calendar, for "already on today" */
  sessions: TrainingSession[];
  onClose: () => void;
  /** The new workout, as saved */
  onAdded: (session: TrainingSession) => void;
}

const SCRATCH = 'scratch';

function Chevron() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="text-ink-muted shrink-0" aria-hidden="true">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function ChoiceRow({
  title,
  sub,
  onPress,
  disabled,
  chevron = true,
}: {
  title: string;
  sub: string;
  onPress: () => void;
  disabled: boolean;
  chevron?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className="w-full min-h-[56px] pl-5 pr-4 py-2 flex items-center gap-3 text-left hover:bg-paper-inset/60 active:bg-paper-inset transition-colors duration-150 disabled:cursor-default disabled:hover:bg-transparent"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink break-words">{title}</span>
        <span className="block text-xs text-ink-muted mt-px">{sub}</span>
      </span>
      {chevron && <Chevron />}
    </button>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="text-xs text-ink-muted mx-5 mt-3.5 mb-1">{children}</div>;
}

export default function AddWorkoutSheet({ date, userId, today, programs, sessions, onClose, onAdded }: AddWorkoutSheetProps) {
  const open = date !== null;
  // The program on that day, else today's, else the next one to start
  const program = useMemo(
    () => (date ? programOn(programs, date) ?? programOn(programs, today) ?? nextProgram(programs, today) : null),
    [programs, date, today]
  );
  const programId = program?.id ?? null;

  const [programWorkouts, setProgramWorkouts] = useState<ClientWorkout[] | null>(null);
  const [saved, setSaved] = useState<ClientWorkout[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ClientWorkout | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const loads = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loads.current;
    setLoadError(null);
    setProgramWorkouts(null);
    setSaved(null);
    try {
      const [fromProgram, own] = await Promise.all([
        programId ? db.training.listProgramWorkouts(programId) : Promise.resolve<ClientWorkout[]>([]),
        db.training.listSavedWorkouts(userId),
      ]);
      if (seq !== loads.current) return;
      setProgramWorkouts(fromProgram);
      setSaved(own);
    } catch (err) {
      if (seq !== loads.current) return;
      setLoadError(trainingErrorMessage(err, "Couldn't load your workouts. Check your connection and try again."));
    }
  }, [programId, userId]);

  useEffect(() => {
    if (!open) return;
    setAdding(null);
    setError(null);
    setConfirmDelete(null);
    setDeletingId(null);
    load();
  }, [open, load]);

  const ordered = useMemo(() => orderProgramWorkouts(programWorkouts ?? [], program?.content), [programWorkouts, program]);

  if (!date) return null;

  const add = async (key: string, source: AddWorkoutSource) => {
    if (adding) return;
    setAdding(key);
    setError(null);
    try {
      const session = await db.training.addWorkoutToDay(userId, date, source, today);
      onAdded(session);
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't add it. Check your connection and try again."));
    } finally {
      setAdding(null);
    }
  };

  const deleteSaved = async (workout: ClientWorkout) => {
    setConfirmDelete(null);
    setDeletingId(workout.id);
    setError(null);
    try {
      await db.training.deleteMyWorkout(workout.id);
      setSaved((prev) => (prev ? prev.filter((w) => w.id !== workout.id) : prev));
    } catch (err) {
      setError(trainingErrorMessage(err, `Couldn't delete ${workout.name}. Check your connection and try again.`));
    } finally {
      setDeletingId(null);
    }
  };

  const dayWord = date === today ? 'today' : 'this day';
  const busy = adding !== null || deletingId !== null;

  return (
    <>
      <Sheet open flush title="Add a workout" subtitle={dayTitle(date)} onClose={onClose} busy={adding !== null}>
        {error && (
          <p className="mx-5 mt-1 mb-2 text-xs text-danger" role="alert">
            {error}
          </p>
        )}

        <ChoiceRow
          title="Start from scratch"
          sub={adding === SCRATCH ? 'Adding…' : 'Add exercises as you go'}
          onPress={() => add(SCRATCH, { blank: true })}
          disabled={busy}
        />

        {loadError ? (
          <div className="mx-5 mt-4">
            <p className="text-sm text-ink" role="alert">
              {loadError}
            </p>
            <Button variant="text" size="sm" onClick={load}>
              Try again
            </Button>
          </div>
        ) : programWorkouts === null || saved === null ? (
          <div className="px-5 pt-4 space-y-4" aria-label="Loading your workouts">
            <Skeleton className="h-3 w-28" />
            {[0, 1, 2].map((i) => (
              <div key={i}>
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-20 mt-1.5" />
              </div>
            ))}
          </div>
        ) : (
          <>
            {ordered.length > 0 && (
              <>
                <SectionLabel>From your program</SectionLabel>
                <div className="divide-y divide-line-divider">
                  {ordered.map((workout) => {
                    const already = alreadyOnDay(workout.id, sessions, date);
                    return (
                      <ChoiceRow
                        key={workout.id}
                        title={workout.name}
                        sub={
                          adding === workout.id
                            ? 'Adding…'
                            : `${plural(workout.blocks.length, 'exercise')}${already ? ` · already on ${dayWord}` : ''}`
                        }
                        onPress={() => add(workout.id, { client_workout_id: workout.id })}
                        disabled={busy}
                      />
                    );
                  })}
                </div>
              </>
            )}

            {saved.length > 0 && (
              <>
                <SectionLabel>Saved by you</SectionLabel>
                <div className="divide-y divide-line-divider">
                  {saved.map((workout) => (
                    <div key={workout.id} className="flex items-center pr-2">
                      <div className="min-w-0 flex-1">
                        <ChoiceRow
                          title={workout.name}
                          sub={
                            adding === workout.id
                              ? 'Adding…'
                              : deletingId === workout.id
                                ? 'Deleting…'
                                : plural(workout.blocks.length, 'exercise')
                          }
                          onPress={() => add(workout.id, { client_workout_id: workout.id })}
                          disabled={busy}
                          chevron={false}
                        />
                      </div>
                      <OverflowMenu
                        accessibilityLabel={`More for ${workout.name}`}
                        disabled={busy}
                        items={[{ label: 'Delete', destructive: true, onPress: () => setConfirmDelete(workout) }]}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </Sheet>

      <ConfirmDialog
        open={!!confirmDelete}
        title={`Delete ${confirmDelete?.name ?? 'this workout'}?`}
        message="It leaves Saved by you. Workouts already on your calendar stay as they are."
        confirmLabel="Delete"
        destructive
        onConfirm={() => confirmDelete && deleteSaved(confirmDelete)}
        onCancel={() => setConfirmDelete(null)}
      />
    </>
  );
}
