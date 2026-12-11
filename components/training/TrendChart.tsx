/**
 * TrendChart - a line of values over time, in three looks.
 *   compact  a small sparkline for list rows and the admin row (no labels).
 *            tone "ink" draws the line in ink instead of grey.
 *   (plain)  dots you can tap, the chosen point's numbers above the line,
 *            and the low and high values on the left. Weigh-ins use it.
 *   grid     an exercise's page: round numbers on the left with a hairline
 *            across for each, the first and last dates underneath, one dot
 *            per workout and the chosen one larger. onSelect tells the page
 *            which dot was tapped (it scrolls to that workout).
 * byDate: points sit at their date (gaps show as gaps), not evenly spaced.
 *
 * The line is SVG stretched to the box (stroke width kept constant); the
 * dots and labels are positioned HTML, so they stay round and sharp at any
 * width.
 */

import React, { useEffect, useState } from 'react';
import { dayShort, type ProgressPoint } from '@/utils/training';
import { dayMonthLabel, niceTicks } from '@/utils/training-progress';

interface TrendChartProps {
  points: ProgressPoint[];
  compact?: boolean;
  height?: number;
  /** Unit after the low/high labels: "kg", "reps" or "s" */
  unit?: string;
  /** Space the points by their dates instead of evenly */
  byDate?: boolean;
  /** Compact only: width in px (default 72) */
  width?: number;
  /** Compact only: the line in grey (default) or ink */
  tone?: 'muted' | 'ink';
  /** Compact only: a dot on the latest point (default on) */
  dot?: boolean;
  /** How the value labels read (weights: always one decimal) */
  formatValue?: (n: number) => string;
  /** The exercise page's look: round numbers with hairlines, dates below */
  grid?: boolean;
  /** Grid only: the values are whole numbers (reps, seconds), so no halves */
  integer?: boolean;
  /** Grid only: what the chart sits on, for the ring around each dot */
  surface?: 'paper' | 'raised';
  /** Grid only: the chosen point (controlled); defaults to the latest */
  selected?: number;
  /** A dot was tapped */
  onSelect?: (index: number) => void;
  /** Grid only: what the chart shows, for screen readers */
  label?: string;
  /** Grid only: today, so a date from another year shows its year */
  today?: string;
}

const PAD_Y = 0.12;

const dayMs = (ymd: string): number => {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

function layout(points: ProgressPoint[], byDate: boolean) {
  const values = points.map((p) => p.value);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  const t0 = dayMs(points[0].date);
  const t1 = dayMs(points[points.length - 1].date);
  const spread = byDate && t1 > t0;
  return points.map((p, i) => ({
    x: points.length === 1 ? 50 : spread ? ((dayMs(p.date) - t0) / (t1 - t0)) * 100 : (i / (points.length - 1)) * 100,
    y: (1 - PAD_Y) * 100 - ((p.value - min) / span) * (1 - 2 * PAD_Y) * 100,
  }));
}

export default function TrendChart({
  points,
  compact = false,
  height,
  unit,
  byDate = false,
  width = 72,
  tone = 'muted',
  dot = true,
  formatValue = String,
  grid = false,
  integer = false,
  surface = 'paper',
  selected: selectedProp,
  onSelect,
  label,
  today,
}: TrendChartProps) {
  const [own, setOwn] = useState(points.length - 1);
  useEffect(() => setOwn(points.length - 1), [points.length]);
  const selected = selectedProp ?? own;
  const choose = (i: number) => {
    setOwn(i);
    onSelect?.(i);
  };

  if (points.length === 0) return null;

  if (grid) {
    return (
      <GridChart
        points={points}
        height={height ?? 124}
        byDate={byDate}
        formatValue={formatValue}
        integer={integer}
        surface={surface}
        selected={Math.min(selected, points.length - 1)}
        onChoose={choose}
        label={label}
        today={today}
      />
    );
  }

  const xy = layout(points, byDate);
  const path = xy.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const h = height ?? (compact ? 28 : 150);

  if (compact) {
    // In a list every row's latest point sits on the right edge, a lone one too
    const last = points.length === 1 ? { ...xy[0], x: 100 } : xy[xy.length - 1];
    return (
      <div className="relative shrink-0" style={{ width, height: h }} aria-hidden>
        {points.length > 1 && (
          <svg
            className={`absolute inset-0 w-full h-full overflow-visible ${tone === 'ink' ? 'text-ink' : 'text-ink-muted'}`}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        )}
        {dot && (
          <span
            className="absolute h-[6px] w-[6px] -ml-[3px] -mt-[3px] rounded-full bg-ink"
            style={{ left: `${last.x}%`, top: `${last.y}%` }}
          />
        )}
      </div>
    );
  }

  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pick = points[Math.min(selected, points.length - 1)];
  const suffix = unit ? ` ${unit}` : '';
  // Many points (90 days of weigh-ins): small dots, so the line stays readable
  const dense = points.length > 30;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <div className="text-sm font-semibold text-ink tabular-nums">{pick.label}</div>
        <div className="text-xs text-ink-muted">{dayShort(pick.date, true)}</div>
      </div>
      <div className="flex gap-2">
        <div className="flex flex-col justify-between text-[10px] text-ink-faint tabular-nums py-1 text-right min-w-[36px]" style={{ height: h }}>
          <span>{formatValue(hi)}{suffix}</span>
          {hi !== lo && <span>{formatValue(lo)}{suffix}</span>}
        </div>
        <div className="relative flex-1 border-l border-b border-line" style={{ height: h }}>
          {points.length > 1 && (
            <svg className="absolute inset-0 w-full h-full overflow-visible text-ink" viewBox="0 0 100 100" preserveAspectRatio="none">
              <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
          )}
          {xy.map((p, i) => (
            <button
              key={points[i].date + i}
              onClick={() => choose(i)}
              className="absolute -ml-[14px] -mt-[14px] h-7 w-7 flex items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ink-muted"
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
              aria-label={`${dayShort(points[i].date)}: ${points[i].label}`}
            >
              <span
                className={`block rounded-full transition duration-150 ${
                  i === selected
                    ? 'h-[10px] w-[10px] bg-ink'
                    : dense
                      ? 'h-[4px] w-[4px] bg-ink-muted'
                      : 'h-[7px] w-[7px] bg-paper-raised border-[1.5px] border-ink'
                }`}
              />
            </button>
          ))}
        </div>
      </div>
      {points.length > 1 && (
        <div className="flex justify-between text-[10px] text-ink-faint tabular-nums mt-1 pl-[44px]">
          <span>{dayShort(points[0].date)}</span>
          <span>{dayShort(points[points.length - 1].date)}</span>
        </div>
      )}
    </div>
  );
}

