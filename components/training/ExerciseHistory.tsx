/**
 * ExerciseHistory - one exercise, workout after workout:
 *   - the latest top set ("100 kg × 5") and how it moved ("↑ 7.5 kg this
 *     program · best ever")
 *   - a line of the top weight, one dot per workout; tapping a dot scrolls
 *     to that workout's row and shades it
 *   - "Every workout": one row per workout, newest first, Set 1 to Set N
 *     side by side. The top set is darker, and orange when it was a new best
 *     at the time. Reps-only exercises show reps, timed ones the time. More
 *     sets than fit scroll sideways, the dates staying put.
 *
 * Two homes, one look: the client's exercise page (ExerciseHistoryPage,
 * full screen from Progress, with a back arrow) and the coach's pop-up
 * (ExerciseProgressDialog, with Close). `period` is the current program's
 * days for "this program", or null for all time.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Portal from '@/components/training/Portal';
import TrendChart from '@/components/training/TrendChart';
import { db } from '@/lib/database';
import { useWeightUnit } from '@/lib/weight-unit';
import type { ProgressExercise } from '@/types/training';
import {
  dayLabel,
  dayMonthLabel,
  exerciseNote,
  exerciseSummary,
  secondsText,
  setCell,
  setLong,
  setShort,
  setTable,
  weightValue,
  type DateWindow,
} from '@/utils/training-progress';

interface ExerciseHistoryProps {
  exercise: ProgressExercise;
  /** The current program's days ("this program"), or null for all time */
  period: DateWindow;
  today: string;
  /** page: on the eggshell page; dialog: inside the cream pop-up */
  surface: 'page' | 'dialog';
  /** Before the title: the page's back arrow */
  leading?: React.ReactNode;
  /** After the title: the pop-up's Close */
  trailing?: React.ReactNode;
}

// The workouts table: a date column, then one column per set. Five sets
// fit a phone; more scroll sideways.
const TABLE = {
  page: { date: 92, set: 53, header: 'h-[34px]', row: 'h-11' },
  dialog: { date: 110, set: 60, header: 'h-8', row: 'h-[38px]' },
} as const;

/** Space the sticky title takes, so a row scrolled to never hides under it */
const TITLE_SPACE = 76;

// Equipment isn't part of the progress data: one small read per exercise,
// kept for the session. Only the subtitle uses it, so a failed read just
// leaves it out.
const equipmentCache = new Map<string, string | null>();

function useEquipment(exerciseId: string): string | null {
  const [equipment, setEquipment] = useState<string | null>(() => equipmentCache.get(exerciseId) ?? null);
  useEffect(() => {
    if (equipmentCache.has(exerciseId)) {
      setEquipment(equipmentCache.get(exerciseId) ?? null);
      return;
    }
    let live = true;
    db.training
      .exerciseNotes([exerciseId])
      .then((rows) => {
        const value = rows[0]?.equipment ?? null;
        equipmentCache.set(exerciseId, value);
        if (live) setEquipment(value);
      })
      .catch(() => {
        // The subtitle goes without it
      });
    return () => {
      live = false;
    };
  }, [exerciseId]);
  return equipment;
}

const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** The title row, shared by the page, the pop-up and their loading states */
export function ExerciseHistoryHeader({
  title,
  subtitle,
  surface,
  leading,
  trailing,
}: {
  title: string;
  subtitle?: string | null;
  surface: 'page' | 'dialog';
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}) {
  return (
    <div
      className={`sticky top-0 z-10 flex items-start gap-0.5 ${
        surface === 'page' ? 'bg-paper px-1 pb-2' : 'bg-paper-raised pl-6 pr-4 pt-4 pb-1'
      }`}
      style={surface === 'page' ? { paddingTop: 'max(8px, env(safe-area-inset-top, 0px))' } : undefined}
    >
      {leading}
      <div className={`min-w-0 flex-1 ${surface === 'page' ? 'py-[3px]' : 'pt-1.5'}`}>
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink break-words">{title}</h2>
        {subtitle ? (
          <div className={`${surface === 'page' ? 'text-xs' : 'text-[13px]'} text-ink-muted mt-px animate-fade-in`}>{subtitle}</div>
        ) : (
          <div className={`${surface === 'page' ? 'h-4' : 'h-[18px]'}`} aria-hidden />
        )}
      </div>
      {trailing}
    </div>
  );
}

