/**
 * ExerciseProgressDialog - the coach's pop-up for one exercise of one
 * client: the top set, the line of top weights and every workout's sets
 * side by side (ExerciseHistory, the same as the client's exercise page).
 * About 560px wide. Close, Escape or a tap outside closes it.
 *
 *   <ExerciseProgressDialog userId={id} exerciseId={ex} exerciseName="Back squat" onClose={close} />
 *
 * It loads the client's progress itself (training_progress) and covers the
 * current program when the exercise is part of it, else all time.
 * ExerciseDialogFrame is the pop-up on its own, for a caller that already
 * has the progress (the coach's Progress tab).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import ExerciseHistory, { ExerciseHistoryHeader } from '@/components/training/ExerciseHistory';
import Portal from '@/components/training/Portal';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import type { TrainingProgress } from '@/types/training';
import { appToday } from '@/utils/date';
import { trainingErrorMessage } from '@/utils/training';
import { programPeriodFor } from '@/utils/training-progress';

interface ExerciseProgressDialogProps {
  userId: string;
  exerciseId: string;
  exerciseName: string;
  onClose: () => void;
}

/** The pop-up itself: a cream panel over a dimmed page */
export function ExerciseDialogFrame({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // Focus moves into the pop-up and back to what opened it. Escape is caught
  // first, so a page or panel underneath stays open.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      opener?.focus?.({ preventScroll: true });
    };
  }, []);

  return (
    <Portal>
      <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
        <div className="absolute inset-0 bg-scrim/40 animate-fade-in" onClick={onClose} aria-hidden />
        <div
          ref={panel}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          className="relative w-full max-w-[560px] max-h-[min(780px,calc(100dvh-32px))] overflow-y-auto overscroll-contain bg-paper-raised border border-line rounded-[20px] shadow-overlay outline-none animate-entry-in"
        >
          {children}
        </div>
      </div>
    </Portal>
  );
}

export function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <Button variant="text" onClick={onClose} className="px-2 shrink-0">
      Close
    </Button>
  );
}

export default function ExerciseProgressDialog({ userId, exerciseId, exerciseName, onClose }: ExerciseProgressDialogProps) {
  const [today] = useState(appToday);
  const [data, setData] = useState<TrainingProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setError(null);
    setData(null);
    try {
      const progress = await db.training.progress(userId, today);
      if (id === request.current) setData(progress);
    } catch (err) {
      console.error('[ExerciseProgress] Load failed:', err);
      if (id === request.current) setError(trainingErrorMessage(err, "Couldn't load this exercise."));
    }
  }, [userId, today]);

  useEffect(() => {
    load();
  }, [load]);

  const exercise = data?.exercises.find((e) => e.exercise_id === exerciseId) ?? null;
  const close = <CloseButton onClose={onClose} />;

  return (
    <ExerciseDialogFrame label={`${exerciseName} progress`} onClose={onClose}>
      {error ? (
        <div>
          <ExerciseHistoryHeader title={exerciseName} surface="dialog" trailing={close} />
          <div className="px-6 pt-8 pb-10 text-center" role="alert">
            <p className="text-sm font-medium text-ink">{error}</p>
            <Button variant="secondary" size="sm" className="mt-4" onClick={load}>
              Try again
            </Button>
          </div>
        </div>
      ) : !data ? (
        <div aria-busy="true">
          <ExerciseHistoryHeader title={exerciseName} surface="dialog" trailing={close} />
          <div className="px-6 pt-4 pb-6" aria-hidden>
            <Skeleton className="h-3 w-28" />
            <Skeleton className="h-6 w-36 mt-2" />
            <Skeleton className="h-3 w-56 mt-2" />
            <Skeleton className="h-[124px] w-full mt-4 rounded-ctrl" />
            <Skeleton className="h-3.5 w-24 mt-5" />
            <div className="mt-2 rounded-[14px] border border-line divide-y divide-line-divider">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="h-[38px] flex items-center gap-6 px-3">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-3 w-12" />
                  <Skeleton className="h-3 w-12" />
                  <Skeleton className="h-3 w-12" />
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : exercise ? (
        <ExerciseHistory
          exercise={exercise}
          period={programPeriodFor(data, exercise)}
          today={today}
          surface="dialog"
          trailing={close}
        />
      ) : (
        <div>
          <ExerciseHistoryHeader title={exerciseName} surface="dialog" trailing={close} />
          <div className="px-6 pt-8 pb-10 text-center">
            <p className="text-sm font-medium text-ink">No sets logged yet</p>
            <p className="text-xs text-ink-muted mt-1">Numbers show up here once a set is ticked.</p>
          </div>
        </div>
      )}
    </ExerciseDialogFrame>
  );
}
