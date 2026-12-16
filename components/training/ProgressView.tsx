/**
 * ProgressView - Progress, for a client (Train) and for a coach looking at a
 * client (their training page). The same four things for both:
 *   - body weight: the latest weigh-in, its 30-day change and a small line
 *     of the last 90 days. A tap opens the full chart in place (30 days,
 *     90 days or a year; each dot can be tapped).
 *   - "Progress pictures", one row that opens a window of its own
 *   - food: two small heat maps, calories and protein (FoodHeat)
 *   - the exercises, This program | All time: each row the name and a small
 *     line of its last workouts' top sets. A row opens the exercise's page
 *     (the coach gets it as a pop-up).
 * The coach picks which program the exercises cover: any of the client's
 * programs, the current one to start with, or All time.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import ExerciseHistory, { ExerciseHistoryPage } from '@/components/training/ExerciseHistory';
import FoodHeat, { type FoodTargets } from '@/components/training/FoodHeat';
import ProgressPhotosRow from '@/components/training/ProgressPhotos';
import TrendChart from '@/components/training/TrendChart';
import { SelectBox } from '@/components/training/admin/fields';
import { CloseButton, ExerciseDialogFrame } from '@/components/training/admin/ExerciseProgressDialog';
import Button from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { db } from '@/lib/database';
import type { WeightTrend } from '@/lib/db-weight';
import type { ClientProgram, ProgressExercise, TrainingProgress } from '@/types/training';
import { shortSpan } from '@/utils/client-program';
import { addDays, dayShort, isLiveProgram, isTextOnly, trainingErrorMessage } from '@/utils/training';
import { exerciseSummary, programPeriod, sparkValues, type DateWindow, type ExerciseSummary } from '@/utils/training-progress';
import { useWeightUnit } from '@/lib/weight-unit';
import { changeInDays, changeOver, chartPoints, formatKg, weightWords, windowed } from '@/utils/weight';

interface ProgressViewProps {
  userId: string;
  today: string;
  /** Change to reload (after a workout is finished) */
  refreshKey?: number;
  /** The client's own Progress, or a coach looking at a client */
  who?: 'client' | 'coach';
  /** Coach: the client's food targets, for the food heat maps */
  foodTargets?: FoodTargets | null;
}

type Filter = 'program' | 'all';

/** The small line on the weight card: the last 90 days of weigh-ins */
const MINI_DAYS = 90;
const ALL_TIME = 'all';

/** Weigh-ins reach back 400 days, so the change before an old last one is right too */
const WEIGHT_DAYS = 400;

/** The client's weigh-ins: their latest ever, and the last 400 days */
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

