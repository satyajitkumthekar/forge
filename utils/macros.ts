/**
 * Macros - the one place that knows the five numbers the app tracks about a
 * food (calories, protein, carbs, fat, saturated fat), which of them a
 * person may see, and how the optional three are worded.
 *
 * Calories and protein keep their own places on every screen. Carbs, fat
 * and saturated fat are the optional numbers: off for everyone until staff
 * switch one on, and always shown as one quiet line of text built here, so
 * every screen words and rounds them the same way. Staff can also give each
 * a daily target; only the client's day view shows it, as a thin bar under
 * that number.
 *
 * An optional number can be unknown (null): food logged before the app
 * tracked it, or an estimate that failed. Unknown is never treated as zero,
 * and a total that only covers some of the foods says so.
 *
 * Nothing here talks to the server (see utils/optional-estimate.ts for the
 * one step that does), so the rules are tested on their own in
 * tests/macros.test.mjs.
 */

import type { MacroKey, MacroVisibility, OptionalMacro } from '@/types';

export const MACRO_KEYS: MacroKey[] = ['calories', 'protein', 'carbs', 'fat', 'saturated_fat'];

/** The optional numbers, in the order they are worded */
export const OPTIONAL_MACROS: OptionalMacro[] = ['carbs', 'fat', 'saturated_fat'];

/** `short` labels the staff switches; `name` + `plural` build a sentence */
export const MACRO_LABELS: Record<MacroKey, { short: string; name: string; plural: boolean }> = {
  calories: { short: 'Cal', name: 'Calories', plural: true },
  protein: { short: 'Pro', name: 'Protein', plural: false },
  carbs: { short: 'Carbs', name: 'Carbs', plural: true },
  fat: { short: 'Fat', name: 'Fat', plural: false },
  saturated_fat: { short: 'Sat fat', name: 'Saturated fat', plural: false },
};

/** What everyone gets until staff flip a switch */
export const DEFAULT_MACRO_VISIBILITY: MacroVisibility = {
  calories: true,
  protein: true,
  carbs: false,
  fat: false,
  saturated_fat: false,
};

/** The older single "hide numbers" flag, read as switches */
export const visibilityFromLegacyHidden = (hidden: boolean): MacroVisibility => ({
  ...DEFAULT_MACRO_VISIBILITY,
  calories: !hidden,
  protein: !hidden,
});

/**
 * The profile flags as a visibility. A row from before the switches existed
 * carries none of them, so it falls back to the single flag.
 */
export function visibilityFromFlags(row: {
  show_calories?: boolean | null;
  show_protein?: boolean | null;
  show_carbs?: boolean | null;
  show_fat?: boolean | null;
  show_saturated_fat?: boolean | null;
  macros_hidden?: boolean | null;
}): MacroVisibility {
  const legacy = visibilityFromLegacyHidden(row.macros_hidden === true);
  return {
    calories: row.show_calories ?? legacy.calories,
    protein: row.show_protein ?? legacy.protein,
    carbs: row.show_carbs === true,
    fat: row.show_fat === true,
    saturated_fat: row.show_saturated_fat === true,
  };
}

/** A visibility as the profile flags, for a row that mirrors the database */
export const flagsFromVisibility = (visibility: MacroVisibility) => ({
  show_calories: visibility.calories,
  show_protein: visibility.protein,
  show_carbs: visibility.carbs,
  show_fat: visibility.fat,
  show_saturated_fat: visibility.saturated_fat,
  macros_hidden: !(visibility.calories && visibility.protein),
});

// A copy saved by an older version of the app has no saturated fat switch:
// missing reads as off
export const sameVisibility = (a: MacroVisibility, b: MacroVisibility): boolean =>
  MACRO_KEYS.every((key) => (a[key] === true) === (b[key] === true));

/** The optional numbers this person is shown, in the order they are worded */
export const shownOptional = (visibility: MacroVisibility): OptionalMacro[] =>
  OPTIONAL_MACROS.filter((key) => visibility[key] === true);

export const showsOptional = (visibility: MacroVisibility): boolean => shownOptional(visibility).length > 0;

