/**
 * WeightButton - the plain-words button in the Track screen's top row.
 * "Weight" until the day on screen has a weigh-in, then that number
 * ("72.4 kg", or in lbs when this account is set to pounds). A small shimmer
 * while the first load is on its way; disabled for days ahead of today
 * (weigh-ins can't be logged in advance).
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

export default function WeightButton({ points, failed, date, isFuture, onOpen }: WeightButtonProps) {
  const unit = useWeightUnit();
  if (points === null && !failed) {
    return (
      <div className="h-11 px-2 flex items-center" aria-hidden>
        <div className="h-4 w-[50px] rounded-md skeleton-shimmer" />
      </div>
    );
  }

  const today = points ? weighInOn(points, date) : null;

  return (
    <button
      onClick={onOpen}
      disabled={isFuture}
      className="h-11 px-2 rounded-ctrl text-sm font-medium text-ink hover:text-ink-soft active:opacity-70 transition duration-150 disabled:opacity-40 disabled:pointer-events-none whitespace-nowrap"
      aria-label={today ? `Weight ${weightWords(today.kg, unit)}. Change it` : 'Log weight'}
    >
      {today ? <span className="tabular-nums animate-fade-in">{weightWords(today.kg, unit)}</span> : 'Weight'}
    </button>
  );
}
