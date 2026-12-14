/**
 * WeightCell - the weekly grid's Weight column for one client: their latest
 * weigh-in, the change over the 30 days before it, a small trend line and
 * how long ago it was. Neutral colours on purpose: down is not always the
 * goal (some clients are building).
 */

import React from 'react';
import TrendChart from '@/components/training/TrendChart';
import type { WeightTrend } from '@/lib/db-weight';
import { relativeDay } from '@/utils/training';
import { useWeightUnit } from '@/lib/weight-unit';
import { changeDiff, changeOver, changeShort, chartPoints, weightWords, windowed } from '@/utils/weight';

interface WeightCellProps {
  /** undefined = no weigh-ins at all */
  trend: WeightTrend | undefined;
  loading: boolean;
  failed: boolean;
  today: string;
}

export default function WeightCell({ trend, loading, failed, today }: WeightCellProps) {
  const unit = useWeightUnit();
  if (loading) {
    return (
      <div className="space-y-1.5" aria-hidden>
        <div className="h-3.5 w-16 rounded skeleton-shimmer" />
        <div className="h-4 w-[88px] rounded skeleton-shimmer" />
      </div>
    );
  }
  if (failed) return <div className="text-ink-faint">-</div>;
  if (!trend) return <div className="text-ink-faint whitespace-nowrap">No weigh-ins</div>;

  const { latest } = trend;
  const month = windowed(trend.points, latest.date, 30);
  const change = changeOver(month, 30);

  return (
    <div className="min-w-[96px] animate-fade-in">
      <div className="flex items-baseline gap-1.5 whitespace-nowrap">
        <span className="font-semibold text-ink tabular-nums">{weightWords(latest.kg, unit)}</span>
        {change && (
          <span className="text-ink-muted tabular-nums" title={`Change over the 30 days before ${relativeDay(latest.date, today).toLowerCase()}`}>
            {changeShort(changeDiff(change, unit))}
          </span>
        )}
      </div>
      {month.length >= 2 && (
        <div className="mt-1.5">
          <TrendChart points={chartPoints(month, unit)} compact byDate height={18} width={88} />
        </div>
      )}
      <div className="text-[10px] text-ink-faint mt-1 whitespace-nowrap">{relativeDay(latest.date, today)}</div>
    </div>
  );
}