/** Only the optional switches of a visibility: what staff views go by */
export const onlyOptional = (visibility?: MacroVisibility | null): MacroVisibility => ({
  calories: false,
  protein: false,
  carbs: visibility?.carbs === true,
  fat: visibility?.fat === true,
  saturated_fat: visibility?.saturated_fat === true,
});

// ============================================
// THE OPTIONAL NUMBERS: KNOWN, TOTALLED, WORDED
// ============================================

/** A food's optional numbers: grams, or null or absent when unknown */
export type OptionalNumbers = Partial<Record<OptionalMacro, number | null>>;

const SEPARATOR = ' · ';

/** As said under one food ("12g fat") and in a day's total ("Fat 61g") */
const WORDS: Record<OptionalMacro, { food: string; day: string }> = {
  carbs: { food: 'carbs', day: 'Carbs' },
  fat: { food: 'fat', day: 'Fat' },
  saturated_fat: { food: 'sat fat', day: 'Sat fat' },
};

export const isKnown = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** The numbers this person is shown that the food does not have */
export const missingOptional = (food: OptionalNumbers, visibility: MacroVisibility): OptionalMacro[] =>
  shownOptional(visibility).filter((key) => !isKnown(food[key]));

/**
 * A value from the AI as the database stores it: grams to one decimal, or
 * null when it is missing or nonsense. Never a made-up zero.
 */
export function cleanGrams(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > 9999) return null;
  return Math.round(value * 10) / 10;
}

/**
 * Saturated fat is part of a food's fat. Without a fat number it cannot be
 * checked, and above the fat it cannot be true, so both are unknown; a
 * rounding step over (half a gram) is the fat itself.
 */
export function cleanSaturatedFat(value: unknown, fat: number | null | undefined): number | null {
  const saturated = cleanGrams(value);
  if (saturated === null || !isKnown(fat)) return null;
  if (saturated <= fat) return saturated;
  return saturated - fat <= 0.5 ? fat : null;
}

const grams = (value: number): string => `${Math.round(value)}g`;

/**
 * Under one food: "30g carbs · 12g fat · 4g sat fat", with whichever of
 * them this person is shown and the food has. Null when there is nothing
 * to show.
 */
export function optionalLine(
  food: OptionalNumbers,
  visibility: MacroVisibility,
  keys: OptionalMacro[] = shownOptional(visibility)
): string | null {
  const parts = keys.flatMap((key) => {
    const value = food[key];
    return isKnown(value) ? [`${grams(value)} ${WORDS[key].food}`] : [];
  });
  return parts.length > 0 ? parts.join(SEPARATOR) : null;
}

/** One number in a day's totals: "Sat fat 20g" */
export const dayAmount = (key: OptionalMacro, value: number): string => `${WORDS[key].day} ${grams(value)}`;

/** Under a day's totals: "Carbs 182g · Fat 61g · Sat fat 20g" */
export function optionalTotalLine(totals: Record<OptionalMacro, number>, keys: OptionalMacro[]): string {
  return keys.map((key) => dayAmount(key, totals[key])).join(SEPARATOR);
}

export interface OptionalSummary extends Record<OptionalMacro, number> {
  /** The numbers the totals cover, in the order they are worded */
  keys: OptionalMacro[];
  /** Foods that had those numbers, so went into the totals */
  counted: number;
  /** Every food looked at */
  total: number;
  /** "counting 3 of 5 foods" when the totals only cover some; else null */
  note: string | null;
}

/**
 * The optional numbers across a list of foods, for a line under their
 * totals. A number this person is shown that none of the foods has is left
 * out (a day from before the app tracked it). The rest are totalled over
 * the foods that have all of them, so every number in the line covers the
 * same foods, and the note says so when that is not every food.
 *
 * Null means show no line at all: the viewer's switches are off, or there
 * are foods but nothing to total. An empty list sums to zero.
 */
