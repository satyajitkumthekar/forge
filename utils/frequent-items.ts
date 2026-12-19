/**
 * Frequent Items Algorithm
 * ABSTRACTION: Find most frequently logged foods with smart grouping
 */

import type { FoodEntry, FrequentItem, Meal } from '../types';
import { cleanSaturatedFat, isKnown } from './macros';

const COMMON_WORDS = new Set([
  'a', 'an', 'the', 'of', 'with', 'and', 'or', 'in', 'on', 'at', 'to', 'for',
]);

const getWords = (text: string): Set<string> => {
  return new Set(
    text
      .toLowerCase()
      .split(/\s+/)
      .filter(word => !COMMON_WORDS.has(word) && word.length > 2)
  );
};

const calculateSimilarity = (name1: string, name2: string): number => {
  const words1 = getWords(name1);
  const words2 = getWords(name2);

  const intersection = new Set([...words1].filter(x => words2.has(x)));
  const union = new Set([...words1, ...words2]);

  return union.size > 0 ? intersection.size / union.size : 0;
};

const areNutritionallySimilar = (
  entry1: FoodEntry,
  entry2: FoodEntry
): boolean => {
  const caloriesDiff = Math.abs(entry1.calories - entry2.calories) / Math.max(entry1.calories, entry2.calories);
  const proteinDiff = Math.abs(entry1.protein - entry2.protein) / Math.max(entry1.protein, 1);

  return caloriesDiff < 0.15 && proteinDiff < 0.15;
};

export const getFrequentItems = (
  allData: Record<string, FoodEntry[]>,
  meals: Meal[] = [],
  minOccurrences: number = 2,
  maxItems: number = 8,
  similarityThreshold: number = 0.6
): FrequentItem[] => {
  const rawEntries: FoodEntry[] = Object.values(allData).flat();

  if (rawEntries.length === 0) return [];

  const mealsById = new Map(meals.map((meal) => [meal.id, meal]));

  // PARTITION: entries stamped with a known meal_id collapse into ONE meal
  // chip per meal — never shown as their component items. Entries whose meal
  // no longer exists fall through to the individual algorithm.
  const mealOccurrences = new Map<string, Set<string>>(); // mealId -> distinct entry dates
  const allEntries: FoodEntry[] = [];

  for (const entry of rawEntries) {
    if (entry.meal_id && mealsById.has(entry.meal_id)) {
      let dates = mealOccurrences.get(entry.meal_id);
      if (!dates) {
        dates = new Set<string>();
        mealOccurrences.set(entry.meal_id, dates);
      }
      dates.add(entry.entry_date);
    } else {
      allEntries.push(entry);
    }
  }

  const mealChips: FrequentItem[] = [];
  for (const [mealId, dates] of mealOccurrences) {
    if (dates.size < minOccurrences) continue;
    const meal = mealsById.get(mealId)!;
    mealChips.push({
      type: 'meal',
      mealId,
      name: meal.name,
      // Totals reflect the meal's CURRENT definition, so edits propagate
      calories: meal.items.reduce((sum, item) => sum + item.calories, 0),
      protein: Math.round(meal.items.reduce((sum, item) => sum + item.protein, 0) * 10) / 10,
      itemCount: meal.items.length,
      count: dates.size,
    });
  }

  // Group similar items
  const groups: FoodEntry[][] = [];

  for (const entry of allEntries) {
    let addedToGroup = false;

    for (const group of groups) {
      const representative = group[0];

      if (
        calculateSimilarity(entry.name, representative.name) >= similarityThreshold &&
        areNutritionallySimilar(entry, representative)
      ) {
        group.push(entry);
        addedToGroup = true;
        break;
      }
    }

    if (!addedToGroup) {
      groups.push([entry]);
    }
  }

  // Filter groups by minimum occurrences
  const frequentGroups = groups
    .filter(group => group.length >= minOccurrences)
    .map(group => {
      const representative = group[0];
      const avgCalories = Math.round(
        group.reduce((sum, e) => sum + e.calories, 0) / group.length
      );
      const avgProtein = Math.round(
        group.reduce((sum, e) => sum + e.protein, 0) / group.length
      );
      // The optional numbers ride along when the group has them, each
      // averaged over the entries that do. Unknown stays unknown: a group
      // logged entirely before one was tracked carries none (never zero).
      const average = (key: 'carbs' | 'fat' | 'saturated_fat'): number | null => {
        const known = group.filter((e) => isKnown(e[key]));
        return known.length > 0
          ? Math.round((known.reduce((sum, e) => sum + Number(e[key]), 0) / known.length) * 10) / 10
          : null;
      };
      const avgFat = average('fat');

      return {
        type: 'item' as const,
        name: representative.name,
        calories: avgCalories,
        protein: avgProtein,
        carbs: average('carbs'),
        fat: avgFat,
        // Still part of the fat after averaging
        saturated_fat: cleanSaturatedFat(average('saturated_fat'), avgFat),
        image_data: representative.image_data,
        description: representative.description,
        count: group.length,
      };
    });

  // Meals and individual items compete on equal footing by frequency
  return [...mealChips, ...frequentGroups]
    .sort((a, b) => b.count - a.count)
    .slice(0, maxItems);
};
