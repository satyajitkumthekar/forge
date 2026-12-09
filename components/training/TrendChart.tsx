/**
 * TrendChart - one exercise's top set per workout as a line.
 * compact: a small sparkline for list rows (no labels).
 * Full size: dots you can tap, the chosen point's numbers above the line,
 * and the low and high values on the left.
 * byDate: points sit at their date (gaps show as gaps), not evenly spaced.
 * Used for weigh-ins too.
 *
 * The line is SVG stretched to the box (stroke width kept constant); the
 * dots are positioned HTML, so they stay round at any width.
 */

import React, { useEffect, useState } from 'react';
import { dayShort, type ProgressPoint } from '@/utils/training';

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
  /** How the low and high labels read (weights: always one decimal) */
  formatValue?: (n: number) => string;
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
  formatValue = String,
}: TrendChartProps) {
  const [selected, setSelected] = useState(points.length - 1);
  useEffect(() => setSelected(points.length - 1), [points.length]);

  if (points.length === 0) return null;
  const xy = layout(points, byDate);
  const path = xy.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const h = height ?? (compact ? 28 : 150);

  if (compact) {
    // In a list every row's latest point sits on the right edge, a lone one too
    const last = points.length === 1 ? { ...xy[0], x: 100 } : xy[xy.length - 1];
    return (
      <div className="relative shrink-0" style={{ width, height: h }} aria-hidden>
        {points.length > 1 && (
          <svg className="absolute inset-0 w-full h-full overflow-visible text-ink-muted" viewBox="0 0 100 100" preserveAspectRatio="none">
            <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        )}
        <span
          className="absolute h-[6px] w-[6px] -ml-[3px] -mt-[3px] rounded-full bg-ink"
          style={{ left: `${last.x}%`, top: `${last.y}%` }}
        />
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
              onClick={() => setSelected(i)}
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