export function summarizeOptional(foods: OptionalNumbers[], visibility: MacroVisibility): OptionalSummary | null {
  const shown = shownOptional(visibility);
  if (shown.length === 0) return null;

  const total = foods.length;
  const keys = total === 0 ? shown : shown.filter((key) => foods.some((food) => isKnown(food[key])));
  const counted = foods.filter((food) => keys.every((key) => isKnown(food[key])));
  if (total > 0 && (keys.length === 0 || counted.length === 0)) return null;

  const sum = (key: OptionalMacro): number =>
    keys.includes(key) ? counted.reduce((running, food) => running + (food[key] as number), 0) : 0;

  return {
    keys,
    carbs: sum('carbs'),
    fat: sum('fat'),
    saturated_fat: sum('saturated_fat'),
    counted: counted.length,
    total,
    note: counted.length < total ? `counting ${counted.length} of ${total} foods` : null,
  };
}

/**
 * Under a meal's heading or a saved meal's totals: "48g carbs · 18g fat",
 * only when every food in it has the numbers. A partial meal total would
 * read as the whole meal, so it shows nothing instead.
 */
export function groupOptionalLine(foods: OptionalNumbers[], visibility: MacroVisibility): string | null {
  const summary = summarizeOptional(foods, visibility);
  if (!summary || summary.total === 0 || summary.counted < summary.total) return null;
  return optionalLine(summary, visibility, summary.keys);
}

// ============================================
// OPTIONAL TARGETS
// ============================================

/** Grams a day for each optional number, or null for no target */
export type OptionalTargets = Record<OptionalMacro, number | null>;

/** Where each target sits on a person's settings, and on the staff list */
export const TARGET_FIELDS = {
  carbs: 'target_carbs',
  fat: 'target_fat',
  saturated_fat: 'target_saturated_fat',
} as const satisfies Record<OptionalMacro, string>;

type TargetRow = { [field in (typeof TARGET_FIELDS)[OptionalMacro]]?: number | null };

/** A row's targets. Missing (saved by an older copy of the app), zero or nonsense is no target. */
export function optionalTargetsFrom(row: TargetRow | null | undefined): OptionalTargets {
  const read = (key: OptionalMacro): number | null => {
    const value = row?.[TARGET_FIELDS[key]];
    return isKnown(value) && value > 0 ? value : null;
  };
  return { carbs: read('carbs'), fat: read('fat'), saturated_fat: read('saturated_fat') };
}

/** How full a bar is, 0 to 100. Over the target it stays full. */
export const targetPercent = (value: number, target: number): number =>
  target > 0 ? Math.min(100, Math.max(0, (value / target) * 100)) : 0;

/**
 * What staff typed in a target box: whole grams from 1 to 999, null when it
 * was emptied (or set to 0) to clear the target, undefined when it is not a
 * target at all.
 */
export function readTargetGrams(text: string): number | null | undefined {
  const typed = text.trim();
  if (typed === '') return null;
  if (!/^\d+(\.\d+)?\s*g?$/i.test(typed)) return undefined;
  const value = Math.round(parseFloat(typed));
  if (value === 0) return null;
  return value <= 999 ? value : undefined;
}

// ============================================
// SHORTCUTS: WHAT A COPIED FOOD LACKS
// ============================================

const inWords = (names: string[]): string =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/**
 * Shown when a shortcut's food was logged without the optional numbers this
 * person sees: "Logged. Carbs and fat could not be worked out for this one."
 */
export function optionalMissedMessage(visibility: MacroVisibility): string {
  const names = shownOptional(visibility).map((key) => MACRO_LABELS[key].name);
  const said = inWords(names.map((name, index) => (index === 0 ? name : name.toLowerCase())));
  return `Logged. ${said || 'Some numbers'} could not be worked out for this one.`;
}

/**
 * A copied food with the numbers an estimate gave filled in where it had
 * none. A number the food already has is never replaced.
 */
export function withEstimate<T extends OptionalNumbers>(food: T, estimate: OptionalNumbers | null | undefined): T {
  const carbs = isKnown(food.carbs) ? food.carbs : cleanGrams(estimate?.carbs);
  const fat = isKnown(food.fat) ? food.fat : cleanGrams(estimate?.fat);
  const saturated_fat = isKnown(food.saturated_fat)
    ? food.saturated_fat
    : cleanSaturatedFat(estimate?.saturated_fat, fat);
  return { ...food, carbs, fat, saturated_fat };
}
