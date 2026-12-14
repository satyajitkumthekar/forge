/**
 * The unit weights are shown and typed in on this device: kilograms (the
 * default) or pounds. Every weight is still stored in kilograms; switching
 * only changes what is on screen (utils/units.ts does the sums).
 *
 * Kept on the device, outside the per-user cache, so it stays put through a
 * sign-out. Changing it updates every screen that is open at once.
 */

import { useSyncExternalStore } from 'react';
import { cache } from './cache';
import { isWeightUnit, type WeightUnit } from '../utils/units';

const KEY = 'weight_unit';

let current: WeightUnit | null = null;
const listeners = new Set<() => void>();

function read(): WeightUnit {
  if (current === null) {
    const saved = cache.get<unknown>(KEY);
    current = isWeightUnit(saved) ? saved : 'kg';
  }
  return current;
}

export const getWeightUnit = (): WeightUnit => read();

export function setWeightUnit(unit: WeightUnit): void {
  if (unit === read()) return;
  current = unit;
  cache.set(KEY, unit);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The unit on this device; the screen redraws when it is switched */
export function useWeightUnit(): WeightUnit {
  return useSyncExternalStore(subscribe, read, () => 'kg');
}
