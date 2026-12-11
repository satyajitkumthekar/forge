/**
 * ProgressView - Progress, for a client (Train) and for a coach looking at a
 * client (their training page):
 *   - one card with six numbers: workouts done, this month, on plan, streak,
 *     new bests this month (worked out here) and body weight (latest
 *     weigh-in and its 30-day change)
 *   - habits over the last 4 weeks ("22 of 28 days"), hidden when there are none
 *   - the exercises, This program | All time: each row the last day, the
 *     change ("↑ 7.5 kg", "same as at the start") and the top set. A row
 *     opens the exercise's page (the coach gets it as a pop-up).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import ExerciseHistory, { ExerciseHistoryPage } from '@/components/training/ExerciseHistory';
import { CloseButton, ExerciseDialogFrame } from '@/components/training/admin/ExerciseProgressDialog';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import type { WeightTrend } from '@/lib/db-weight';
import type { ProgressExercise, TrainingProgress } from '@/types/training';
import { addDays, dayShort, relativeDay, trainingErrorMessage } from '@/utils/training';
import {
  changeLabel,
  exerciseSummary,
  habitCountLabel,
  newBestsThisMonth,
  programPeriod,
  setShort,
  trainingTiles,
  type DateWindow,
  type ExerciseSummary,
  type StatTile,
} from '@/utils/training-progress';
import { changeInDays, changeOver, formatKg, windowed } from '@/utils/weight';

interface ProgressViewProps {
  userId: string;
  today: string;
  /** Change to reload (after a workout is finished) */
  refreshKey?: number;
  /** The client's own Progress, or a coach looking at a client */
  who?: 'client' | 'coach';
}

type Filter = 'program' | 'all';

/** Weigh-ins reach back 400 days, so the change before an old last one is right too */
const WEIGHT_DAYS = 400;

