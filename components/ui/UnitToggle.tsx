/**
 * UnitToggle - the small kg | lbs switch. It sits wherever a weight is typed
 * (the weigh-in, a workout's sets) and in Settings; every screen that shows a
 * weight follows it. Switching changes what is shown on this device only:
 * weights are always saved in kilograms.
 */

import React from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import { setWeightUnit, useWeightUnit } from '@/lib/weight-unit';
import { WEIGHT_UNITS, type WeightUnit } from '@/utils/units';

const OPTIONS = WEIGHT_UNITS.map((unit) => ({ value: unit, label: unit }));

export default function UnitToggle({ className = '' }: { className?: string }) {
  const unit = useWeightUnit();
  return (
    <div role="group" aria-label="Show weights in kilograms or pounds" className={`inline-flex shrink-0 ${className}`}>
      <SegmentedControl options={OPTIONS} value={unit} onChange={(v) => setWeightUnit(v as WeightUnit)} />
    </div>
  );
}