export default function ExerciseHistory({ exercise, period, today, surface, leading, trailing }: ExerciseHistoryProps) {
  const unit = useWeightUnit();
  const summary = useMemo(() => exerciseSummary(exercise, period), [exercise, period]);
  const table = useMemo(() => setTable(exercise, period), [exercise, period]);
  const equipment = useEquipment(exercise.exercise_id);
  const [chosen, setChosen] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLDivElement>());

  const kind = exercise.kind;
  // The line draws workouts in one unit: a bodyweight day among weighted ones stays in the table only
  const charted = useMemo(
    () => (summary ? summary.workouts.filter((w) => w.unit === summary.unit) : []),
    [summary]
  );
  const points = useMemo(
    () =>
      charted.map((w) => ({
        date: w.session.date,
        // A weight is drawn in the unit on screen; reps and seconds as they are
        value: w.unit === 'kg' ? weightValue(w.value, unit) : w.value,
        label: setShort(kind, w.top, unit),
      })),
    [charted, kind, unit]
  );

  const latestId = summary?.latest.session.session_id ?? null;
  const activeId = chosen ?? latestId;
  const chartIndex = charted.findIndex((w) => w.session.session_id === activeId);

  const pick = (index: number) => {
    const id = charted[index]?.session.session_id;
    if (!id) return;
    setChosen(id);
    rows.current.get(id)?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  };

  const subtitle = [
    exercise.body_part,
    equipment && equipment !== 'Other' ? equipment : null,
    period ? 'this program' : 'all time',
  ]
    .filter(Boolean)
    .join(' · ');

  const header = (
    <ExerciseHistoryHeader title={exercise.name} subtitle={subtitle} surface={surface} leading={leading} trailing={trailing} />
  );
  const body = surface === 'page' ? 'px-4 pt-4 pb-10' : 'px-6 pt-4 pb-6';

  if (!summary) {
    return (
      <div>
        {header}
        <div className={`${body} text-center`}>
          <p className="text-sm font-medium text-ink pt-6">No sets logged yet</p>
          <p className="text-xs text-ink-muted mt-1">Numbers show up here once a set is ticked.</p>
        </div>
      </div>
    );
  }

  const latest = summary.latest;
  const what = kind === 'weight_reps' && summary.unit === 'kg' ? 'Top weight' : kind === 'time' ? 'Longest hold' : 'Most reps';
  const chartLabel =
    points.length > 1
      ? `${what} each workout, from ${points[0].label} on ${dayMonthLabel(points[0].date, today)} to ${
          points[points.length - 1].label
        } on ${dayMonthLabel(points[points.length - 1].date, today)}`
      : undefined;
  const size = TABLE[surface];
  const columns = `${size.date}px repeat(${table.columns}, minmax(${size.set}px, 1fr))`;
  const minWidth = size.date + table.columns * size.set;

  return (
    <div>
      {header}
      <div className={`${body} animate-fade-in`}>
        <div className="text-xs text-ink-muted">Top set, {dayLabel(latest.session.date, today)}</div>
        <div className={`text-2xl font-semibold tracking-[-0.02em] tabular-nums mt-0.5 ${latest.newBest ? 'text-clay-text' : 'text-ink'}`}>
          {setLong(kind, latest.top, unit)}
        </div>
        <div className="text-xs text-ink-soft mt-0.5">{exerciseNote(summary, kind, period !== null, today, unit)}</div>

        {points.length > 1 && (
          <div className="mt-3.5">
            <TrendChart
              grid
              points={points}
              integer={summary.unit !== 'kg'}
              surface={surface === 'page' ? 'paper' : 'raised'}
              selected={chartIndex >= 0 ? chartIndex : points.length - 1}
              onSelect={pick}
              formatValue={summary.unit === 's' ? secondsText : String}
              label={chartLabel}
              today={today}
            />
          </div>
        )}

        <h3 className={`text-[13px] font-semibold text-ink ${surface === 'page' ? 'mt-[22px] mx-0.5' : 'mt-4'} mb-2`}>Every workout</h3>
        <div
          className={`overflow-hidden border border-line ${
            surface === 'page' ? 'bg-paper-raised rounded-card' : 'rounded-[14px]'
          }`}
        >
          <div className="overflow-x-auto overscroll-x-contain">
            <div style={{ minWidth }} role="table" aria-label={`${exercise.name}, every workout`}>
              <div
                role="row"
                className={`grid items-center ${size.header} text-[11px] text-ink-muted border-b border-line bg-paper-raised`}
                style={{ gridTemplateColumns: columns }}
              >
                <span role="columnheader" className="sticky left-0 z-[1] h-full flex items-center bg-inherit pl-5">
                  Workout
                </span>
                {Array.from({ length: table.columns }, (_, i) => (
                  <span key={i} role="columnheader">
                    Set {i + 1}
                  </span>
                ))}
              </div>
              {table.rows.map((row, i) => (
                <div
                  key={row.sessionId}
                  ref={(el) => {
                    if (el) rows.current.set(row.sessionId, el);
                    else rows.current.delete(row.sessionId);
                  }}
                  role="row"
                  aria-current={row.sessionId === activeId ? 'true' : undefined}
                  className={`grid items-center ${size.row} tabular-nums transition-colors duration-200 ${
                    i > 0 ? 'border-t border-line-divider' : ''
                  } ${row.sessionId === activeId ? 'bg-paper' : 'bg-paper-raised'}`}
                  style={{ gridTemplateColumns: columns, scrollMarginTop: TITLE_SPACE, scrollMarginBottom: 16 }}
                >
                  <span
                    role="rowheader"
                    className="sticky left-0 z-[1] h-full flex items-center bg-inherit pl-5 text-[13px] text-ink whitespace-nowrap"
                    title={row.workout}
                  >
                    {dayLabel(row.date, today)}
                  </span>
                  {row.cells.map((cell, c) => {
                    if (!cell) {
                      return (
                        <span key={c} role="cell" className="text-[13px] text-ink-faint" aria-label="No set">
                          –
                        </span>
                      );
                    }
                    const { main, rest } = setCell(kind, cell, unit);
                    const pb = row.newBest && c === row.top;
                    return (
                      <span key={c} role="cell" className="text-[13px] whitespace-nowrap">
                        <span className={pb ? 'font-semibold text-clay-text' : c === row.top ? 'font-semibold text-ink' : 'text-ink-soft'}>{main}</span>
                        {rest && <span className={`text-xs ${pb ? 'font-semibold text-clay-text' : 'text-ink-muted'}`}>{rest}</span>}
                        {pb && <span className="sr-only"> new PB</span>}
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
        {table.rows.some((r) => r.newBest) && (
          <div className={`mt-2.5 text-xs text-ink-muted ${surface === 'page' ? 'mx-0.5' : ''}`}>
            <span className="font-semibold text-clay-text">Orange</span> is a new PB
          </div>
        )}
      </div>
    </div>
  );
}

/** The client's exercise page: full screen over Train, a back arrow to Progress */
export function ExerciseHistoryPage({
  exercise,
  period,
  today,
  onClose,
}: {
  exercise: ProgressExercise;
  period: DateWindow;
  today: string;
  onClose: () => void;
}) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[65] bg-paper overflow-y-auto overscroll-contain animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-label={exercise.name}
      >
        <div className="max-w-lg mx-auto">
          <ExerciseHistory
            exercise={exercise}
            period={period}
            today={today}
            surface="page"
            leading={
              <button
                type="button"
                onClick={onClose}
                className="w-11 h-11 shrink-0 flex items-center justify-center rounded-full text-ink hover:bg-paper-inset active:bg-paper-deep outline-none focus-visible:ring-1 focus-visible:ring-ink-muted transition-colors duration-150"
                aria-label="Back to Progress"
                autoFocus
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
            }
          />
        </div>
      </div>
    </Portal>
  );
}
