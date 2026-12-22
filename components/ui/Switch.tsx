/**
 * Switch - a plain on/off switch for a setting that applies the moment it is
 * flipped. The words beside it are the caller's; `label` is what a screen
 * reader says.
 */

import React from 'react';

interface SwitchProps {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
}

export default function Switch({ on, onChange, label }: SwitchProps) {
  return (
    // The button is taller than the switch drawn in it, for the thumb
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className="h-11 w-12 shrink-0 flex items-center justify-end rounded-ctrl"
    >
      <span className={`w-11 h-[26px] p-[3px] rounded-full transition-colors duration-200 ${on ? 'bg-ink' : 'bg-line-strong'}`}>
        <span
          className={`block w-5 h-5 rounded-full transition-transform duration-200 ${on ? 'translate-x-[18px] bg-ink-on' : 'bg-paper-raised'}`}
        />
      </span>
    </button>
  );
}
