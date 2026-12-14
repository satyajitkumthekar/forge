/**
 * Tests for kilograms or pounds: the sums in utils/units.ts, the copies of
 * them in the helper files that cannot import it, and the words every screen
 * shows in either unit. Kilograms are what is saved; with nothing said, every
 * helper still answers in kg exactly as before.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LBS_PER_KG, isWeightUnit, liftExample, liftKg, liftMaxWords, liftNumber, liftText, sameLift } from '../utils/units.ts';
import { blockSummary, formatSet, resolveSetEntry, targetText, typedWeightKg, weightText } from '../utils/training.ts';
import { bestLine, finishedLine, foldedLine, lastTimeLabels, planLine, setText, shortSetText } from '../utils/training-workout.ts';
import { changeLabel, exerciseNote, exerciseSummary, setCell, setCompact, setLong, setShort, shownChange, weightValue } from '../utils/training-progress.ts';
import {
  BODY_KG_PLACES,
  WEIGHT_MAX_LBS,
  WEIGHT_MIN_LBS,
  changeDiff,
  changeInDays,
  changeOver,
  changeSentence,
  chartPoints,
  formatWeight,
  parseWeight,
  typedBodyKg,
  weightIn,
  weightProblem,
  weightWords,
} from '../utils/weight.ts';

const tenth = (n) => Math.round(n * 10) / 10;

// ============================================
// THE SUMS
// ============================================

test('a lifted weight shows two decimals in kg and one in lbs', () => {
  assert.equal(liftText(60, 'kg'), '60');
  assert.equal(liftText(61.25, 'kg'), '61.25');
  assert.equal(liftText(60, 'lbs'), '132.3');
  assert.equal(liftText(100, 'lbs'), '220.5');
  assert.equal(liftText(61.23, 'lbs'), '135');
  assert.equal(liftNumber(2.5, 'lbs'), 5.5);
  assert.equal(isWeightUnit('lbs'), true);
  assert.equal(isWeightUnit('stone'), false);
  assert.equal(isWeightUnit(null), false);
});

test('a weight typed in lbs comes back exactly as typed', () => {
  assert.equal(liftKg(135, 'lbs'), 61.23);
  // Every tenth of a pound a bar could weigh
  for (let i = 1; i <= 7000; i++) {
    const lbs = i / 10;
    assert.equal(liftNumber(liftKg(lbs, 'lbs'), 'lbs'), lbs, `${lbs} lbs`);
  }
});

test('in kg nothing is converted or rounded', () => {
  assert.equal(liftKg(61.25, 'kg'), 61.25);
  assert.equal(liftKg(62.5, 'kg', [60]), 62.5);
  assert.equal(typedWeightKg(61.25), 61.25);
});

test('a weight typed back unchanged keeps the exact kilograms it had', () => {
  // 60 kg reads 132.3 lbs; left alone and saved again it is still 60, not 60.01
  assert.equal(liftKg(132.3, 'lbs'), 60.01);
  assert.equal(liftKg(132.3, 'lbs', [60]), 60);
  assert.equal(liftKg(132.3, 'lbs', [null, undefined, 60]), 60);
  // A different number is a new weight
  assert.equal(liftKg(135, 'lbs', [60]), 61.23);
  // Every kg weight a coach might set survives a look in lbs
  for (let i = 1; i <= 800; i++) {
    const kg = i * 0.25;
    assert.equal(liftKg(liftNumber(kg, 'lbs'), 'lbs', [kg]), kg, `${kg} kg`);
  }
});

test('sameLift tells a changed box from one that still shows the saved weight', () => {
  assert.equal(sameLift(60, 60, 'kg'), true);
  assert.equal(sameLift(60.5, 60, 'kg'), false);
  assert.equal(sameLift(132.3, 60, 'lbs'), true);
  assert.equal(sameLift(135, 60, 'lbs'), false);
  assert.equal(sameLift(null, null, 'lbs'), true);
  assert.equal(sameLift(null, 60, 'lbs'), false);
  assert.equal(sameLift(135, null, 'lbs'), false);
});

test('the limit and the example are worded in the unit', () => {
  assert.equal(liftMaxWords('kg'), '1000 kg');
  assert.equal(liftMaxWords('lbs'), '2200 lbs');
  assert.equal(liftExample('kg'), '62.5');
  assert.equal(liftExample('lbs'), '135');
});

test('the helper files do the same sum as utils/units.ts', () => {
  for (const kg of [0.5, 1.25, 2.5, 20, 42.5, 60, 61.23, 61.25, 100, 102.5, 140, 227.3, 999.99]) {
    for (const unit of ['kg', 'lbs']) {
      assert.equal(weightText(kg, unit), liftText(kg, unit), `training ${kg} ${unit}`);
      assert.equal(weightValue(kg, unit), liftNumber(kg, unit), `progress ${kg} ${unit}`);
      assert.equal(shortSetText('weight_reps', { reps: 1, weight_kg: kg, seconds: null }, unit), `${liftText(kg, unit)} × 1`, `workout ${kg} ${unit}`);
    }
    assert.equal(weightIn(kg, 'lbs'), tenth(kg * LBS_PER_KG), `body ${kg}`);
  }
  for (const lbs of [5, 45, 132.3, 135, 225.5, 405]) {
    assert.equal(typedWeightKg(lbs, 'lbs'), liftKg(lbs, 'lbs'));
    assert.equal(typedWeightKg(lbs, 'lbs', [60]), liftKg(lbs, 'lbs', [60]));
  }
});

// ============================================
// TARGETS AND SETS IN WORDS
// ============================================

const set = (weight_kg, reps) => ({ reps, weight_kg, seconds: null });

test('targets read in the unit, and in kg as before', () => {
  const t = { reps_min: 8, reps_max: 10, weight_kg: 60 };
  assert.equal(targetText('weight_reps', t), '8-10 reps @ 60 kg');
  assert.equal(targetText('weight_reps', t, 'kg'), '8-10 reps @ 60 kg');
  assert.equal(targetText('weight_reps', t, 'lbs'), '8-10 reps @ 132.3 lbs');
  assert.equal(targetText('weight_reps', { weight_kg: 100 }, 'lbs'), '220.5 lbs');
  // No weight, or not a weighted exercise: nothing to convert
  assert.equal(targetText('weight_reps', { reps_min: 8 }, 'lbs'), '8 reps');
  assert.equal(targetText('time', { seconds: 45 }, 'lbs'), '45s');
});

test('a workout line reads in the unit', () => {
  const same = { kind: 'weight_reps', sets: [{ reps_min: 8, weight_kg: 60 }, { reps_min: 8, weight_kg: 60 }, { reps_min: 8, weight_kg: 60 }] };
  assert.equal(blockSummary(same), '3 sets × 8 reps @ 60 kg');
  assert.equal(blockSummary(same, 'lbs'), '3 sets × 8 reps @ 132.3 lbs');
  const pyramid = { kind: 'weight_reps', sets: [{ reps_min: 12, weight_kg: 50 }, { reps_min: 10, weight_kg: 55 }, { reps_min: 8, weight_kg: 60 }] };
  assert.equal(blockSummary(pyramid), '3 sets: 12 @ 50, 10 @ 55, 8 @ 60 kg');
  assert.equal(blockSummary(pyramid, 'lbs'), '3 sets: 12 @ 110.2, 10 @ 121.3, 8 @ 132.3 lbs');
  assert.equal(planLine({ ...same, tempo: null }), '3 sets · 8 reps · 60 kg');
  assert.equal(planLine({ ...same, tempo: null }, 'lbs'), '3 sets · 8 reps · 132.3 lbs');
  assert.equal(planLine({ ...pyramid, tempo: null }, 'lbs'), '3 sets · 12, 10, 8 reps · 110.2, 121.3, 132.3 lbs');
  // A walk is its words in any unit
  assert.equal(blockSummary({ kind: 'time', name: 'Walking', text: '20 min at 15 incline', sets: [{ seconds: null }] }, 'lbs'), '20 min at 15 incline');
});

test('logged sets read in the unit', () => {
  assert.equal(formatSet('weight_reps', set(100, 5)), '100 × 5');
  assert.equal(formatSet('weight_reps', set(100, 5), 'lbs'), '220.5 × 5');
  assert.equal(setText('weight_reps', set(100, 5)), '100 kg × 5');
  assert.equal(setText('weight_reps', set(100, 5), 'lbs'), '220.5 lbs × 5');
  assert.equal(shortSetText('weight_reps', set(61.23, 8), 'lbs'), '135 × 8');
  assert.equal(setLong('weight_reps', set(100, 5), 'lbs'), '220.5 lbs × 5');
  assert.equal(setShort('weight_reps', set(100, 5), 'lbs'), '220.5 × 5');
  assert.equal(setCompact('weight_reps', set(100, 5), 'lbs'), '220.5×5');
  assert.deepEqual(setCell('weight_reps', set(100, 5), 'lbs'), { main: '220.5', rest: ' × 5' });
  assert.equal(setLong('weight_reps', set(100, 5)), '100 kg × 5');
  // Reps and time have no unit to change
  assert.equal(setText('reps', set(null, 12), 'lbs'), '12 reps');
  assert.equal(setLong('time', { reps: null, weight_kg: null, seconds: 45 }, 'lbs'), '45s');
});

test('the workout screen lines read in the unit', () => {
  const block = { key: 'a', kind: 'weight_reps', name: 'Back squat', tempo: null, sets: [{ reps_min: 5, weight_kg: 100 }, { reps_min: 5, weight_kg: 100 }] };
  const sets = [
    { block_key: 'a', set_index: 0, reps: 5, weight_kg: 100, seconds: null },
    { block_key: 'a', set_index: 1, reps: 5, weight_kg: 102.5, seconds: null },
  ];
  assert.equal(bestLine('weight_reps', { ...set(100, 8), date: '2026-11-12' }, '2026-12-14', 'lbs'), 'Best set 220.5 lbs × 8 on 12 Nov');
  assert.equal(bestLine('weight_reps', { ...set(100, 8), date: '2026-11-12' }, '2026-12-14'), 'Best set 100 kg × 8 on 12 Nov');
  assert.equal(finishedLine(block, sets, 0, 'lbs'), 'Top set 226 lbs × 5 · 2 of 2 sets');
  assert.equal(finishedLine(block, sets), 'Top set 102.5 kg × 5 · 2 of 2 sets');
  assert.equal(foldedLine(block, [sets[0]], 0, 'lbs'), '2 sets · 5 reps · 220.5 lbs · 1 of 2 done');
  const picker = lastTimeLabels([{ exercise_id: 'x', kind: 'weight_reps', sessions: [{ date: '2026-12-01', sets: [set(100, 5)] }] }], 'lbs');
  assert.deepEqual(picker, { x: 'last time 220.5 × 5' });
});

// ============================================
// TYPING A SET
// ============================================

test('a set typed in lbs is saved in kilograms', () => {
  const typed = (kg, reps = '5') => ({ reps, kg, seconds: '' });
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, typed('135'), 'lbs'), { ok: true, set: { reps: 5, weight_kg: 61.23, seconds: null } });
  // kg, as before
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, typed('62.5')), { ok: true, set: { reps: 5, weight_kg: 62.5, seconds: null } });
  // A blank box means the coach's target, in its exact kilograms
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 5, weight_kg: 60 }, typed(''), 'lbs'), { ok: true, set: { reps: 5, weight_kg: 60, seconds: null } });
  // The target typed out as it reads in lbs is still the target
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 5, weight_kg: 60 }, typed('132.3'), 'lbs'), { ok: true, set: { reps: 5, weight_kg: 60, seconds: null } });
  // A saved set left alone, with only its reps changed
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, typed('226', '6'), 'lbs', [102.5]), { ok: true, set: { reps: 6, weight_kg: 102.5, seconds: null } });
});

test('a bad weight is explained in the unit', () => {
  const typed = (kg) => ({ reps: '5', kg, seconds: '' });
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, typed('abc'), 'lbs'), { ok: false, error: 'Weight should be a number, like 135.' });
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, typed('abc')), { ok: false, error: 'Weight should be a number, like 62.5.' });
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, typed('2300'), 'lbs'), { ok: false, error: 'Weight goes up to 2200 lbs.' });
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, typed('1001')), { ok: false, error: 'Weight goes up to 1000 kg.' });
  // 2200 lbs is under the limit, and so is 1000 kg
  assert.equal(resolveSetEntry('weight_reps', undefined, typed('2200'), 'lbs').ok, true);
  assert.equal(resolveSetEntry('weight_reps', undefined, typed('1000')).ok, true);
});

// ============================================
// PROGRESS
// ============================================

const progressExercise = {
  kind: 'weight_reps',
  sessions: [
    { session_id: 'a', date: '2026-11-01', sets: [set(60, 8)] },
    { session_id: 'b', date: '2026-12-01', sets: [set(67.5, 8)] },
  ],
};

test('how far an exercise moved reads in the unit and adds up on screen', () => {
  const summary = exerciseSummary(progressExercise, null);
  assert.equal(changeLabel(summary), '↑ 7.5 kg');
  // 132.3 to 148.8 lbs: the gap between the two numbers shown
  assert.equal(liftText(60, 'lbs'), '132.3');
  assert.equal(liftText(67.5, 'lbs'), '148.8');
  assert.equal(shownChange(summary, 'lbs'), 16.5);
  assert.equal(changeLabel(summary, false, 'lbs'), '↑ 16.5 lbs');
  assert.equal(exerciseNote(summary, 'weight_reps', false, '2026-12-14', 'lbs'), '↑ 16.5 lbs since 1 Nov · best ever');
  assert.equal(exerciseNote(summary, 'weight_reps', false, '2026-12-14'), '↑ 7.5 kg since 1 Nov · best ever');
});

test('reps and seconds are never converted', () => {
  const reps = exerciseSummary({ kind: 'reps', sessions: [
    { session_id: 'a', date: '2026-11-01', sets: [set(null, 10)] },
    { session_id: 'b', date: '2026-12-01', sets: [set(null, 12)] },
  ] }, null);
  assert.equal(changeLabel(reps, false, 'lbs'), '↑ 2 reps');
  assert.equal(shownChange(reps, 'lbs'), 2);
});

// ============================================
// BODY WEIGHT
// ============================================

test('a weigh-in reads in the unit, one decimal like a scale', () => {
  assert.equal(formatWeight(72.4), '72.4');
  assert.equal(formatWeight(72, 'kg'), '72.0');
  assert.equal(formatWeight(72.4, 'lbs'), '159.6');
  assert.equal(weightWords(72.4), '72.4 kg');
  assert.equal(weightWords(72.4, 'lbs'), '159.6 lbs');
  assert.equal(weightWords(75, 'lbs'), '165.3 lbs');
});

test('the limits are checked in the unit that was typed', () => {
  assert.equal(weightProblem('72.4'), null);
  assert.equal(weightProblem('19.9'), 'Enter a weight between 20 and 300 kg');
  assert.equal(weightProblem('159.6', 'lbs'), null);
  assert.equal(weightProblem(String(WEIGHT_MIN_LBS), 'lbs'), null);
  assert.equal(weightProblem(String(WEIGHT_MAX_LBS), 'lbs'), null);
  assert.equal(weightProblem('44.9', 'lbs'), 'Enter a weight between 45 and 661 lbs');
  assert.equal(weightProblem('661.1', 'lbs'), 'Enter a weight between 45 and 661 lbs');
  assert.equal(weightProblem('abc', 'lbs'), 'Enter a number, like 159.6');
  assert.equal(weightProblem('abc'), 'Enter a number, like 72.4');
  assert.equal(weightProblem('', 'lbs'), 'Enter your weight');
  // Whatever passes in lbs is inside the database's 20 to 300 kg
  assert.ok(typedBodyKg(WEIGHT_MIN_LBS, 'lbs') >= 20);
  assert.ok(typedBodyKg(WEIGHT_MAX_LBS, 'lbs') <= 300);
});

test('a weigh-in typed in lbs is saved in kilograms', () => {
  assert.equal(typedBodyKg(72.4), 72.4);
  assert.equal(typedBodyKg(72.4, 'kg', 70), 72.4);
  // Opened in lbs and saved again without a change: the saved kilograms stay
  assert.equal(typedBodyKg(159.6, 'lbs', 72.4), 72.4);
  // Two decimals of a kilogram hold every tenth of a pound exactly
  assert.equal(BODY_KG_PLACES, 2);
  assert.equal(typedBodyKg(165.4, 'lbs'), 75.02);
  assert.equal(weightWords(typedBodyKg(165.4, 'lbs'), 'lbs'), '165.4 lbs');
  for (let i = WEIGHT_MIN_LBS * 10; i <= WEIGHT_MAX_LBS * 10; i++) {
    const lbs = i / 10;
    const kg = typedBodyKg(lbs, 'lbs');
    assert.equal(weightIn(kg, 'lbs'), lbs, `${lbs} lbs`);
    assert.equal(kg, Math.round(kg * 100) / 100, `${lbs} lbs is saved with two decimals`);
    assert.ok(kg >= 20 && kg <= 300, `${lbs} lbs is inside the database's range`);
  }
});

test('a weigh-in typed in lbs still reads with one decimal in kg', () => {
  // 165.4 lbs is saved as 75.02 kg; in kg it reads like a scale
  assert.equal(weightIn(75.02), 75);
  assert.equal(weightWords(75.02), '75.0 kg');
  // Opened in kg and saved again without a change: the 75.02 stays, so it still reads 165.4 lbs
  assert.equal(typedBodyKg(75, 'kg', 75.02), 75.02);
  assert.equal(weightWords(typedBodyKg(75, 'kg', 75.02), 'lbs'), '165.4 lbs');
  // A different number typed in kg replaces it
  assert.equal(typedBodyKg(75.1, 'kg', 75.02), 75.1);
  // The change in kg is the gap between the two numbers on screen
  const change = changeOver(
    [
      { date: '2026-12-01', kg: 75.04 },
      { date: '2026-12-10', kg: 74.96 },
    ],
    30,
  );
  assert.equal(weightWords(change.from.kg), '75.0 kg');
  assert.equal(weightWords(change.to.kg), '75.0 kg');
  assert.equal(change.diff, 0);
  assert.equal(changeSentence(change), 'No change since 1 Dec');
});

test('the change over a month reads in the unit and adds up on screen', () => {
  const points = [
    { date: '2026-11-20', kg: 73.8 },
    { date: '2026-12-14', kg: 72.4 },
  ];
  const change = changeOver(points, 30);
  assert.equal(changeSentence(change), 'Down 1.4 kg since 20 Nov');
  assert.equal(changeInDays(change, 30), 'down 1.4 kg in 30 days');
  // 162.7 to 159.6 lbs
  assert.equal(formatWeight(73.8, 'lbs'), '162.7');
  assert.equal(changeDiff(change, 'lbs'), -3.1);
  assert.equal(changeSentence(change, 'lbs'), 'Down 3.1 lbs since 20 Nov');
  assert.equal(changeInDays(change, 30, 'lbs'), 'down 3.1 lbs in 30 days');
  assert.deepEqual(chartPoints(points, 'lbs'), [
    { date: '2026-11-20', value: 162.7, label: '162.7 lbs' },
    { date: '2026-12-14', value: 159.6, label: '159.6 lbs' },
  ]);
  assert.deepEqual(chartPoints(points), [
    { date: '2026-11-20', value: 73.8, label: '73.8 kg' },
    { date: '2026-12-14', value: 72.4, label: '72.4 kg' },
  ]);
  assert.equal(parseWeight('159,6'), 159.6);
});
