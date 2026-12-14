/**
 * WeightButton - the plain-words button in the Track screen's top row, a
 * small scale icon before the words. "Log weight" until the day on screen
 * has a weigh-in, then that number ("72.4 kg", or in lbs when this device is
 * set to pounds). A small shimmer while the first load is on its way;
 * disabled for days ahead of today (weigh-ins can't be logged in advance).
 */

import React from 'react';
import { useWeightUnit } from '@/lib/weight-unit';
import { weighInOn, weightWords, type WeighIn } from '@/utils/weight';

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
      <rect x="4" y="4" width="16" height="16" rx="4" strokeWidth={1.7} />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} d="M9 10a4 4 0 016 0" />
      <path strokeLinecap="round" strokeWidth={1.7} d="M12 10l1.3-1.6" />
    </svg>
  );
}

export default function WeightButton({ points, failed, date, isFuture, onOpen }: WeightButtonProps) {
  const unit = useWeightUnit();
  if (points === null && !failed) {
    return (
      <div className="h-11 px-2.5 flex items-center" aria-hidden>
        <div className="h-4 w-[72px] rounded-md skeleton-shimmer" />
      </div>
    );
  }

  const today = points ? weighInOn(points, date) : null;

  return (
    <button
      onClick={onOpen}
      disabled={isFuture}
      className="h-11 px-2.5 inline-flex items-center gap-1.5 rounded-ctrl text-sm font-medium text-ink hover:bg-paper-inset active:bg-paper-deep transition duration-150 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
      aria-label={today ? `Weight ${weightWords(today.kg, unit)}. Change it` : 'Log weight'}
    >
      <ScaleIcon className="w-[18px] h-[18px]" />
      {today ? (
        <span className="tabular-nums animate-fade-in">{weightWords(today.kg, unit)}</span>
      ) : (
        <span>
          <span className="max-[359px]:hidden">Log </span>weight
        </span>
      )}
    </button>
  );
}
