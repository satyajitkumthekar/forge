/**
 * Tests for the Week view's lines: where a workout sits when it was done on
 * another day, and what each line says.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTag, splitTags, startsToday, trainedOn, weekLine } from '../utils/training-week.ts';

const DAYS = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
const [MON, TUE, WED, THU, FRI] = DAYS;

const workout = (planned_date, session_date, status = 'planned', sets = 0) => ({
  planned_date,
  session_date,
  status,
  sets: Array.from({ length: sets }, () => ({})),
});

test("Friday's workout done on Wednesday stays on Friday's line", () => {
  assert.equal(weekLine(workout(FRI, WED, 'done', 3), DAYS), FRI);
  assert.equal(weekLine(workout(FRI, WED, 'planned', 1), DAYS), FRI);
});

test('a workout only moved goes where it was moved', () => {
  assert.equal(weekLine(workout(FRI, WED), DAYS), WED);
});

test('one planned for another week shows on the day it was done', () => {
  assert.equal(weekLine(workout('2027-01-04', WED, 'done', 3), DAYS), WED);
});

test('a line says done, and on which day when it was another', () => {
  assert.deepEqual(lineTag([workout(MON, MON, 'done', 3)], MON, WED), { kind: 'done', on: null });
  assert.deepEqual(lineTag([workout(FRI, WED, 'done', 3)], FRI, WED), { kind: 'done', on: WED });
});

test('a line says missed only for a day gone by with something still to do', () => {
  assert.deepEqual(lineTag([workout(TUE, TUE)], TUE, WED), { kind: 'missed' });
  assert.deepEqual(lineTag([workout(WED, WED)], WED, WED), { kind: 'today' });
  assert.equal(lineTag([workout(THU, THU)], THU, WED), null);
  assert.equal(lineTag([], TUE, WED), null);
});

test('a workout begun says so, whatever the day', () => {
  assert.deepEqual(lineTag([workout(TUE, TUE, 'planned', 2)], TUE, WED), { kind: 'progress' });
});

test('a removed workout says nothing', () => {
  assert.equal(lineTag([workout(TUE, TUE, 'removed')], TUE, WED), null);
});

test('only an untouched workout from another day becomes today’s when started', () => {
  assert.equal(startsToday(workout(FRI, FRI), WED), true);
  assert.equal(startsToday(workout(TUE, TUE), WED), true);
  assert.equal(startsToday(workout(WED, WED), WED), false);
  assert.equal(startsToday(workout(TUE, TUE, 'planned', 1), WED), false);
  assert.equal(startsToday(workout(TUE, TUE, 'done', 3), WED), false);
});

test('two workouts on a line say for themselves when only one is done', () => {
  const done = workout(FRI, THU, 'done', 3);
  const run = workout(THU, FRI);
  assert.deepEqual(splitTags([done, run], FRI, THU), [{ kind: 'done', on: THU }, null]);
  assert.deepEqual(splitTags([workout(TUE, TUE, 'planned', 1), workout(TUE, TUE)], TUE, WED), [{ kind: 'progress' }, null]);
  assert.equal(splitTags([workout(TUE, TUE, 'done', 3), workout(TUE, TUE, 'done', 1)], TUE, WED), null);
  assert.equal(splitTags([workout(WED, WED), workout(WED, WED)], WED, WED), null);
  assert.equal(splitTags([done, workout(FRI, FRI, 'removed')], FRI, THU), null);
});

test('a day counts as trained even when the workout sits on another line', () => {
  assert.equal(trainedOn([workout(FRI, THU, 'done', 3)], THU), true);
  assert.equal(trainedOn([workout(FRI, THU, 'planned', 1)], THU), true);
  assert.equal(trainedOn([workout(FRI, THU)], THU), false);
  assert.equal(trainedOn([workout(FRI, THU, 'done', 3)], FRI), false);
});
