/**
 * WeightStrip - the weight in the top line of an open client row: one
 * sentence ("Weight 64.2 kg on Wed 9 Dec · down 1.4 kg in 30 days") and a
 * small trend line of the last 90 days of weigh-ins.
 */

import React from 'react';
import TrendChart from '@/components/training/TrendChart';
import type { WeightTrend } from '@/lib/db-weight';
import { dayShort } from '@/utils/training';
import { useWeightUnit } from '@/lib/weight-unit';
import { changeInDays, changeOver, chartPoints, weightWords, windowed } from '@/utils/weight';

interface WeightStripProps {
  trend: WeightTrend | undefined;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  today: string;
}

export default function WeightStrip({ trend, loading, failed, onRetry, today }: WeightStripProps) {
  const unit = useWeightUnit();
  if (loading) {
    return (
      <span className="inline-flex items-center gap-3" aria-hidden>
        <span className="h-3 w-56 rounded skeleton-shimmer" />
        <span className="h-3 w-[110px] rounded skeleton-shimmer" />
      </span>
    );
  }

  if (failed) {
    return (
      <span className="text-xs text-danger" role="alert">
        Weigh-ins didn't load.{' '}
        <button onClick={onRetry} className="font-medium underline underline-offset-2 hover:text-ink">
          Try again
        </button>
      </span>
    );
  }

  if (!trend) return <span className="text-xs text-ink-muted">No weigh-ins yet</span>;

  const { latest } = trend;
  const quarter = windowed(trend.points, today, 90);
  const change = changeOver(windowed(trend.points, latest.date, 30), 30);

  return (
    <span className="inline-flex items-center gap-3 animate-fade-in">
      <span className="text-xs text-ink-muted tabular-nums">
        Weight {weightWords(latest.kg, unit)} on {dayShort(latest.date)}
        {change && ` · ${changeInDays(change, 30, unit)}`}
      </span>
      {quarter.length >= 2 && (
        <span title="Weigh-ins over the last 90 days">
          <TrendChart points={chartPoints(quarter, unit)} compact byDate tone="ink" dot={false} height={20} width={110} />
        </span>
      )}
    </span>
  );
}