/** The client's weigh-ins: their latest and the 30 days before it */
function useBodyWeight(userId: string, today: string, refreshKey: number) {
  const [state, setState] = useState<{ trend: WeightTrend | null; loaded: boolean; failed: boolean }>({
    trend: null,
    loaded: false,
    failed: false,
  });
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setState((s) => ({ ...s, failed: false, loaded: s.loaded && !s.failed }));
    try {
      const trends = await db.weight.trends([userId], addDays(today, -WEIGHT_DAYS));
      if (id === request.current) setState({ trend: trends.get(userId) ?? null, loaded: true, failed: false });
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

export default function ProgressView({ userId, today, refreshKey = 0, who = 'client' }: ProgressViewProps) {
  const [data, setData] = useState<TrainingProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null until the switch is touched: then "This program" when it has anything
  const [filter, setFilter] = useState<Filter | null>(null);
  const [open, setOpen] = useState<{ exercise: ProgressExercise; period: DateWindow } | null>(null);
  const weight = useBodyWeight(userId, today, refreshKey);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setError(null);
    try {
      const progress = await db.training.progress(userId, today);
      if (id === request.current) setData(progress);
    } catch (err) {
      console.error('[Progress] Load failed:', err);
      if (id === request.current) setError(trainingErrorMessage(err, "Couldn't load progress."));
    }
  }, [userId, today]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const period = useMemo(() => (data ? programPeriod(data) : null), [data]);

  // Every exercise with a workout in the view, latest first
  const lists = useMemo(() => {
    const empty = { program: [] as Row[], all: [] as Row[] };
    if (!data) return empty;
    const programIds = new Set(data.program_exercise_ids);
    const rows = (inProgram: boolean): Row[] =>
      data.exercises
        .filter((e) => !inProgram || programIds.has(e.exercise_id))
        .map((exercise) => ({ exercise, summary: exerciseSummary(exercise, inProgram ? period : null) }))
        .filter((r): r is Row => r.summary !== null)
        .sort((a, b) => (a.summary.latest.session.date < b.summary.latest.session.date ? 1 : -1));
    return { program: period ? rows(true) : [], all: rows(false) };
  }, [data, period]);

  const newBests = useMemo(() => (data ? newBestsThisMonth(data.exercises, today) : 0), [data, today]);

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

  const hasProgramView = period !== null && data.program_exercise_ids.length > 0;
  const view: Filter = !hasProgramView ? 'all' : filter ?? (lists.program.length > 0 ? 'program' : 'all');
  const rows = view === 'program' ? lists.program : lists.all;
  const tiles = trainingTiles(data.stats, newBests, today);
  const habits = data.stats?.habits ?? [];
  const nothingYet = lists.all.length === 0;

  return (
    // A phone-sized column: on the coach's wide page it keeps rows readable
    <div className={`space-y-5 animate-fade-in ${who === 'coach' ? 'max-w-2xl' : ''}`}>
      <Card className="grid grid-cols-2 overflow-hidden">
        {tiles.map((tile, i) => (
          <Tile key={tile.label} tile={tile} index={i} />
        ))}
        <WeightTile index={5} weight={weight} />
      </Card>

      {habits.length > 0 && (
        <section>
          <div className="flex items-baseline justify-between gap-3 mx-0.5 mb-2">
            <h3 className="text-[13px] font-semibold text-ink">Habits</h3>
            <span className="text-xs text-ink-muted">Last 4 weeks</span>
          </div>
          <Card className="divide-y divide-line-divider">
            {habits.map((habit) => (
              <div key={habit.name} className="flex items-center gap-3 min-h-[46px] px-4 py-2">
                <span className="flex-1 min-w-0 text-sm text-ink break-words">{habit.name}</span>
                <span className="text-[13px] text-ink-soft tabular-nums whitespace-nowrap">{habitCountLabel(habit.done, habit.due)}</span>
              </div>
            ))}
          </Card>
        </section>
      )}

      <section>
        <div className="flex items-center justify-between gap-3 mx-0.5 mb-2 min-h-[28px]">
          <h3 className="text-[13px] font-semibold text-ink">Exercises</h3>
          {hasProgramView && !nothingYet && (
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

        {rows.length === 0 ? (
          <Card className="px-4 py-8 text-center">
            <p className="text-sm font-medium text-ink">{nothingYet ? 'No workouts yet' : 'Nothing logged in this program yet'}</p>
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
            {rows.map(({ exercise, summary }) => {
              const change = changeLabel(summary, view === 'program');
              const when = relativeDay(summary.latest.session.date, today);
              return (
                <button
                  key={exercise.exercise_id}
                  type="button"
                  onClick={() => setOpen({ exercise, period: view === 'program' ? period : null })}
                  className="w-full flex items-center gap-2.5 min-h-[56px] pl-4 pr-2.5 py-2 text-left hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
                >
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-ink break-words">{exercise.name}</span>
                    <span className="block text-xs text-ink-muted mt-px">
                      {/* The weekday names are for days ahead; a past day reads as its date */}
                      {when === 'Today' || when === 'Yesterday' ? when : dayShort(summary.latest.session.date)}
                      {change ? ` · ${change}` : ''}
                    </span>
                  </span>
                  <span className="text-sm font-medium text-ink tabular-nums whitespace-nowrap">
                    {setShort(exercise.kind, summary.latest.top)}
                  </span>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="text-ink-faint shrink-0" aria-hidden>
                    <path d="M9 18l6-6-6-6" />
                  </svg>
                </button>
              );
            })}
          </Card>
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

/** Hairlines between the six numbers: down the middle, and under the first two rows */
const tileEdges = (index: number) =>
  `${index % 2 === 0 ? 'border-r' : ''} ${index < 4 ? 'border-b' : ''} border-line-divider`;

function Tile({ tile, index }: { tile: StatTile; index: number }) {
  return (
    <div className={`min-w-0 px-3.5 pt-[13px] pb-3 ${tileEdges(index)}`}>
      <div className="text-xs text-ink-muted">{tile.label}</div>
      <div className="text-[18px] leading-[22px] font-semibold tracking-[-0.01em] tabular-nums text-ink mt-[3px]">{tile.value}</div>
      <div className="text-[11px] leading-[15px] text-ink-muted mt-px">{tile.sub}</div>
    </div>
  );
}

function WeightTile({ index, weight }: { index: number; weight: ReturnType<typeof useBodyWeight> }) {
  const edges = `min-w-0 px-3.5 pt-[13px] pb-3 ${tileEdges(index)}`;
  if (!weight.loaded) {
    return (
      <div className={edges} aria-busy="true">
        <div className="text-xs text-ink-muted">Body weight</div>
        <Skeleton className="h-[18px] w-16 mt-[5px]" />
        <Skeleton className="h-[11px] w-24 mt-[5px]" />
      </div>
    );
  }
  if (weight.failed) {
    return (
      <div className={edges}>
        <div className="text-xs text-ink-muted">Body weight</div>
        <div className="text-[18px] leading-[22px] font-semibold text-ink mt-[3px]">–</div>
        <button
          type="button"
          onClick={weight.reload}
          className="text-[11px] leading-[15px] text-danger mt-px text-left underline underline-offset-2 decoration-danger/40 hover:decoration-danger"
        >
          Couldn't load. Try again
        </button>
      </div>
    );
  }
  const trend = weight.trend;
  if (!trend) {
    return <Tile tile={{ label: 'Body weight', value: '–', sub: 'no weigh-ins yet' }} index={index} />;
  }
  const change = changeOver(windowed(trend.points, trend.latest.date, 30), 30);
  return (
    <Tile
      tile={{
        label: 'Body weight',
        value: `${formatKg(trend.latest.kg)} kg`,
        sub: change ? changeInDays(change, 30) : `on ${dayShort(trend.latest.date)}`,
      }}
      index={index}
    />
  );
}

function ProgressSkeleton({ narrow }: { narrow: boolean }) {
  return (
    <div className={`space-y-5 ${narrow ? 'max-w-2xl' : ''}`} aria-busy="true" aria-label="Loading progress">
      <div className="bg-paper-raised border border-line rounded-card grid grid-cols-2 overflow-hidden">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={`px-3.5 pt-[13px] pb-3 ${tileEdges(i)}`}>
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-[18px] w-14 mt-[5px]" />
            <Skeleton className="h-[11px] w-24 mt-[5px]" />
          </div>
        ))}
      </div>
      <div>
        <Skeleton className="h-3.5 w-20 mb-2 mx-0.5" />
        <div className="bg-paper-raised border border-line rounded-card divide-y divide-line-divider">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="min-h-[56px] flex items-center gap-3 px-4">
              <div className="flex-1">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-3 w-24 mt-1.5" />
              </div>
              <Skeleton className="h-3.5 w-14" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
