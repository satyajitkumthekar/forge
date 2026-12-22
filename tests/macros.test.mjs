/**
 * Tests for the optional numbers (carbs, fat, saturated fat): who is shown
 * which, how they are worded, and how they are totalled when only some of
 * the foods have them.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MACRO_VISIBILITY,
  MACRO_KEYS,
  MACRO_LABELS,
  cleanSaturatedFat,
  dayAmount,
  flagsFromVisibility,
  groupOptionalLine,
  missingOptional,
  onlyOptional,
  optionalLine,
  optionalMissedMessage,
  optionalTargetsFrom,
  optionalTotalLine,
  readTargetGrams,
  sameVisibility,
  showsOptional,
  summarizeOptional,
  targetPercent,
  visibilityFromFlags,
  visibilityFromLegacyHidden,
  withEstimate,
} from '../utils/macros.ts';

const see = (...keys) => ({ ...DEFAULT_MACRO_VISIBILITY, ...Object.fromEntries(keys.map((key) => [key, true])) });
const ALL = see('carbs', 'fat', 'saturated_fat');

// Food logged before any optional number, before saturated fat, and after it
const oldest = { name: 'Poha', calories: 250, protein: 5 };
const older = { name: 'Dal', calories: 190, protein: 10, carbs: 26, fat: 5, saturated_fat: null };
const paneer = { name: 'Paneer bhurji', calories: 320, protein: 18, carbs: 6, fat: 24, saturated_fat: 14 };
const roti = { name: '2 rotis', calories: 200, protein: 6, carbs: 40, fat: 2, saturated_fat: 0.4 };

test('saturated fat is a fifth switch, off for everyone until staff turn it on', () => {
  assert.deepEqual(MACRO_KEYS, ['calories', 'protein', 'carbs', 'fat', 'saturated_fat']);
  assert.deepEqual(DEFAULT_MACRO_VISIBILITY, { calories: true, protein: true, carbs: false, fat: false, saturated_fat: false });
  assert.equal(MACRO_LABELS.saturated_fat.short, 'Sat fat');
  assert.equal(MACRO_LABELS.saturated_fat.name, 'Saturated fat');

  // A profile from before the switch existed: off
  assert.equal(visibilityFromFlags({ show_calories: true, show_protein: true, show_carbs: true, show_fat: true }).saturated_fat, false);
  assert.equal(visibilityFromFlags({ show_saturated_fat: null }).saturated_fat, false);
  assert.equal(visibilityFromFlags({ show_saturated_fat: true }).saturated_fat, true);
  assert.equal(visibilityFromLegacyHidden(true).saturated_fat, false);
  assert.equal(visibilityFromLegacyHidden(false).saturated_fat, false);
});

test('switches round trip through the profile fields', () => {
  for (const visibility of [DEFAULT_MACRO_VISIBILITY, ALL, see('saturated_fat'), { ...ALL, calories: false }]) {
    assert.deepEqual(visibilityFromFlags(flagsFromVisibility(visibility)), visibility);
  }
  assert.equal(flagsFromVisibility({ ...ALL, protein: false }).macros_hidden, true);
  assert.equal(flagsFromVisibility(ALL).macros_hidden, false);
});

test('a copy saved by an older app, with no saturated fat switch, reads as off', () => {
  const cached = { calories: true, protein: true, carbs: true, fat: false };
  assert.equal(sameVisibility(cached, see('carbs')), true);
  assert.equal(sameVisibility(cached, see('carbs', 'saturated_fat')), false);
  assert.equal(showsOptional(cached), true);
  assert.equal(showsOptional({ calories: true, protein: true }), false);
});

test('staff views go by the optional switches only', () => {
  assert.deepEqual(onlyOptional(see('saturated_fat')), { calories: false, protein: false, carbs: false, fat: false, saturated_fat: true });
  assert.deepEqual(onlyOptional(undefined), { calories: false, protein: false, carbs: false, fat: false, saturated_fat: false });
});

test('one food: only what the person is shown and the food has', () => {
  assert.equal(optionalLine(paneer, ALL), '6g carbs · 24g fat · 14g sat fat');
  assert.equal(optionalLine(paneer, see('carbs', 'fat')), '6g carbs · 24g fat');
  assert.equal(optionalLine(paneer, see('saturated_fat')), '14g sat fat');
  assert.equal(optionalLine(roti, ALL), '40g carbs · 2g fat · 0g sat fat');
  // Logged before saturated fat was tracked: the rest still shows
  assert.equal(optionalLine(older, ALL), '26g carbs · 5g fat');
  assert.equal(optionalLine(older, see('saturated_fat')), null);
  assert.equal(optionalLine(oldest, ALL), null);
  assert.equal(optionalLine(paneer, DEFAULT_MACRO_VISIBILITY), null);
});

test('a day with every number: one line, no note', () => {
  const summary = summarizeOptional([paneer, roti], ALL);
  assert.deepEqual(summary.keys, ['carbs', 'fat', 'saturated_fat']);
  assert.equal(optionalTotalLine(summary, summary.keys), 'Carbs 46g · Fat 26g · Sat fat 14g');
  assert.equal(summary.note, null);
  assert.equal(optionalTotalLine(summarizeOptional([paneer, roti], see('saturated_fat')), ['saturated_fat']), 'Sat fat 14g');
});

test('with saturated fat off, carbs and fat total exactly as before', () => {
  const shown = see('carbs', 'fat');
  const summary = summarizeOptional([older, paneer, oldest], shown);
  assert.deepEqual(summary.keys, ['carbs', 'fat']);
  assert.deepEqual([summary.carbs, summary.fat, summary.counted, summary.total], [32, 29, 2, 3]);
  assert.equal(summary.note, 'counting 2 of 3 foods');
  assert.equal(summarizeOptional([oldest], shown), null);
  assert.equal(summarizeOptional([older, paneer], DEFAULT_MACRO_VISIBILITY), null);
});

test('a day from before saturated fat was tracked keeps its carbs and fat', () => {
  const summary = summarizeOptional([older, { ...older, name: 'Rice', carbs: 46, fat: 0.5 }], ALL);
  assert.deepEqual(summary.keys, ['carbs', 'fat']);
  assert.equal(optionalTotalLine(summary, summary.keys), 'Carbs 72g · Fat 6g');
  assert.equal(summary.note, null);
  // Someone shown only saturated fat has nothing to see on that day
  assert.equal(summarizeOptional([older], see('saturated_fat')), null);
});

test('a day where only some food has saturated fat totals the foods that have everything, and says so', () => {
  const summary = summarizeOptional([older, paneer, roti], ALL);
  assert.deepEqual(summary.keys, ['carbs', 'fat', 'saturated_fat']);
  assert.deepEqual([summary.carbs, summary.fat, summary.saturated_fat], [46, 26, 14.4]);
  assert.equal(summary.note, 'counting 2 of 3 foods');
});

test('an empty day reads zero for each number the person is shown', () => {
  const summary = summarizeOptional([], ALL);
  assert.equal(optionalTotalLine(summary, summary.keys), 'Carbs 0g · Fat 0g · Sat fat 0g');
  assert.equal(summary.note, null);
});

test('a meal shows its line only when every food has the numbers', () => {
  assert.equal(groupOptionalLine([paneer, roti], ALL), '46g carbs · 26g fat · 14g sat fat');
  assert.equal(groupOptionalLine([paneer, roti], see('saturated_fat')), '14g sat fat');
  // A meal from before saturated fat: carbs and fat as before
  assert.equal(groupOptionalLine([older, older], ALL), '52g carbs · 10g fat');
  // A partial total would read as the whole meal
  assert.equal(groupOptionalLine([older, paneer], ALL), null);
  assert.equal(groupOptionalLine([paneer, oldest], see('carbs', 'fat')), null);
  assert.equal(groupOptionalLine([], ALL), null);
});

test('saturated fat is never more than the fat it is part of', () => {
  assert.equal(cleanSaturatedFat(4.26, 12), 4.3);
  assert.equal(cleanSaturatedFat(0, 0), 0);
  // A rounding step over is the fat itself
  assert.equal(cleanSaturatedFat(5.4, 5), 5);
  // Above the fat it cannot be true, and without a fat number it cannot be checked
  assert.equal(cleanSaturatedFat(20, 5), null);
  assert.equal(cleanSaturatedFat(3, null), null);
  assert.equal(cleanSaturatedFat(3, undefined), null);
  for (const nonsense of [null, undefined, '3', -1, NaN, Infinity, 10000]) {
    assert.equal(cleanSaturatedFat(nonsense, 50), null, String(nonsense));
  }
});

test('a shortcut asks only for a number the person is shown and the food lacks', () => {
  assert.deepEqual(missingOptional(older, see('carbs', 'fat')), []);
  assert.deepEqual(missingOptional(older, ALL), ['saturated_fat']);
  assert.deepEqual(missingOptional(oldest, see('carbs')), ['carbs']);
  assert.deepEqual(missingOptional(oldest, DEFAULT_MACRO_VISIBILITY), []);
  assert.deepEqual(missingOptional(paneer, ALL), []);
});

test('an estimate fills what a copied food lacks and never replaces what it has', () => {
  const estimate = { carbs: 30, fat: 9, saturated_fat: 2.26 };
  assert.deepEqual(withEstimate(older, estimate), { ...older, saturated_fat: 2.3 });
  assert.deepEqual(withEstimate(oldest, estimate), { ...oldest, carbs: 30, fat: 9, saturated_fat: 2.3 });
  assert.deepEqual(withEstimate(paneer, estimate), paneer);
  // Fitted to the fat the food already has, not the estimate's
  assert.equal(withEstimate(older, { carbs: 30, fat: 40, saturated_fat: 12 }).saturated_fat, null);
  // Nothing usable came back: unknown stays unknown, never zero
  assert.deepEqual(withEstimate(oldest, null), { ...oldest, carbs: null, fat: null, saturated_fat: null });
  assert.deepEqual(withEstimate(older, { saturated_fat: 'x' }), older);
});

test('the missed message names what the person is shown, in plain words', () => {
  assert.equal(optionalMissedMessage(see('carbs', 'fat')), 'Logged. Carbs and fat could not be worked out for this one.');
  assert.equal(optionalMissedMessage(see('saturated_fat')), 'Logged. Saturated fat could not be worked out for this one.');
  assert.equal(optionalMissedMessage(ALL), 'Logged. Carbs, fat and saturated fat could not be worked out for this one.');
  for (const visibility of [see('carbs'), see('fat', 'saturated_fat'), ALL]) {
    assert.equal(/[‒-―]/.test(optionalMissedMessage(visibility)), false);
  }
});

test('a target is read from a row, and anything else is no target', () => {
  const none = { carbs: null, fat: null, saturated_fat: null };
  assert.deepEqual(optionalTargetsFrom({ target_fat: 55, target_saturated_fat: 20 }), { carbs: null, fat: 55, saturated_fat: 20 });
  // Settings saved by an older copy of the app, or before anything loaded
  for (const row of [null, undefined, {}, { target_carbs: null }, { target_carbs: 0 }, { target_carbs: '200' }]) {
    assert.deepEqual(optionalTargetsFrom(row), none);
  }
});

test('a bar fills up to the target and stays full past it', () => {
  assert.equal(targetPercent(0, 55), 0);
  assert.equal(targetPercent(11, 55), 20);
  assert.equal(targetPercent(55, 55), 100);
  assert.equal(targetPercent(90, 55), 100);
  assert.equal(targetPercent(10, 0), 0);
});

test('a target box takes whole grams, empties to none, and refuses the rest', () => {
  assert.equal(readTargetGrams('55'), 55);
  assert.equal(readTargetGrams(' 55g '), 55);
  assert.equal(readTargetGrams('55.6'), 56);
  assert.equal(readTargetGrams('999'), 999);
  for (const cleared of ['', '   ', '0']) assert.equal(readTargetGrams(cleared), null);
  for (const refused of ['1000', '-5', 'abc', '5e2', '12 kcal', '1,5']) assert.equal(readTargetGrams(refused), undefined, refused);
});

test('one number of the day is worded as it is in the line', () => {
  assert.equal(dayAmount('saturated_fat', 14.4), 'Sat fat 14g');
  assert.equal(optionalTotalLine({ carbs: 1, fat: 48, saturated_fat: 14.4 }, ['fat', 'saturated_fat']), 'Fat 48g · Sat fat 14g');
});
