/**
 * Kilograms or pounds. Every weight is stored in kilograms; the unit is only
 * how a person sees and types weights (a setting on their account, see
 * lib/weight-unit.ts). Pure functions, tested in tests/units.test.mjs.
 *
 * A lifted weight shows two decimals in kg (the server keeps two) and one in
 * lbs. The helper files that put weights into words (utils/training.ts,
 * utils/training-workout.ts, utils/training-progress.ts, utils/weight.ts)
 * cannot import this file, so each repeats the one conversion line; a test
 * keeps them in step.
 */

export type WeightUnit = 'kg' | 'lbs';

export const WEIGHT_UNITS: WeightUnit[] = ['kg', 'lbs'];

export const LBS_PER_KG = 2.2046226218;

/** The heaviest a lifted weight can be (the server's limit) */
export const LIFT_MAX_KG = 1000;

const round = (n: number, places: number): number => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

export const isWeightUnit = (v: unknown): v is WeightUnit => v === 'kg' || v === 'lbs';

/** A lifted weight as the number shown: 61.25 (kg), 135 (lbs) */
export const liftNumber = (kg: number, unit: WeightUnit): number => (unit === 'lbs' ? round(kg * LBS_PER_KG, 1) : round(kg, 2));

/** "61.25", "135": no trailing zeros */
export const liftText = (kg: number, unit: WeightUnit): string => String(liftNumber(kg, unit));

/**
 * A typed lifted weight back to kilograms (two decimals, as the server keeps
 * it). When it reads the same as a weight already known (the saved set, the
 * coach's target), that exact weight is kept, so looking at a weight in lbs
 * and saving again never shifts it. In kg nothing is changed.
 */
export function liftKg(typed: number, unit: WeightUnit, known: Array<number | null | undefined> = []): number {
  if (unit === 'kg') return typed;
  const shown = round(typed, 1);
  for (const kg of known) {
    if (kg != null && liftNumber(Number(kg), 'lbs') === shown) return Number(kg);
  }
  return round(typed / LBS_PER_KG, 2);
}

/** Whether what was typed still reads as the saved weight */
export function sameLift(typed: number | null, savedKg: number | null, unit: WeightUnit): boolean {
  if (typed == null || savedKg == null) return typed == null && savedKg == null;
  return unit === 'kg' ? typed === savedKg : round(typed, 1) === liftNumber(savedKg, 'lbs');
}

/** "Weight goes up to 1000 kg." in the unit's own round number */
export const liftMaxWords = (unit: WeightUnit): string => (unit === 'lbs' ? '2200 lbs' : '1000 kg');

/** A weight box's example: "like 62.5" in kg, "like 135" in lbs */
export const liftExample = (unit: WeightUnit): string => (unit === 'lbs' ? '135' : '62.5');
