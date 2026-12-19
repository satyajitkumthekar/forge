/**
 * Shortcuts (Quick Add, Duplicate, saved meals, cookbook meals) copy a
 * food's numbers instead of asking the AI. A food first logged before the
 * app tracked carbs, fat or saturated fat would then never get them.
 *
 * For someone who is shown one of those numbers, this asks the AI for the
 * ones a copied food lacks. Calories and protein are left exactly as they
 * are, and so is any optional number the food already has. Foods that lack
 * nothing this person is shown cost nothing: no request is made.
 *
 * One request, no retry. If it fails, the foods come back unchanged with
 * complete = false, so the caller logs them anyway and says so.
 */

import { api } from '@/lib/api';
import type { MacroVisibility } from '@/types';
import { missingOptional, withEstimate, type OptionalNumbers } from './macros';

interface EstimableFood extends OptionalNumbers {
  name: string;
  description?: string | null;
  calories: number;
  protein: number;
}

export async function ensureOptional<T extends EstimableFood>(
  foods: T[],
  visibility: MacroVisibility
): Promise<{ foods: T[]; complete: boolean }> {
  const lacking = foods.flatMap((food, index) => (missingOptional(food, visibility).length > 0 ? [index] : []));
  if (lacking.length === 0) return { foods, complete: true };

  try {
    const { items } = await api.estimateOptional(
      lacking.map((index) => {
        const { name, description, calories, protein, carbs, fat } = foods[index];
        // Carbs and fat the food already has go along, so the rest is fitted to them
        return { name, description, calories, protein, carbs: carbs ?? null, fat: fat ?? null };
      })
    );

    const filled = [...foods];
    lacking.forEach((foodIndex, i) => {
      filled[foodIndex] = withEstimate(foods[foodIndex], items?.[i]);
    });
    return { foods: filled, complete: filled.every((food) => missingOptional(food, visibility).length === 0) };
  } catch (err) {
    console.error('Estimate of the optional numbers failed:', err);
    return { foods, complete: false };
  }
}
