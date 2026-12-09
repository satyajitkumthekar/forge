/**
 * WeightButton - the labelled button in the Track screen's top row.
 * "Log weight" until the day on screen has a weigh-in, then that number
 * ("72.4 kg"). A small shimmer while the first load is on its way; disabled
 * for days ahead of today (weigh-ins can't be logged in advance).
 */

import React from 'react';
import { formatKg, weighInOn, type WeighIn } from '@/utils/weight';

interface WeightButtonProps {
  points: WeighIn[] | null;
  failed: boolean;
  date: string;
  isFuture: boolean;
  onOpen: () => void;
}

export function ScaleIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" strokeWidth={1.8} />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M8.5 9.5a5 5 0 017 0" />
      <path strokeLinecap="round" strokeWidth={1.8} d="M12 9.5l1.2-1.6" />
    </svg>
  );
}

export default function WeightButton({ points, failed, date, isFuture, onOpen }: WeightButtonProps) {
  if (points === null && !failed) {
    return <div className="h-9 w-[104px] rounded-ctrl skeleton-shimmer" aria-hidden />;
  }

  const today = points ? weighInOn(points, date) : null;

  return (
    <button
      onClick={onOpen}
      disabled={isFuture}
      className="h-9 px-3 inline-flex items-center gap-1.5 rounded-ctrl border border-line bg-paper-raised text-xs font-medium text-ink hover:bg-paper-inset active:bg-paper-deep active:scale-[0.97] transition duration-150 ease-spring disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
      aria-label={today ? `Weight ${formatKg(today.kg)} kg. Change it` : 'Log weight'}
    >
      <ScaleIcon className="w-4 h-4 text-ink-soft" />
      {today ? (
        <span className="tabular-nums animate-fade-in">{formatKg(today.kg)} kg</span>
      ) : (
        <span>
          <span className="max-[359px]:hidden">Log </span>weight
        </span>
      )}
    </button>
  );
}
