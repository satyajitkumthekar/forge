/**
 * Tests for the Calendar view: which days it shows, how they fall into weeks,
 * how a long look back is asked for, and which workouts become today's when
 * started.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarWeeks, inPieces, startsToday, weekName, WEEKS_BACK } from '../utils/training.ts';

const SAT = '2026-12-26';

test('it opens on last week, this week and the next, whatever day it is', () => {
  const weeks = ['2026-12-14', '2026-12-21', '2026-12-28'];
  assert.deepEqual(calendarWeeks('2026-12-21', WEEKS_BACK), weeks);
  assert.deepEqual(calendarWeeks(SAT, WEEKS_BACK), weeks);
  assert.deepEqual(calendarWeeks('2026-12-27', WEEKS_BACK), weeks);
});

test('7 days more are one week further back, and no further ahead', () => {
  assert.deepEqual(calendarWeeks(SAT, WEEKS_BACK + 1), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
});

test('only the weeks around today have a name', () => {
  assert.equal(weekName('2026-12-21', SAT), 'This week');
  assert.equal(weekName('2026-12-28', SAT), 'Next week');
  assert.equal(weekName('2026-12-14', SAT), 'Last week');
  assert.equal(weekName('2026-12-07', SAT), null);
});

test('a long look back is asked for in pieces the server takes, with no day missed or asked twice', () => {
  assert.deepEqual(inPieces('2026-12-12', '2026-12-18'), [{ from: '2026-12-12', to: '2026-12-18' }]);
  assert.deepEqual(inPieces('2026-08-01', '2026-12-18'), [
    { from: '2026-08-01', to: '2026-09-25' },
    { from: '2026-09-26', to: '2026-11-20' },
    { from: '2026-11-21', to: '2026-12-18' },
  ]);
  assert.deepEqual(inPieces('2026-10-24', '2026-12-18'), [{ from: '2026-10-24', to: '2026-12-18' }]);
});

const workout = (session_date, status = 'planned', sets = 0) => ({
  session_date,
  status,
  sets: Array.from({ length: sets }, () => ({})),
});

test('only an untouched workout from another day becomes today’s when started', () => {
  assert.equal(startsToday(workout('2026-12-28'), SAT), true);
  assert.equal(startsToday(workout('2026-12-23'), SAT), true);
  assert.equal(startsToday(workout(SAT), SAT), false);
  assert.equal(startsToday(workout('2026-12-23', 'planned', 1), SAT), false);
  assert.equal(startsToday(workout('2026-12-23', 'done', 3), SAT), false);
  assert.equal(startsToday(workout('2026-12-23', 'removed'), SAT), false);
});
