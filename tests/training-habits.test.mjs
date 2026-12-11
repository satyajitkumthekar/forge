/**
 * Tests for the habit helpers: which habits are due on a day (weekdays, the
 * habit's from and until, the program's dates), ticking days, a day's counts,
 * the 28-day counts (they must match training_progress stats.habits), the
 * editor checks and new ids.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canTickOn,
  editableHabits,
  HABIT_LIMITS,
  habitCounts,
  habitDayCounts,
  habitDaysLabel,
  habitDueOn,
  habitItemsOfClientHabits,
  habitsDueOn,
  habitsProblem,
  isHandTicked,
  isTicked,
  newUuid,
} from '../utils/training-habits.ts';

const TODAY = '2026-12-10'; // a Thursday (ISO weekday 4)
const KA = 'aaaaaaaa-0000-4000-8000-000000000001';
const KB = 'bbbbbbbb-0000-4000-8000-000000000002';
const KC = 'cccccccc-0000-4000-8000-000000000003';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A running program whose "Walk" habit changed days today: the server ended
// the old entry (KA, every day) today and started a copy (KB, Thu to Sun).
const P2 = { id: 'p2', start_date: '2026-12-09', end_date: '2027-02-02' };
const SPLIT = [
  { client_program_id: 'p2', key: KB, name: 'Walk', days: [4, 5, 6, 7], from: TODAY, until: null },
  { client_program_id: 'p2', key: KA, name: 'Walk', days: [1, 2, 3, 4, 5, 6, 7], from: '2026-12-09', until: TODAY },
];
const SPLIT_TICKS = [
  { client_program_id: 'p2', habit_key: KA, log_date: '2026-12-09' },
  { client_program_id: 'p2', habit_key: KB, log_date: TODAY },
];

test('due: weekdays, from (inclusive), until (exclusive) and the program dates', () => {
  const program = { start_date: '2026-12-07', end_date: '2026-12-20' };
  const mwf = { days: [1, 3, 5], from: '2026-12-07', until: null };
  assert.equal(habitDueOn(mwf, program, '2026-12-07'), true); // Monday
  assert.equal(habitDueOn(mwf, program, '2026-12-08'), false); // Tuesday
  assert.equal(habitDueOn(mwf, program, '2026-12-09'), true);
  assert.equal(habitDueOn(mwf, program, '2026-12-11'), true);

  const fromWed = { days: [1, 3, 5], from: '2026-12-09' };
  assert.equal(habitDueOn(fromWed, program, '2026-12-07'), false);
  assert.equal(habitDueOn(fromWed, program, '2026-12-09'), true);

  const untilMon = { days: [1, 3, 5], from: '2026-12-07', until: '2026-12-14' };
  assert.equal(habitDueOn(untilMon, program, '2026-12-11'), true);
  assert.equal(habitDueOn(untilMon, program, '2026-12-14'), false);

  const sundays = { days: [7], from: '2026-12-07' };
  assert.equal(habitDueOn(sundays, program, '2026-12-20'), true); // the last day counts
  assert.equal(habitDueOn(sundays, program, '2026-12-27'), false); // after the end
  assert.equal(habitDueOn(sundays, program, '2026-12-06'), false); // before the start

  // A library program's habit has no from: it counts from the program's start
  assert.equal(habitDueOn({ days: [1] }, program, '2026-12-07'), true);
  // A program ended before it began never counts
  assert.equal(habitDueOn(mwf, { start_date: '2026-12-07', end_date: '2026-12-06' }, '2026-12-07'), false);
});

test('ticks: today and the 6 days before, keys in any case', () => {
  assert.equal(canTickOn(TODAY, TODAY), true);
  assert.equal(canTickOn('2026-12-04', TODAY), true);
  assert.equal(canTickOn('2026-12-03', TODAY), false);
  assert.equal(canTickOn('2026-12-11', TODAY), false);
  assert.equal(HABIT_LIMITS.tickDaysBack, 6);
  assert.equal(isTicked(SPLIT_TICKS, 'p2', KB.toUpperCase(), TODAY), true);
  assert.equal(isTicked(SPLIT_TICKS, 'p1', KB, TODAY), false);
});

test('a day: the habits due, in order, with their ticks', () => {
  const other = { id: 'p0', start_date: '2026-12-01', end_date: '2026-11-30' }; // cancelled
  const items = [...SPLIT, { client_program_id: 'p0', key: KC, name: 'Stretch', days: [4], from: '2026-12-01', until: null }];
  assert.deepEqual(habitsDueOn(items, [P2, other], SPLIT_TICKS, TODAY), [
    { client_program_id: 'p2', key: KB, client_habit_id: null, origin: 'program', name: 'Walk', done: true },
  ]);
  assert.deepEqual(habitsDueOn(items, [P2, other], SPLIT_TICKS, '2026-12-09').map((h) => [h.key, h.done]), [[KA, true]]);
  assert.deepEqual(habitDayCounts(items, [P2, other], SPLIT_TICKS, TODAY), { done: 1, due: 1 });
  assert.deepEqual(habitDayCounts(items, [P2, other], SPLIT_TICKS, '2026-12-11'), { done: 0, due: 1 });
  assert.deepEqual(habitDayCounts(items, [P2, other], SPLIT_TICKS, '2026-12-14'), { done: 0, due: 0 }); // Monday
  // A habit whose program isn't in the list is never due
  assert.deepEqual(habitsDueOn(items, [], SPLIT_TICKS, TODAY), []);
});

test('28 days: a habit whose days changed counts as one, as training_progress does', () => {
  // The server rehearsal returned [{ name: Walk, done: 2, due: 2 }] for this
  assert.deepEqual(habitCounts(SPLIT, [P2], SPLIT_TICKS, TODAY), [{ name: 'Walk', done: 2, due: 2 }]);
});

test('28 days: today counts once ticked, earlier days always, outside days never', () => {
  const program = { id: 'p', start_date: '2026-12-07', end_date: '2027-01-31' };
  const every = { client_program_id: 'p', key: KA, name: 'Water', days: [1, 2, 3, 4, 5, 6, 7], from: '2026-12-07', until: null };
  const ticks = [
    { client_program_id: 'p', habit_key: KA, log_date: '2026-12-07' },
    { client_program_id: 'p', habit_key: KA, log_date: '2026-12-09' },
  ];
  // Due 7, 8, 9 (today, unticked, doesn't count yet)
  assert.deepEqual(habitCounts([every], [program], ticks, TODAY), [{ name: 'Water', done: 2, due: 3 }]);
  const withToday = [...ticks, { client_program_id: 'p', habit_key: KA, log_date: TODAY }];
  assert.deepEqual(habitCounts([every], [program], withToday, TODAY), [{ name: 'Water', done: 3, due: 4 }]);

  // A tick on a day the habit isn't due doesn't count
  const mondays = { ...every, name: 'Plan', days: [1] };
  const stray = [{ client_program_id: 'p', habit_key: KA, log_date: '2026-12-08' }];
  assert.deepEqual(habitCounts([mondays], [program], stray, TODAY), [{ name: 'Plan', done: 0, due: 1 }]);

  // Only the last 28 days: a program running for 40 days gives 27 past days
  const long = { id: 'l', start_date: '2026-11-01', end_date: '2027-01-31' };
  const daily = { ...every, client_program_id: 'l', from: '2026-11-01' };
  assert.deepEqual(habitCounts([daily], [long], [], TODAY), [{ name: 'Water', done: 0, due: 27 }]);
});

test('28 days: one row per name, A to Z', () => {
  const program = { id: 'p', start_date: '2026-12-01', end_date: '2026-12-31' };
  const habit = (key, name) => ({ client_program_id: 'p', key, name, days: [1, 2, 3, 4, 5, 6, 7], from: '2026-12-01', until: null });
  const rows = habitCounts([habit(KA, 'banana'), habit(KB, 'Apple'), habit(KC, 'cherry')], [program], [], '2026-12-02');
  assert.deepEqual(rows.map((r) => r.name), ['Apple', 'banana', 'cherry']);
  assert.deepEqual(rows[0], { name: 'Apple', done: 0, due: 1 });
});

test('editor: running habits only, without the server dates, days in order', () => {
  assert.deepEqual(
    editableHabits([
      { key: KA, name: 'Walk', days: [5, 4], from: '2026-12-10' },
      { key: KB, name: 'Walk', days: [1, 2], from: '2026-12-01', until: '2026-12-10' },
    ]),
    [{ key: KA, name: 'Walk', days: [4, 5] }]
  );
  assert.deepEqual(editableHabits(undefined), []);
  assert.deepEqual(editableHabits(null), []);
});

test('editor checks use the server words', () => {
  const ok = { key: KA, name: 'Walk 8k steps', days: [1, 3] };
  assert.equal(habitsProblem([ok]), null);
  assert.equal(habitsProblem([]), null);
  assert.equal(habitsProblem([{ ...ok, name: '   ' }]), 'Give each habit a name of up to 60 characters.');
  assert.equal(habitsProblem([{ ...ok, name: 'n'.repeat(61) }]), 'Give each habit a name of up to 60 characters.');
  assert.equal(habitsProblem([{ ...ok, name: 'n'.repeat(60) }]), null);
  assert.equal(habitsProblem([{ ...ok, days: [] }]), 'Pick at least one day for each habit.');
  assert.equal(habitsProblem([{ ...ok, days: [8] }]), 'The habit days are not in the right format.');
  assert.equal(habitsProblem([{ ...ok, days: [1, 1] }]), 'The habit days are not in the right format.');
  assert.equal(habitsProblem([{ ...ok, days: [1.5] }]), 'The habit days are not in the right format.');
  const many = (n) => Array.from({ length: n }, (_, i) => ({ ...ok, key: `${i}`, name: `H${i}` }));
  assert.equal(habitsProblem(many(10)), null);
  assert.equal(habitsProblem(many(11)), 'A program can have up to 10 habits.');
});

test('day labels', () => {
  assert.equal(habitDaysLabel([1, 2, 3, 4, 5, 6, 7]), 'Every day');
  assert.equal(habitDaysLabel([5, 4, 3, 2, 1]), 'Weekdays');
  assert.equal(habitDaysLabel([7, 6]), 'Weekends');
  assert.equal(habitDaysLabel([5, 1, 3]), 'Mon, Wed, Fri');
  assert.equal(habitDaysLabel([4]), 'Thu');
});

test('new ids are uuids, with or without crypto.randomUUID', () => {
  assert.match(newUuid(), UUID);
  assert.notEqual(newUuid(), newUuid());
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
  try {
    const id = newUuid();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', saved);
  }
});

// ---- Habits added by hand (no program) ----

const HAND = [
  // The coach's repeat: Mon, Wed, Fri for two weeks from Mon 7 Dec
  { id: 'h1', user_id: 'u', name: 'Creatine', days: [1, 3, 5], start_date: '2026-12-07', end_date: '2026-12-20', origin: 'coach', source_habit_id: null, created_by: 'c', created_at: '' },
  // The client's one day
  { id: 'h2', user_id: 'u', name: 'Call mum', days: [4], start_date: TODAY, end_date: TODAY, origin: 'client', source_habit_id: null, created_by: 'u', created_at: '' },
];
const HAND_TICKS = [
  { client_program_id: null, habit_key: null, client_habit_id: 'h1', log_date: '2026-12-07' },
  { client_program_id: null, habit_key: null, client_habit_id: 'h2', log_date: TODAY },
];

test('hand-added habits: due on their days with no program, ticked by their own id', () => {
  const items = habitItemsOfClientHabits(HAND);
  assert.deepEqual(items.map((i) => [i.client_habit_id, i.from, i.until]), [['h1', '2026-12-07', '2026-12-21'], ['h2', TODAY, '2026-12-11']]);
  // Thursday: only the client's one-day habit, and it is ticked
  assert.deepEqual(
    habitsDueOn(items, [], HAND_TICKS, TODAY).map((h) => [h.name, h.origin, h.client_habit_id, h.client_program_id, h.done]),
    [['Call mum', 'client', 'h2', null, true]]
  );
  // Monday: the coach's repeat, ticked; Wednesday: due, not ticked; the day after it ends: nothing
  assert.deepEqual(habitsDueOn(items, [], HAND_TICKS, '2026-12-07').map((h) => [h.name, h.origin, h.done]), [['Creatine', 'coach', true]]);
  assert.deepEqual(habitsDueOn(items, [], HAND_TICKS, '2026-12-09').map((h) => [h.name, h.done]), [['Creatine', false]]);
  assert.deepEqual(habitsDueOn(items, [], HAND_TICKS, '2026-12-21'), []);
  assert.equal(isHandTicked(HAND_TICKS, 'h1', '2026-12-07'), true);
  assert.equal(isHandTicked(HAND_TICKS, 'h1', '2026-12-09'), false);
});

test('hand-added habits sit beside a program\'s, and a program tick never ticks one', () => {
  const items = [...SPLIT, ...habitItemsOfClientHabits(HAND)];
  const due = habitsDueOn(items, [P2], [...SPLIT_TICKS, ...HAND_TICKS], TODAY);
  assert.deepEqual(due.map((h) => [h.name, h.origin]), [['Walk', 'program'], ['Call mum', 'client']]);
  assert.deepEqual(habitDayCounts(items, [P2], SPLIT_TICKS, TODAY).due, 2);
});

test('28-day counts include hand-added repeats but not one-day habits', () => {
  const counts = habitCounts(habitItemsOfClientHabits(HAND), [], HAND_TICKS, TODAY);
  // Creatine was due Mon 7 and Wed 9 (today is Thursday): one of two ticked
  assert.deepEqual(counts, [{ name: 'Creatine', done: 1, due: 2 }]);
});
