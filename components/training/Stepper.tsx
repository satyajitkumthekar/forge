/**
 * Stepper - a small back / date / forward row, like the day's date on the Track
 * screen. Program's Day steps a day at a time, its Week a week. Away from now,
 * a quiet way back sits beside it.
 */

import React from 'react';

const STEP =
  'w-9 h-10 flex items-center justify-center rounded-ctrl hover:text-ink active:text-ink transition-colors duration-150 disabled:opacity-30 disabled:cursor-default disabled:hover:text-ink-muted';

interface StepperProps {
  label: string;
  /** What an arrow moves by, for its spoken name */
  unit: 'day' | 'week';
  onPrevious: () => void;
  onNext: () => void;
  /** Given when away from now: "Today" or "This week" */
  back?: { label: string; onPress: () => void };
  /** At the first or last day or week there is to see */
  previousDisabled?: boolean;
  nextDisabled?: boolean;
  /** Said at the far end of the row, like "Week 2 of 8" */
  note?: string;
}

export default function Stepper({ label, unit, onPrevious, onNext, back, note, previousDisabled, nextDisabled }: StepperProps) {
  return (
    <div className="flex items-center gap-3 h-10">
      <div className="-ml-3 flex items-center text-[13px] text-ink-muted">
        <button type="button" onClick={onPrevious} disabled={previousDisabled} className={STEP} aria-label={`Previous ${unit}`}>
          <Arrow path="M15 18l-6-6 6-6" />
        </button>
        <span className="tabular-nums whitespace-nowrap">{label}</span>
        <button type="button" onClick={onNext} disabled={nextDisabled} className={STEP} aria-label={`Next ${unit}`}>
          <Arrow path="M9 18l6-6-6-6" />
        </button>
        {back && (
          <button
            type="button"
            onClick={back.onPress}
            className="h-10 px-1.5 rounded-ctrl font-medium text-ink hover:text-ink-soft active:opacity-70 transition duration-150 whitespace-nowrap animate-fade-in"
          >
            {back.label}
          </button>
        )}
      </div>
      {note && <span className="ml-auto pr-0.5 text-xs text-ink-muted whitespace-nowrap">{note}</span>}
    </div>
  );
}

function Arrow({ path }: { path: string }) {
  return (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={path} />
    </svg>
  );
}
