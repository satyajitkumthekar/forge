/**
 * WeightStrip - the top of an open client row: their last 90 days of
 * weigh-ins as a line you can tap, with one sentence on where they are
 * ("64.2 kg on Wed 9 Dec · down 1.4 kg in 30 days").
 */

import React from 'react';
import TrendChart from '@/components/training/TrendChart';
import type { WeightTrend } from '@/lib/db-weight';
import { dayShort } from '@/utils/training';
import { changeInDays, changeOver, chartPoints, formatKg, windowed } from '@/utils/weight';

interface WeightStripProps {
  trend: WeightTrend | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  today: string;
}

const label = 'text-[11px] font-semibold uppercase tracking-wider text-ink-muted';

export default function WeightStrip({ trend, loading, failed, onRetry, today }: WeightStripProps) {
  if (loading) {
    return (
      <div className="mb-5 max-w-3xl" aria-hidden>
        <div className="h-3.5 w-64 rounded skeleton-shimmer" />
        <div className="h-24 w-full rounded-card skeleton-shimmer mt-3" />
      </div>
    );
  }

  if (failed) {
    return (
      <div className="mb-5 flex items-center gap-3 text-xs" role="alert">
        <span className={label}>Weight</span>
        <span className="text-danger">Weigh-ins didn't load.</span>
        <button onClick={onRetry} className="font-medium text-danger underline underline-offset-2 hover:text-ink">
          Try again
        </button>
      </div>
    );
  }

  if (!trend) {
    return (
      <div className="mb-5 flex items-center gap-3 text-xs">
        <span className={label}>Weight</span>
        <span className="text-ink-faint">No weigh-ins yet</span>
      </div>
    );
  }

  const { latest } = trend;
  const quarter = windowed(trend.points, today, 90);
  const change = changeOver(windowed(trend.points, latest.date, 30), 30);

  return (
    <div className="mb-5 max-w-3xl animate-fade-in">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs mb-2">
        <span className={label}>Weight</span>
        <span className="text-ink">
          <span className="font-semibold tabular-nums">{formatKg(latest.kg)} kg</span>
          <span className="text-ink-soft"> on {dayShort(latest.date)}</span>
          {change && <span className="text-ink-soft"> · {changeInDays(change, 30)}</span>}
        </span>
        {quarter.length >= 2 && <span className="text-[11px] text-ink-faint">Last 90 days</span>}
      </div>
      {quarter.length >= 2 && (
        <TrendChart points={chartPoints(quarter)} byDate height={96} unit="kg" formatValue={formatKg} />
      )}
    </div>
  );
}
