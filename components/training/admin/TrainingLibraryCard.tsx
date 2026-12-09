/**
 * TrainingLibraryCard - the Admin page's way into the training library:
 * one card with what's in it ("68 exercises · 4 workouts · 1 program").
 */

import React, { useEffect, useState } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import { plural } from '@/utils/training';

export default function TrainingLibraryCard({ onOpen, refreshKey = 0 }: { onOpen: () => void; refreshKey?: number }) {
  const [counts, setCounts] = useState<{ exercises: number; workouts: number; programs: number } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    db.training
      .libraryCounts()
      .then((c) => live && setCounts(c))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [refreshKey]);

  return (
    <button
      onClick={onOpen}
      className="w-full text-left bg-paper-raised rounded-card border border-line shadow-card px-6 py-5 flex items-center justify-between gap-4 hover:bg-paper-inset active:bg-paper-deep transition duration-150"
    >
      <div className="min-w-0">
        <h2 className="text-sm font-semibold tracking-tight text-ink">Training library</h2>
        {counts ? (
          <p className="text-xs text-ink-muted mt-0.5 tabular-nums">
            {plural(counts.exercises, 'exercise')} · {plural(counts.workouts, 'workout')} · {plural(counts.programs, 'program')}
          </p>
        ) : failed ? (
          <p className="text-xs text-ink-muted mt-0.5">Exercises, workouts and programs</p>
        ) : (
          <Skeleton className="h-3 w-48 mt-1.5" />
        )}
      </div>
      <svg className="w-4 h-4 text-ink-faint shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
      </svg>
    </button>
  );
}
