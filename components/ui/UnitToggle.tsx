/**
 * UnitToggle - the small kg | lbs switch. It sits at the top of Program and
 * in the weigh-in sheet. It changes how the signed-in person sees weights,
 * on every device: the choice is saved on their account, and their coach
 * sees their weights in the same unit. Weights are always stored in
 * kilograms, so nothing already logged changes.
 */

import React from 'react';
import SegmentedControl from '@/components/admin/SegmentedControl';
import { toast } from '@/lib/toast';
import { setWeightUnit, useOwnWeightUnit } from '@/lib/weight-unit';
import { WEIGHT_UNITS, type WeightUnit } from '@/utils/units';

const OPTIONS = WEIGHT_UNITS.map((unit) => ({ value: unit, label: unit }));

export default function UnitToggle({ className = '' }: { className?: string }) {
  const unit = useOwnWeightUnit();
  const change = (next: WeightUnit) => {
    setWeightUnit(next).catch((err) => {
      console.error('[Weight unit] Save failed:', err);
      toast.error(`Couldn't switch to ${next}. Check your connection and try again.`);
    });
  };
  return (
    <div role="group" aria-label="Show weights in kilograms or pounds" className={`inline-flex shrink-0 ${className}`}>
      <SegmentedControl options={OPTIONS} value={unit} onChange={(v) => change(v as WeightUnit)} />
    </div>
  );
}