/** Space kept above and below the round numbers, as a share of the height */
const GRID_PAD = 0.1;

function GridChart({
  points,
  height,
  byDate,
  formatValue,
  integer,
  surface,
  selected,
  onChoose,
  label,
  today,
}: {
  points: ProgressPoint[];
  height: number;
  byDate: boolean;
  formatValue: (n: number) => string;
  integer: boolean;
  surface: 'paper' | 'raised';
  selected: number;
  onChoose: (i: number) => void;
  label?: string;
  today?: string;
}) {
  const values = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(...values), Math.max(...values), { integer });
  const lo = ticks[0];
  const hi = ticks[ticks.length - 1];
  const yOf = (v: number) => (GRID_PAD + (1 - (v - lo) / (hi - lo || 1)) * (1 - 2 * GRID_PAD)) * 100;
  const t0 = dayMs(points[0].date);
  const t1 = dayMs(points[points.length - 1].date);
  const spread = byDate && t1 > t0;
  const xy = points.map((p, i) => ({
    x: points.length === 1 ? 50 : spread ? ((dayMs(p.date) - t0) / (t1 - t0)) * 100 : (i / (points.length - 1)) * 100,
    y: yOf(p.value),
  }));
  const path = xy.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const ring = surface === 'raised' ? 'ring-paper-raised' : 'ring-paper';
  const dense = points.length > 40;
  const dateText = (ymd: string) => (today ? dayMonthLabel(ymd, today) : dayShort(ymd));

  return (
    <div role="group" aria-label={label}>
      <div className="relative" style={{ height }}>
        {ticks.map((t) => (
          <React.Fragment key={t}>
            <div className="absolute left-[30px] right-0 border-t border-line" style={{ top: `${yOf(t)}%` }} aria-hidden />
            <span
              className="absolute left-0 w-6 -translate-y-1/2 text-right text-[11px] leading-none text-ink-muted tabular-nums"
              style={{ top: `${yOf(t)}%` }}
              aria-hidden
            >
              {formatValue(t)}
            </span>
          </React.Fragment>
        ))}
        {/* The plot sits in from both ends so the first and last dots stay whole */}
        <div className="absolute top-0 bottom-0 left-10 right-2">
          {points.length > 1 && (
            <svg className="absolute inset-0 w-full h-full overflow-visible text-ink" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              <path d={path} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
          )}
          {xy.map((p, i) => (
            <button
              key={points[i].date + i}
              type="button"
              onClick={() => onChoose(i)}
              className="absolute -ml-[14px] -mt-[14px] h-7 w-7 flex items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ink-muted"
              style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: i === selected ? 1 : undefined }}
              aria-label={`${dayShort(points[i].date)}: ${points[i].label}`}
              aria-pressed={i === selected}
            >
              <span
                className={`block rounded-full bg-ink ring-2 ${ring} transition-[width,height] duration-150 ${
                  i === selected ? 'h-[14px] w-[14px]' : dense ? 'h-[6px] w-[6px]' : 'h-2 w-2'
                }`}
              />
            </button>
          ))}
        </div>
      </div>
      {points.length > 1 && (
        <div className="flex justify-between gap-3 pl-10 mt-1 text-[11px] text-ink-muted tabular-nums" aria-hidden>
          <span>{dateText(points[0].date)}</span>
          <span>{dateText(points[points.length - 1].date)}</span>
        </div>
      )}
    </div>
  );
}
