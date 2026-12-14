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
 * The coach also gets the body weight chart on top (the last 90 days), and
 * picks which program the exercises cover: any of the client's programs,
 * the current one to start with, or All time.
 * "Progress pictures" is one row that opens a window of its own.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import ExerciseHistory, { ExerciseHistoryPage } from '@/components/training/ExerciseHistory';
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
import { addDays, dayShort, isLiveProgram, isTextOnly, relativeDay, trainingErrorMessage } from '@/utils/training';
import {
  changeLabel,
  exerciseSummary,
  habitCountLabel,
  programPeriod,
  setShort,
  sparkValues,
  trainingTiles,
  type DateWindow,
  type ExerciseSummary,
  type StatTile,
} from '@/utils/training-progress';
import { useWeightUnit } from '@/lib/weight-unit';
import { changeInDays, changeOver, chartPoints, formatKg, weightWords, windowed } from '@/utils/weight';

interface ProgressViewProps {
  userId: string;
  today: string;
  /** Change to reload (after a workout is finished) */
  refreshKey?: number;
  /** The client's own Progress, or a coach looking at a client */
  who?: 'client' | 'coach';
}

type Filter = 'program' | 'all';

/** The coach's chart: the last 90 days of weigh-ins */
const CHART_DAYS = 90;
const ALL_TIME = 'all';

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
  const unit = useWeightUnit();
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
  const tiles = trainingTiles(data.stats, today);
  const habits = data.stats?.habits ?? [];
  const nothingYet = lists.all.length === 0;

  return (
    // A phone-sized column: on the coach's wide page it keeps rows readable
    <div className={`space-y-5 animate-fade-in ${who === 'coach' ? 'max-w-2xl' : ''}`}>
      {who === 'coach' && <WeightChart weight={weight} today={today} />}

      <Card className="grid grid-cols-2 overflow-hidden">
        {tiles.map((tile, i) => (
          <Tile key={tile.label} tile={tile} index={i} />
        ))}
        <WeightTile index={3} weight={weight} />
      </Card>

      <ProgressPhotosRow userId={userId} today={today} who={who} />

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
            {rows.map(({ exercise, summary }) => {
              const change = changeLabel(summary, view === 'program', unit);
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
                  {who === 'coach' && <Sparkline values={sparkValues(exercise, summary)} />}
                  <span className="text-sm font-medium text-ink tabular-nums whitespace-nowrap text-right" style={who === 'coach' ? { minWidth: 76 } : undefined}>
                    {setShort(exercise.kind, summary.latest.top, unit)}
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

const SPARK = { width: 84, height: 26, pad: 3 };

/** The last few workouts' top sets as one small line, so a list can be skimmed. The dot is the latest. */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span aria-hidden className="shrink-0" style={{ width: SPARK.width }} />;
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

/** Hairlines between the four numbers: down the middle, and under the first row */
const tileEdges = (index: number) =>
  `${index % 2 === 0 ? 'border-r' : ''} ${index < 2 ? 'border-b' : ''} border-line-divider`;

function Tile({ tile, index }: { tile: StatTile; index: number }) {
  return (
    <div className={`min-w-0 px-3.5 pt-[13px] pb-3 ${tileEdges(index)}`}>
      <div className="text-xs text-ink-muted">{tile.label}</div>
      <div className="text-[18px] leading-[22px] font-semibold tracking-[-0.01em] tabular-nums text-ink mt-[3px]">{tile.value}</div>
      <div className="text-[11px] leading-[15px] text-ink-muted mt-px">{tile.sub}</div>
    </div>
  );
}

/** The coach's body weight card: the latest weigh-in, its 30-day change and the last 90 days as a line */
function WeightChart({ weight, today }: { weight: ReturnType<typeof useBodyWeight>; today: string }) {
  const unit = useWeightUnit();
  const trend = weight.trend;
  const points = trend ? windowed(trend.points, today, CHART_DAYS) : [];
  const change = trend ? changeOver(windowed(trend.points, trend.latest.date, 30), 30) : null;
  return (
    <Card className="p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-ink">Body weight</h3>
        {trend && (
          <span className="text-xs text-ink-muted tabular-nums">{change ? changeInDays(change, 30, unit) : weightWords(trend.latest.kg, unit)}</span>
        )}
      </div>
      {!weight.loaded ? (
        <Skeleton className="h-[110px] w-full mt-3" />
      ) : weight.failed ? (
        <button type="button" onClick={weight.reload} className="mt-2 text-xs text-danger underline underline-offset-2">
          Couldn't load. Try again
        </button>
      ) : points.length >= 2 ? (
        <div className="mt-3">
          <TrendChart points={chartPoints(points, unit)} byDate height={110} unit={unit} formatValue={formatKg} />
        </div>
      ) : (
        <p className="text-xs text-ink-muted mt-2">{trend ? 'One weigh-in in the last 90 days.' : 'No weigh-ins yet.'}</p>
      )}
    </Card>
  );
}

function WeightTile({ index, weight }: { index: number; weight: ReturnType<typeof useBodyWeight> }) {
  const unit = useWeightUnit();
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
        value: weightWords(trend.latest.kg, unit),
        sub: change ? changeInDays(change, 30, unit) : `on ${dayShort(trend.latest.date)}`,
      }}
      index={index}
    />
  );
}

function ProgressSkeleton({ narrow }: { narrow: boolean }) {
  return (
    <div className={`space-y-5 ${narrow ? 'max-w-2xl' : ''}`} aria-busy="true" aria-label="Loading progress">
      <div className="bg-paper-raised border border-line rounded-card grid grid-cols-2 overflow-hidden">
        {Array.from({ length: 4 }, (_, i) => (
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
