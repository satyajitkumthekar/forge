/**
 * TrendChart - a line of values over time, in three looks.
 *   compact  a small sparkline for list rows and the admin row (no labels).
 *            tone "ink" draws the line in ink instead of grey.
 *   (plain)  weigh-ins: round numbers on the left with a hairline across for
 *            each, the first and last dates underneath, and a small label
 *            (the weight and its date) that follows the mouse or a finger to
 *            the nearest weigh-in. Arrow keys move it too.
 *   grid     an exercise's page: the same lines and label, one dot per
 *            workout and the chosen one larger. onSelect tells the page
 *            which dot was tapped (it scrolls to that workout).
 * byDate: points sit at their date (gaps show as gaps), not evenly spaced.
 *
 * The line is SVG stretched to the box (stroke width kept constant); the
 * dots and labels are positioned HTML, so they stay round and sharp at any
 * width.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { dayShort, type ProgressPoint } from '@/utils/training';
import { dayLabel, dayMonthLabel, nearestIndex, niceTicks } from '@/utils/training-progress';

interface TrendChartProps {
  points: ProgressPoint[];
  compact?: boolean;
  height?: number;
  /** Space the points by their dates instead of evenly */
  byDate?: boolean;
  /** Compact only: width in px (default 72) */
  width?: number;
  /** Compact only: the line in grey (default) or ink */
  tone?: 'muted' | 'ink';
  /** Compact only: a dot on the latest point (default on) */
  dot?: boolean;
  /** How the round numbers at the side read (seconds as "1:30") */
  formatValue?: (n: number) => string;
  /** The exercise page's look: a dot per workout that can be chosen */
  grid?: boolean;
  /** Grid only: the values are whole numbers (reps, seconds), so no halves */
  integer?: boolean;
  /** What the chart sits on, for the ring around each dot (grid: paper, weigh-ins: raised) */
  surface?: 'paper' | 'raised';
  /** Grid only: the chosen point (controlled); defaults to the latest */
  selected?: number;
  /** Grid only: a dot was tapped */
  onSelect?: (index: number) => void;
  /** What the chart shows, for screen readers */
  label?: string;
  /** Today, so a date from another year shows its year (default: the latest point's year) */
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
  byDate = false,
  width = 72,
  tone = 'muted',
  dot = true,
  formatValue = String,
  grid = false,
  integer = false,
  surface,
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

  if (compact) {
    const xy = layout(points, byDate);
    const path = xy.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
    const h = height ?? 28;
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

  return (
    <GridChart
      points={points}
      height={height ?? (grid ? 124 : 150)}
      byDate={byDate}
      formatValue={formatValue}
      integer={integer}
      surface={surface ?? (grid ? 'paper' : 'raised')}
      choose={grid ? { selected: Math.min(selected, points.length - 1), onChoose: choose } : null}
      label={label}
      today={today}
    />
  );
}

/** Space kept above and below the round numbers, as a share of the height */
const GRID_PAD = 0.1;
/** Weigh-ins: up to a month of them each get a dot; more and the line reads better alone */
const MAX_PLAIN_DOTS = 31;

/**
 * The room for the numbers at the side. Weights in pounds run to "182.5",
 * so the weigh-in chart keeps a little more than the exercise chart.
 */
const GUTTER = {
  choose: { rule: 'left-[30px]', tick: 'w-6', plot: 'left-10 right-2', dates: 'pl-10' },
  read: { rule: 'left-9', tick: 'w-[30px]', plot: 'left-11 right-2', dates: 'pl-11 pr-2' },
} as const;