export default function ProgressView({ userId, today, refreshKey = 0, who = 'client', foodTargets }: ProgressViewProps) {
  const [data, setData] = useState<TrainingProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null until the switch is touched: then "This program" when it has anything
  const [filter, setFilter] = useState<Filter | null>(null);
  const [open, setOpen] = useState<{ exercise: ProgressExercise; period: DateWindow } | null>(null);
  const weight = useBodyWeight(userId, today, refreshKey);
  const request = useRef(0);
  // The coach's picker: the client's programs that have started, latest first
  const [programs, setPrograms] = useState<ClientProgram[]>([]);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    if (who !== 'coach') return;
    let live = true;
    // Without the list the picker still offers the current program and All time
    db.training
      .listClientPrograms(userId)
      .then((list) => live && setPrograms(list.filter((p) => isLiveProgram(p) && p.start_date <= today)))
      .catch((err) => console.error('[Progress] Programs failed:', err));
    return () => {
      live = false;
    };
  }, [who, userId, today, refreshKey]);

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

  const currentPeriod = useMemo(() => (data ? programPeriod(data) : null), [data]);
  const currentId = data?.current_program?.id ?? null;
  // The coach's choice: a program's id or All time; the current program until they pick
  const choice = who === 'coach' ? picked ?? currentId ?? ALL_TIME : null;
  const chosenProgram = choice && choice !== ALL_TIME && choice !== currentId ? programs.find((p) => p.id === choice) ?? null : null;
  // An earlier program is its dates; the current one also keeps to its own exercises
  const period = useMemo<DateWindow>(
    () => (chosenProgram ? { from: chosenProgram.start_date, to: chosenProgram.end_date } : currentPeriod),
    [chosenProgram, currentPeriod]
  );

  // Every exercise with a workout in the view, latest first
  const lists = useMemo(() => {
    const empty = { program: [] as Row[], all: [] as Row[] };
    if (!data) return empty;
    const programIds = new Set(data.program_exercise_ids);
    const rows = (inProgram: boolean): Row[] =>
      data.exercises
        // A walk is ticked, not measured, so it has no top set to chart
        .filter((e) => !isTextOnly(e))
        .filter((e) => !inProgram || chosenProgram !== null || programIds.has(e.exercise_id))
        .map((exercise) => ({ exercise, summary: exerciseSummary(exercise, inProgram ? period : null) }))
        .filter((r): r is Row => r.summary !== null)
        .sort((a, b) => (a.summary.latest.session.date < b.summary.latest.session.date ? 1 : -1));
    return { program: period ? rows(true) : [], all: rows(false) };
  }, [data, period, chosenProgram]);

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

  const hasProgramView = currentPeriod !== null && data.program_exercise_ids.length > 0;
  const view: Filter =
    who === 'coach'
      ? choice !== ALL_TIME && period
        ? 'program'
        : 'all'
      : !hasProgramView
        ? 'all'
        : filter ?? (lists.program.length > 0 ? 'program' : 'all');
  // The picker's programs: the list, and the current one even if the list didn't load
  const options = [
    ...(data.current_program && !programs.some((p) => p.id === currentId)
      ? [{ id: data.current_program.id, name: data.current_program.name, start_date: data.current_program.start_date, end_date: data.current_program.end_date }]
      : []),
    ...programs,
  ];
  const rows = view === 'program' ? lists.program : lists.all;
  const nothingYet = lists.all.length === 0;

  return (
    // A phone-sized column: on the coach's wide page it keeps rows readable
    <div className={`space-y-5 animate-fade-in ${who === 'coach' ? 'max-w-2xl' : ''}`}>
      <WeightCard weight={weight} today={today} />

      <ProgressPhotosRow userId={userId} today={today} who={who} />

      <FoodHeat userId={userId} today={today} who={who} targets={foodTargets} refreshKey={refreshKey} />

      <section>
        <div className="flex items-center justify-between gap-3 mx-0.5 mb-2 min-h-[28px]">
          <h3 className="text-[13px] font-semibold text-ink">Exercises</h3>
          {who === 'coach' && options.length > 0 && (
            <div style={{ width: 370, maxWidth: '78%' }}>
              <SelectBox
                value={choice ?? ALL_TIME}
                onChange={(e) => setPicked(e.target.value)}
                aria-label="Which program the exercises cover"
              >
                {options.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {shortSpan(p.start_date, p.end_date)}
                  </option>
                ))}
                <option value={ALL_TIME}>All time</option>
              </SelectBox>
            </div>
          )}
          {who === 'client' && hasProgramView && !nothingYet && (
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
            <p className="text-sm font-medium text-ink">
              {nothingYet ? 'No workouts yet' : chosenProgram ? 'Nothing logged in this program' : 'Nothing logged in this program yet'}
            </p>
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
            {rows.map(({ exercise, summary }) => (
              <button
                key={exercise.exercise_id}
                type="button"
                onClick={() => setOpen({ exercise, period: view === 'program' ? period : null })}
                className="w-full flex items-center gap-4 min-h-[52px] px-4 py-2 text-left hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
              >
                <span className="flex-1 min-w-0 text-sm font-medium text-ink break-words">{exercise.name}</span>
                <Sparkline values={sparkValues(exercise, summary)} />
              </button>
            ))}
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

const SPARK = { width: 96, height: 28, pad: 3 };

/**
 * The last few workouts' top sets as one small line, so a list can be
 * skimmed. The dot is the latest; a lone workout is the dot on its own.
 */
function Sparkline({ values }: { values: number[] }) {
  if (values.length === 0) return <span aria-hidden className="shrink-0" style={{ width: SPARK.width }} />;
  if (values.length === 1) {
    return (
      <svg width={SPARK.width} height={SPARK.height} viewBox={`0 0 ${SPARK.width} ${SPARK.height}`} className="shrink-0 text-ink" role="img" aria-label="One workout so far">
        <circle cx={SPARK.width - SPARK.pad} cy={SPARK.height / 2} r={2.5} fill="currentColor" />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const x = (i: number) => SPARK.pad + (i * (SPARK.width - SPARK.pad * 2)) / (values.length - 1);
  // A flat run sits on the middle line
  const y = (v: number) => (span === 0 ? SPARK.height / 2 : SPARK.height - SPARK.pad - ((v - min) / span) * (SPARK.height - SPARK.pad * 2));
  const points = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const last = values.length - 1;
  const trend = values[last] > values[0] ? 'up' : values[last] < values[0] ? 'down' : 'level';
  return (
    <svg
      width={SPARK.width}
      height={SPARK.height}
      viewBox={`0 0 ${SPARK.width} ${SPARK.height}`}
      className="shrink-0 text-ink-muted"
      role="img"
      aria-label={`Last ${values.length} workouts, ${trend}`}
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(last)} cy={y(values[last])} r={2.5} className="text-ink" fill="currentColor" />
    </svg>
  );
}

type WeightRange = '30' | '90' | '365';

const RANGE_WORDS: Record<WeightRange, string> = { '30': 'the last 30 days', '90': 'the last 90 days', '365': 'the last year' };

/**
 * Body weight: the latest weigh-in, its 30-day change and a small line of
 * the last 90 days. A tap opens the full chart underneath; another closes it.
 */
function WeightCard({ weight, today }: { weight: ReturnType<typeof useBodyWeight>; today: string }) {
  const unit = useWeightUnit();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<WeightRange>('90');

  if (!weight.loaded) {
    return (
      <Card className="flex items-center gap-4 px-4 py-3.5" aria-busy="true" aria-label="Loading body weight">
        <div className="flex-1">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-[18px] w-16 mt-[7px]" />
          <Skeleton className="h-[11px] w-32 mt-[6px]" />
        </div>
        <Skeleton className="h-9 w-[120px]" />
      </Card>
    );
  }

  if (weight.failed) {
    return (
      <Card className="px-4 py-3.5">
        <div className="text-xs text-ink-muted">Body weight</div>
        <p className="text-xs text-danger mt-1.5" role="alert">
          Weigh-ins didn't load.{' '}
          <button type="button" onClick={weight.reload} className="font-medium underline underline-offset-2 hover:text-ink">
            Try again
          </button>
        </p>
      </Card>
    );
  }

  const trend = weight.trend;
  if (!trend) {
    return (
      <Card className="px-4 py-3.5">
        <div className="text-xs text-ink-muted">Body weight</div>
        <div className="text-sm text-ink mt-1">No weigh-ins yet</div>
      </Card>
    );
  }

  const change = changeOver(windowed(trend.points, trend.latest.date, 30), 30);
  const mini = windowed(trend.points, today, MINI_DAYS);
  const shown = windowed(trend.points, today, Number(range));

  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={open ? 'Body weight, close the chart' : 'Body weight, open the chart'}
        className="w-full flex items-center gap-4 px-4 py-3.5 text-left hover:bg-paper-inset active:bg-paper-deep transition-colors duration-150"
      >
        <span className="flex-1 min-w-0">
          <span className="block text-xs text-ink-muted">Body weight</span>
          <span className="block text-[18px] leading-[22px] font-semibold tracking-[-0.01em] tabular-nums text-ink mt-[3px]">
            {weightWords(trend.latest.kg, unit)}
          </span>
          <span className="block text-[11px] leading-[15px] text-ink-muted tabular-nums mt-px">
            {change ? changeInDays(change, 30, unit) : `on ${dayShort(trend.latest.date)}`}
          </span>
        </span>
        {open ? (
          <span className="text-xs font-medium text-ink-soft shrink-0">Close</span>
        ) : (
          mini.length > 0 && <TrendChart points={chartPoints(mini, unit)} compact byDate tone="ink" height={36} width={120} />
        )}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-1 animate-fade-in">
          <div className="flex justify-end mb-3">
            <SegmentedControl
              options={[
                { value: '30', label: '30 days' },
                { value: '90', label: '90 days' },
                { value: '365', label: 'Year' },
              ]}
              value={range}
              onChange={(v) => setRange(v as WeightRange)}
            />
          </div>
          {shown.length >= 2 ? (
            // Keyed by its range, so the chosen dot starts on the latest weigh-in
            <TrendChart key={range} points={chartPoints(shown, unit)} byDate height={150} unit={unit} formatValue={formatKg} />
          ) : (
            <p className="text-xs text-ink-muted py-6 text-center">
              {shown.length === 1 ? `One weigh-in in ${RANGE_WORDS[range]}.` : `No weigh-ins in ${RANGE_WORDS[range]}.`}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

function ProgressSkeleton({ narrow }: { narrow: boolean }) {
  return (
    <div className={`space-y-5 ${narrow ? 'max-w-2xl' : ''}`} aria-busy="true" aria-label="Loading progress">
      <div className="bg-paper-raised border border-line rounded-card flex items-center gap-4 px-4 py-3.5">
        <div className="flex-1">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-[18px] w-16 mt-[7px]" />
          <Skeleton className="h-[11px] w-32 mt-[6px]" />
        </div>
        <Skeleton className="h-9 w-[120px]" />
      </div>
      <div>
        <Skeleton className="h-3.5 w-20 mb-2 mx-0.5" />
        <div className="bg-paper-raised border border-line rounded-card divide-y divide-line-divider">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="min-h-[52px] flex items-center gap-4 px-4">
              <Skeleton className="h-3.5 w-36" />
              <span className="flex-1" />
              <Skeleton className="h-5 w-24" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
