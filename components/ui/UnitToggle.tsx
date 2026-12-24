/**
 * UnitToggle - the small kg | lbs switch. It sits in Settings, in the
 * weigh-in sheet and (quiet, two plain words) in a workout, and changes how the signed-in person sees every weight, on every device: the
 * choice is saved on their account, and their coach sees their weights in the
 * same unit. Weights are always stored in kilograms, so nothing already
 * logged changes.
 */

import React from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import { toast } from '@/lib/toast';
import { setWeightUnit, useOwnWeightUnit } from '@/lib/weight-unit';
import { WEIGHT_UNITS, type WeightUnit } from '@/utils/units';

const OPTIONS = WEIGHT_UNITS.map((unit) => ({ value: unit, label: unit }));

export default function UnitToggle({ className = '', quiet = false }: { className?: string; quiet?: boolean }) {
  const unit = useOwnWeightUnit();
  const change = (next: WeightUnit) => {
    setWeightUnit(next).catch((err) => {
      console.error('[Weight unit] Save failed:', err);
      toast.error(`Couldn't switch to ${next}. Check your connection and try again.`);
    });
  };
  if (quiet) {
    return (
      <span role="group" aria-label="Show weights in kilograms or pounds" className={`inline-flex shrink-0 items-baseline ${className}`}>
        {WEIGHT_UNITS.map((option, i) => (
          <React.Fragment key={option}>
            {i > 0 && (
              <span aria-hidden className="text-ink-faint">
                /
              </span>
            )}
            {/* Padded for a thumb, pulled back so the line stays as tall as its words */}
            <button
              type="button"
              aria-pressed={unit === option}
              onClick={() => change(option)}
              className={`min-w-[28px] px-1.5 py-2.5 -my-2.5 text-center transition-colors duration-150 ${
                unit === option ? 'font-semibold text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {option}
            </button>
          </React.Fragment>
        ))}
      </span>
    );
  }
  return (
    <div role="group" aria-label="Show weights in kilograms or pounds" className={`inline-flex shrink-0 ${className}`}>
      <SegmentedControl options={OPTIONS} value={unit} onChange={(v) => change(v as WeightUnit)} />
    </div>
  );
}
