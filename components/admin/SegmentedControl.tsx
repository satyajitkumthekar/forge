/**
 * SegmentedControl - a light option switcher: a soft grey (inset) track,
 * the chosen option white with a hairline ring and ink text, the others
 * muted. No black block. Soft corners (10px track, 8px option), not a pill.
 * Stateless: value and onChange live in the parent.
 *
 * size "sm" (default) is the compact switch used inside cards and tables
 * (Table | Log, This program | All time); "md" is the screen-level switch
 * (Today | Week | Progress). fullWidth stretches it, each option an equal share.
 */

import React from 'react';

interface SegmentedControlProps {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
}

export default function SegmentedControl({ options, value, onChange, size = 'sm', fullWidth = false }: SegmentedControlProps) {
  return (
    <div
      className={`${fullWidth ? 'flex w-full' : 'inline-flex'} rounded-ctrl bg-paper-inset ${size === 'md' ? 'p-[3px]' : 'p-0.5'}`}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={`${fullWidth ? 'flex-1' : ''} ${
              size === 'md' ? 'h-8 px-4 text-[13px]' : 'h-7 px-3 text-xs'
            } rounded-lg font-medium whitespace-nowrap transition duration-150 ${
              selected ? 'bg-paper-raised text-ink ring-1 ring-line' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