function GridChart({
  points,
  height,
  byDate,
  formatValue,
  integer,
  surface,
  choose,
  label,
  today,
}: {
  points: ProgressPoint[];
  height: number;
  byDate: boolean;
  formatValue: (n: number) => string;
  integer: boolean;
  surface: 'paper' | 'raised';
  /** The exercise page: dots that can be chosen. null for weigh-ins, which are only read */
  choose: { selected: number; onChoose: (i: number) => void } | null;
  label?: string;
  today?: string;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  // The point the label is on: the one nearest the mouse or finger
  const [at, setAt] = useState<number | null>(null);
  const tip = at !== null && at < points.length ? at : null;
  const showing = tip !== null;

  const values = points.map((p) => p.value);
  const ticks = niceTicks(Math.min(...values), Math.max(...values), { integer, count: choose ? 3 : 4 });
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
  const gutter = choose ? GUTTER.choose : GUTTER.read;
  // A date from another year than today's (or than the latest point's) shows its year
  const year = today ?? points[points.length - 1].date;
  const tipWords = (i: number) => ({ value: points[i].label, date: dayLabel(points[i].date, year) });

  const pointAt = (clientX: number) => {
    const box = plotRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0) return;
    const i = nearestIndex(xy.map((p) => p.x), ((clientX - box.left) / box.width) * 100);
    if (i >= 0) setAt(i);
  };

  // A finger leaves the label up, so a touch anywhere else puts it away
  useEffect(() => {
    if (!showing) return;
    const away = (e: PointerEvent) => {
      if (!areaRef.current?.contains(e.target as Node)) setAt(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [showing]);

  // The label sits above its point, or below when there is no room above. It
  // stays off the numbers on the left and inside the chart on the right.
  useLayoutEffect(() => {
    const area = areaRef.current;
    const plot = plotRef.current;
    const pill = pillRef.current;
    if (tip === null || !area || !plot || !pill) return;
    const px = (xy[tip].x / 100) * plot.clientWidth;
    const py = (xy[tip].y / 100) * plot.clientHeight;
    const rightEdge = area.clientWidth - plot.offsetLeft;
    pill.style.left = `${Math.max(-8, Math.min(rightEdge - pill.offsetWidth, px - pill.offsetWidth / 2))}px`;
    const above = py - 14 - pill.offsetHeight;
    pill.style.top = `${above < -10 ? py + 14 : above}px`;
  });

  // Weigh-ins have no buttons to tab through, so the arrow keys walk the points
  const onKeyDown = (e: React.KeyboardEvent) => {
    const last = points.length - 1;
    if (e.key === 'Escape') return setAt(null);
    const to =
      e.key === 'ArrowLeft'
        ? tip === null ? last : Math.max(0, tip - 1)
        : e.key === 'ArrowRight'
          ? tip === null ? last : Math.min(last, tip + 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (to === null) return;
    e.preventDefault();
    setAt(to);
  };
  const spoken = tipWords(tip ?? points.length - 1);

  return (
    <div role="group" aria-label={choose ? label : undefined}>
      <div
        ref={areaRef}
        data-no-swipe
        className={`relative touch-pan-y ${choose ? '' : 'rounded-[4px] outline-none focus-visible:ring-1 focus-visible:ring-ink-muted'}`}
        style={{ height }}
        onPointerMove={(e) => pointAt(e.clientX)}
        onPointerDown={(e) => pointAt(e.clientX)}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setAt(null);
        }}
        {...(choose
          ? {}
          : {
              tabIndex: 0,
              role: 'slider',
              'aria-label': label ?? 'Chart',
              'aria-valuemin': 1,
              'aria-valuemax': points.length,
              'aria-valuenow': (tip ?? points.length - 1) + 1,
              'aria-valuetext': `${spoken.value}, ${spoken.date}`,
              onKeyDown,
              onBlur: () => setAt(null),
            })}
      >
        {ticks.map((t) => (
          <React.Fragment key={t}>
            <div className={`absolute ${gutter.rule} right-0 border-t border-line`} style={{ top: `${yOf(t)}%` }} aria-hidden />
            <span
              className={`absolute left-0 ${gutter.tick} -translate-y-1/2 text-right text-[11px] leading-none text-ink-muted tabular-nums`}
              style={{ top: `${yOf(t)}%` }}
              aria-hidden
            >
              {formatValue(t)}
            </span>
          </React.Fragment>
        ))}
        {/* The plot sits in from both ends so the first and last dots stay whole */}
        <div ref={plotRef} className={`absolute top-0 bottom-0 ${gutter.plot}`}>
          {points.length > 1 && (
            <svg className="absolute inset-0 w-full h-full overflow-visible text-ink" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
              <path d={path} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
          )}
          {choose
            ? xy.map((p, i) => (
                <button
                  key={points[i].date + i}
                  type="button"
                  onClick={() => choose.onChoose(i)}
                  className="absolute -ml-[14px] -mt-[14px] h-7 w-7 flex items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ink-muted"
                  style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: i === choose.selected ? 1 : undefined }}
                  aria-label={`${dayShort(points[i].date)}: ${points[i].label}`}
                  aria-pressed={i === choose.selected}
                >
                  <span
                    className={`block rounded-full bg-ink ring-2 ${ring} transition-[width,height] duration-150 ${
                      i === choose.selected ? 'h-[14px] w-[14px]' : dense ? 'h-[6px] w-[6px]' : 'h-2 w-2'
                    }`}
                  />
                </button>
              ))
            : points.length <= MAX_PLAIN_DOTS &&
              xy.map((p, i) => (
                <span
                  key={points[i].date + i}
                  className={`absolute -ml-1 -mt-1 h-2 w-2 rounded-full bg-ink ring-2 ${ring}`}
                  style={{ left: `${p.x}%`, top: `${p.y}%` }}
                  aria-hidden
                />
              ))}
          {tip !== null && (
            <>
              <div
                className="absolute top-0 bottom-0 w-px -ml-[0.5px] bg-line-strong pointer-events-none"
                style={{ left: `${xy[tip].x}%` }}
                aria-hidden
              />
              <span
                className={`absolute z-[2] -ml-1.5 -mt-1.5 h-3 w-3 rounded-full bg-ink ring-2 ${ring} pointer-events-none`}
                style={{ left: `${xy[tip].x}%`, top: `${xy[tip].y}%` }}
                aria-hidden
              />
              <div
                ref={pillRef}
                className="absolute z-[3] pointer-events-none whitespace-nowrap rounded-pill bg-ink px-2 py-1 text-xs leading-4 text-ink-on tabular-nums"
                aria-hidden
              >
                <span className="font-semibold">{tipWords(tip).value}</span>
                <span className="ml-1.5 opacity-70">{tipWords(tip).date}</span>
              </div>
            </>
          )}
        </div>
      </div>
      {points.length > 1 && (
        <div className={`flex justify-between gap-3 ${gutter.dates} mt-1 text-[11px] text-ink-muted tabular-nums`} aria-hidden>
          <span>{dayMonthLabel(points[0].date, year)}</span>
          <span>{dayMonthLabel(points[points.length - 1].date, year)}</span>
        </div>
      )}
    </div>
  );
}
