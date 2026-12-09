/**
 * ProgressView - one row per exercise with a small trend line and the best
 * set, switchable between "This program" and "All". Tap a row for a bigger
 * chart and every workout's sets. Shared by the client's Train tab and the
 * coach's view of a client.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import Sheet from '@/components/training/Sheet';
import TrendChart from '@/components/training/TrendChart';
import Button from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import type { ProgressExercise, TrainingProgress } from '@/types/training';
import {
  bestEverLabel,
  bestSet,
  dayShort,
  formatSet,
  plural,
  progressPoints,
  relativeDay,
  trainingErrorMessage,
} from '@/utils/training';

interface ProgressViewProps {
  userId: string;
  today: string;
  /** Change to reload (after a workout is finished) */
  refreshKey?: number;
  /** "you" for the client, the client's first name for a coach */
  who?: 'client' | 'coach';
}

type Filter = 'program' | 'all';

export default function ProgressView({ userId, today, refreshKey = 0, who = 'client' }: ProgressViewProps) {
  const [data, setData] = useState<TrainingProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('program');
  const [open, setOpen] = useState<ProgressExercise | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await db.training.progress(userId, today));
    } catch (err) {
      setError(trainingErrorMessage(err, "Couldn't load progress."));
    }
  }, [userId, today]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const programIds = useMemo(() => new Set(data?.program_exercise_ids ?? []), [data]);
  const hasProgramFilter = !!data?.current_program && programIds.size > 0;
  const effective: Filter = hasProgramFilter ? filter : 'all';

  const rows = useMemo(() => {
    if (!data) return [];
    // Only lifts with numbers: a program's exercises not done yet have no line to draw
    const list = (effective === 'program' ? data.exercises.filter((e) => programIds.has(e.exercise_id)) : data.exercises).filter(
      (e) => e.sessions.length > 0
    );
    return [...list].sort((a, b) => ((a.last_date ?? '') < (b.last_date ?? '') ? 1 : -1));
  }, [data, effective, programIds]);

  if (error) {
    return (
      <div className="text-center py-12">
        <p className="text-sm text-ink">{error}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={load}>
          Try again
        </Button>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-8 w-48 rounded-full" />
        <Skeleton className="h-16 w-full rounded-card" />
        <Skeleton className="h-16 w-full rounded-card" />
        <Skeleton className="h-16 w-full rounded-card" />
      </div>
    );
  }

  const program = data.current_program;

  return (
    <div className="space-y-3 animate-fade-in">
      {hasProgramFilter && (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <SegmentedControl
            options={[
              { value: 'program', label: 'This program' },
              { value: 'all', label: 'All' },
            ]}
            value={effective}
            onChange={(v) => setFilter(v as Filter)}
          />
          {effective === 'program' && program && (
            <span className="text-xs text-ink-muted truncate">
              {program.name}
              {program.state === 'upcoming' ? ` · starts ${dayShort(program.start_date)}` : program.state === 'ended' ? ' · ended' : ''}
            </span>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-sm font-medium text-ink">
            {effective === 'all' || !data.exercises.some((e) => e.sessions.length > 0) ? 'No lifts logged yet' : 'Nothing logged in this program yet'}
          </p>
          <p className="text-xs text-ink-muted mt-1 max-w-xs mx-auto">
            {who === 'client'
              ? 'Tick your sets during a workout and your numbers show up here.'
              : 'Numbers show up here as soon as sets are ticked.'}
          </p>
        </div>
      ) : (
        <div className="bg-paper-raised rounded-card border border-line shadow-card divide-y divide-line overflow-hidden">
          {rows.map((exercise) => {
            const points = progressPoints(exercise);
            const best = bestEverLabel(exercise);
            return (
              <button
                key={exercise.exercise_id}
                onClick={() => setOpen(exercise)}
                className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-paper-inset active:bg-paper-deep transition duration-150"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-ink break-words">{exercise.name}</div>
                  <div className="text-xs text-ink-muted mt-0.5 tabular-nums">
                    {best ? `Best ${best}` : ''}
                    {exercise.last_date ? ` · ${relativeDay(exercise.last_date, today) === 'Today' ? 'today' : dayShort(exercise.last_date)}` : ''}
                  </div>
                </div>
                <TrendChart points={points} compact />
                <svg className="w-4 h-4 text-ink-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            );
          })}
        </div>
      )}

      <ExerciseProgressSheet exercise={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function ExerciseProgressSheet({ exercise, onClose }: { exercise: ProgressExercise | null; onClose: () => void }) {
  if (!exercise) return null;
  const points = progressPoints(exercise);
  const unit = exercise.kind === 'time' ? 's' : exercise.kind === 'reps' ? 'reps' : points.some((p) => p.label.includes('×')) ? 'kg' : 'reps';
  const sessions = [...exercise.sessions].reverse();

  return (
    <Sheet
      open
      size="lg"
      title={exercise.name}
      subtitle={`${exercise.body_part} · ${plural(exercise.sessions.length, 'workout')}`}
      onClose={onClose}
    >
      <div className="space-y-5">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-2">
            {exercise.kind === 'weight_reps' ? 'Top set each workout' : exercise.kind === 'reps' ? 'Most reps each workout' : 'Longest hold each workout'}
          </div>
          <TrendChart points={points} unit={unit === 'reps' ? undefined : unit} />
        </div>

        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-1">Every workout</div>
          <div className="divide-y divide-line">
            {sessions.map((session) => {
              const top = bestSet(exercise.kind, session.sets);
              return (
                <div key={session.session_id + session.date} className="py-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="text-xs font-medium text-ink">{dayShort(session.date, true)}</div>
                    <div className="text-[11px] text-ink-muted truncate">{session.workout}</div>
                  </div>
                  <div className="text-sm text-ink-soft tabular-nums mt-0.5 flex flex-wrap gap-x-2">
                    {session.sets.map((set) => (
                      <span key={set.set_index} className={set === top ? 'font-semibold text-ink' : ''}>
                        {formatSet(exercise.kind, set)}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </Sheet>
  );
}
