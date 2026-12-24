/**
 * Tests for the Week view's lines: what each one says, and which workouts
 * become today's when started.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTag, splitTags, startsToday } from '../utils/training-week.ts';

const [MON, TUE, WED, THU, FRI] = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01'];

const workout = (planned_date, session_date, status = 'planned', sets = 0) => ({
  planned_date,
  session_date,
  status,
  sets: Array.from({ length: sets }, () => ({})),
});

test('a line says done when everything on it is', () => {
  assert.deepEqual(lineTag([workout(MON, MON, 'done', 3)], MON, WED), { kind: 'done' });
  assert.deepEqual(lineTag([workout(FRI, WED, 'done', 3)], WED, WED), { kind: 'done' });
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
  const run = workout(THU, THU);
  assert.deepEqual(splitTags([done, run], THU, THU), [{ kind: 'done' }, null]);
  assert.deepEqual(splitTags([workout(TUE, TUE, 'planned', 1), workout(TUE, TUE)], TUE, WED), [{ kind: 'progress' }, null]);
  assert.equal(splitTags([workout(TUE, TUE, 'done', 3), workout(TUE, TUE, 'done', 1)], TUE, WED), null);
  assert.equal(splitTags([workout(WED, WED), workout(WED, WED)], WED, WED), null);
  assert.equal(splitTags([done, workout(THU, THU, 'removed')], THU, THU), null);
});
