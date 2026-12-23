/**
 * Tests for the progress helpers: top sets and their words, new bests (a
 * first workout never counts, a tie isn't a new best), new bests this month,
 * an exercise's change in a window, the line under the top set, the sets
 * lined up by set number, the chart's round numbers, the small line beside
 * an exercise, the workouts before one, and the admin row's one ↑ per exercise.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changeLabel,
  dayLabel,
  dayMonthLabel,
  exerciseNote,
  exerciseSummary,
  nearestIndex,
  niceTicks,
  programPeriod,
  programPeriodFor,
  setCell,
  setCompact,
  setLong,
  setShort,
  setTable,
  topBeatLastTime,
  topSet,
  workoutTops,
  sparkValues,
  workoutsBefore,
} from '../utils/training-progress.ts';

const TODAY = '2026-12-10'; // Thursday

const set = (set_index, weight_kg, reps, seconds = null) => ({ set_index, weight_kg, reps, seconds });
const session = (date, sets, id = `s-${date}`) => ({ session_id: id, date, workout: 'Lower A', sets });

// Back squat: 92.5 on 15 Oct, a dip, then up to 100 today
const SQUAT = {
  exercise_id: 'squat',
  name: 'Back squat',
  kind: 'weight_reps',
  body_part: 'Legs',
  last_date: TODAY,
  sessions: [
    session('2026-10-15', [set(0, 92.5, 4), set(1, 90, 5), set(2, 90, 5)]),
    session('2026-10-22', [set(0, 90, 5), set(1, 90, 5), set(2, 90, 5)]),
    session('2026-11-19', [set(0, 95, 5), set(1, 95, 4), set(2, 92.5, 5), set(3, 90, 6)]),
    session('2026-11-26', [set(0, 95, 5), set(1, 95, 5), set(2, 95, 5), set(3, 90, 6)]),
    session('2026-12-03', [set(0, 97.5, 5), set(1, 97.5, 5), set(2, 97.5, 5), set(3, 92.5, 6)]),
    session(TODAY, [set(0, 100, 5), set(1, 100, 5), set(2, 100, 5), set(3, 95, 6)]),
  ],
};

test('the top set is the heaviest, then most reps; the first of a tie', () => {
  const sets = [set(0, 100, 5), set(1, 100, 5), set(2, 95, 8)];
  assert.equal(topSet('weight_reps', sets), sets[0]);
  assert.equal(topSet('weight_reps', [set(0, 100, 5), set(1, 100, 6)]).reps, 6);
  assert.equal(topSet('reps', [set(0, null, 12), set(1, null, 15)]).reps, 15);
  assert.equal(topSet('time', [{ set_index: 0, reps: null, weight_kg: null, seconds: 45 }, { set_index: 1, reps: null, weight_kg: null, seconds: 60 }]).seconds, 60);
  assert.equal(topSet('weight_reps', []), null);
});

test('sets in words, for the page, a list, the admin row and the table', () => {
  assert.equal(setLong('weight_reps', set(0, 100, 5)), '100 kg × 5');
  assert.equal(setShort('weight_reps', set(0, 97.5, 10)), '97.5 × 10');
  assert.equal(setCompact('weight_reps', set(0, 77.5, 8)), '77.5×8');
  assert.equal(setLong('reps', set(0, null, 12)), '12 reps');
  assert.equal(setLong('reps', set(0, null, 1)), '1 rep');
  assert.equal(setCompact('reps', set(0, null, 12)), '12');
  // A weight-and-reps exercise done without a weight reads as reps
  assert.equal(setShort('weight_reps', set(0, null, 10)), '10 reps');
  assert.equal(setCompact('weight_reps', set(0, 0, 10)), '10');
  const held = { reps: null, weight_kg: null, seconds: 60 };
  assert.equal(setLong('time', held), '1:00');
  assert.equal(setCompact('time', { ...held, seconds: 45 }), '45s');
  assert.deepEqual(setCell('weight_reps', set(0, 100, 5)), { main: '100', rest: ' × 5' });
  assert.deepEqual(setCell('weight_reps', set(0, null, 10)), { main: '10', rest: ' reps' });
  assert.deepEqual(setCell('reps', set(0, null, 12)), { main: '12', rest: '' });
  assert.deepEqual(setCell('time', { ...held, seconds: 90 }), { main: '1:30', rest: '' });
});

test('one ↑ per exercise: only when the top set beat the top set last time', () => {
  const last = [set(0, 80, 8), set(1, 77.5, 8)];
  assert.equal(topBeatLastTime('weight_reps', [set(0, 80, 9), set(1, 75, 8)], last), true);
  assert.equal(topBeatLastTime('weight_reps', [set(0, 80, 8), set(1, 80, 8)], last), false, 'a tie is not a beat');
  assert.equal(topBeatLastTime('weight_reps', [set(0, 77.5, 10)], last), false);
  assert.equal(topBeatLastTime('weight_reps', [set(0, 100, 1)], null), false, 'nothing to beat the first time');
  assert.equal(topBeatLastTime('weight_reps', [], last), false);
  assert.equal(topBeatLastTime('reps', [set(0, null, 13)], [set(0, null, 12)]), true);
});

test('new bests: a first workout never counts, and a tie is not a new best', () => {
  const marks = workoutTops(SQUAT).map((w) => [w.session.date, w.newBest]);
  assert.deepEqual(marks, [
    ['2026-10-15', false],
    ['2026-10-22', false],
    ['2026-11-19', true],
    ['2026-11-26', false],
    ['2026-12-03', true],
    [TODAY, true],
  ]);
  const tie = { kind: 'weight_reps', sessions: [session('2026-12-01', [set(0, 80, 8)]), session('2026-12-02', [set(0, 80, 8)])] };
  assert.deepEqual(workoutTops(tie).map((w) => w.newBest), [false, false]);
  // Out-of-order data is put in date order first
  const shuffled = { kind: 'weight_reps', sessions: [session('2026-12-02', [set(0, 85, 8)]), session('2026-12-01', [set(0, 80, 8)])] };
  assert.deepEqual(workoutTops(shuffled).map((w) => [w.session.date, w.newBest]), [['2026-12-01', false], ['2026-12-02', true]]);
});

test("an exercise's change, top set and best in a window", () => {
  const all = exerciseSummary(SQUAT, null);
  assert.equal(all.workouts.length, 6);
  assert.equal(all.latest.session.date, TODAY);
  assert.equal(all.change, 7.5);
  assert.equal(all.unit, 'kg');
  assert.equal(all.total, 6);
  assert.equal(all.latestIsBest, true);
  assert.equal(changeLabel(all), '↑ 7.5 kg');

  // A program from 1 Nov: 95 to 100
  const program = { from: '2026-11-01', to: '2027-01-31' };
  const inProgram = exerciseSummary(SQUAT, program);
  assert.equal(inProgram.workouts.length, 4);
  assert.equal(inProgram.change, 5);
  assert.equal(exerciseNote(inProgram, 'weight_reps', true, TODAY), '↑ 5 kg this program · best ever');
  assert.equal(exerciseNote(all, 'weight_reps', false, TODAY), '↑ 7.5 kg since 15 Oct · best ever');

  // Nothing in the window
  assert.equal(exerciseSummary(SQUAT, { from: '2027-01-01', to: '2027-02-01' }), null);
});

test('change words: down, the same, one workout, and units that differ', () => {
  const down = { kind: 'weight_reps', sessions: [session('2026-12-01', [set(0, 100, 5)]), session('2026-12-08', [set(0, 97.5, 5)])] };
  const d = exerciseSummary(down, null);
  assert.equal(changeLabel(d), '↓ 2.5 kg');
  assert.equal(d.latestIsBest, false);
  assert.equal(exerciseNote(d, 'weight_reps', false, TODAY), '↓ 2.5 kg since 1 Dec · best ever 100 kg × 5 on Tue 1 Dec');

  const same = { kind: 'weight_reps', sessions: [session('2026-12-01', [set(0, 50, 6)]), session('2026-12-08', [set(0, 50, 6)])] };
  assert.equal(changeLabel(exerciseSummary(same, null)), 'same as at the start');
  assert.equal(exerciseNote(exerciseSummary(same, null), 'weight_reps', true, TODAY), 'Same as at the start · best ever');

  const once = { kind: 'weight_reps', sessions: [session(TODAY, [set(0, 60, 8)])] };
  assert.equal(changeLabel(exerciseSummary(once, null)), 'first time');
  assert.equal(exerciseNote(exerciseSummary(once, null), 'weight_reps', false, TODAY), 'First time');
  // One workout in the program, but there were workouts before it
  const firstInProgram = exerciseSummary(SQUAT, { from: TODAY, to: '2027-01-31' });
  assert.equal(changeLabel(firstInProgram, true), 'first time this program');
  assert.equal(exerciseNote(firstInProgram, 'weight_reps', true, TODAY), 'First time this program · best ever');

  const reps = { kind: 'reps', sessions: [session('2026-12-01', [set(0, null, 10)]), session('2026-12-08', [set(0, null, 13)])] };
  assert.equal(changeLabel(exerciseSummary(reps, null)), '↑ 3 reps');
  const held = (date, seconds) => session(date, [{ set_index: 0, reps: null, weight_kg: null, seconds }]);
  assert.equal(changeLabel(exerciseSummary({ kind: 'time', sessions: [held('2026-12-01', 45), held('2026-12-08', 60)] }, null)), '↑ 15s');

  // Bodyweight first, then with a weight: no change can be said
  const mixed = { kind: 'weight_reps', sessions: [session('2026-12-01', [set(0, null, 10)]), session('2026-12-08', [set(0, 10, 8)])] };
  const m = exerciseSummary(mixed, null);
  assert.equal(m.change, null);
  assert.equal(changeLabel(m), '');
  assert.equal(exerciseNote(m, 'weight_reps', false, TODAY), 'Best ever');
});

test('the sets table: newest first, lined up by set number, gaps kept', () => {
  const { columns, rows } = setTable(SQUAT, null);
  assert.equal(columns, 4);
  assert.deepEqual(rows.map((r) => r.date), [TODAY, '2026-12-03', '2026-11-26', '2026-11-19', '2026-10-22', '2026-10-15']);
  assert.equal(rows[0].top, 0);
  assert.equal(rows[0].newBest, true);
  // Three sets that day: the fourth column is empty
  assert.equal(rows[5].cells.length, 4);
  assert.equal(rows[5].cells[3], null);

  // Set 2 skipped: it stays a gap; the top set's column is found
  const skipped = { kind: 'weight_reps', sessions: [session(TODAY, [set(0, 60, 8), set(2, 65, 6)])] };
  const t = setTable(skipped, null);
  assert.equal(t.columns, 3);
  assert.equal(t.rows[0].cells[1], null);
  assert.equal(t.rows[0].top, 2);

  // The same set number twice (the exercise was in the workout twice): one after the other
  const twice = { kind: 'weight_reps', sessions: [session(TODAY, [set(0, 60, 8), set(0, 62.5, 8), set(1, 60, 8)])] };
  const w = setTable(twice, null);
  assert.equal(w.columns, 3);
  assert.equal(w.rows[0].top, 1);

  // The window keeps only that program's workouts
  assert.equal(setTable(SQUAT, { from: '2026-12-01', to: '2026-12-31' }).rows.length, 2);
});

test("the chart's round numbers cover the values", () => {
  assert.deepEqual(niceTicks(92.5, 100), [90, 95, 100]);
  assert.deepEqual(niceTicks(90, 100), [90, 95, 100]);
  assert.deepEqual(niceTicks(60, 62.5), [60, 62, 64]);
  assert.deepEqual(niceTicks(100, 100), [95, 100, 105]);
  // Reps and seconds never get halves
  assert.deepEqual(niceTicks(10, 11, { integer: true }), [10, 11]);
  assert.deepEqual(niceTicks(12, 12, { integer: true }), [11, 12, 13]);
  assert.deepEqual(niceTicks(30, 60, { integer: true }), [20, 40, 60]);
  for (const [lo, hi] of [[17.5, 142.5], [0.5, 3], [41, 44]]) {
    const ticks = niceTicks(lo, hi);
    assert.ok(ticks[0] <= lo && ticks[ticks.length - 1] >= hi, `${lo}..${hi} -> ${ticks}`);
    assert.ok(ticks.length >= 2 && ticks.length <= 5, `${lo}..${hi} -> ${ticks}`);
  }
  assert.deepEqual(niceTicks(NaN, 3), []);
});

test('four round numbers for a weight chart, and the point nearest the pointer', () => {
  // A month of weigh-ins and a year of them, as the weight chart asks
  assert.deepEqual(niceTicks(81.1, 82.4, { count: 4 }), [81, 81.5, 82, 82.5]);
  assert.deepEqual(niceTicks(81.3, 88.2, { count: 4 }), [80, 82.5, 85, 87.5, 90]);
  assert.deepEqual(niceTicks(178.6, 183.9, { count: 4 }), [178, 180, 182, 184]);

  const xs = [0, 10, 40, 100];
  assert.equal(nearestIndex(xs, -20), 0);
  assert.equal(nearestIndex(xs, 4), 0);
  assert.equal(nearestIndex(xs, 6), 1);
  assert.equal(nearestIndex(xs, 71), 3);
  assert.equal(nearestIndex(xs, 500), 3);
  // Exactly between two points: the earlier one
  assert.equal(nearestIndex(xs, 25), 1);
  assert.equal(nearestIndex([50], 3), 0);
  assert.equal(nearestIndex([], 3), -1);
});

test("the days a pop-up covers: the program's, when the exercise was done in it", () => {
  const progress = {
    current_program: { id: 'p', name: 'Lower/Upper', start_date: '2026-11-01', end_date: '2027-01-31', state: 'current' },
    program_exercise_ids: ['squat'],
  };
  assert.deepEqual(programPeriod(progress), { from: '2026-11-01', to: '2027-01-31' });
  assert.deepEqual(programPeriodFor(progress, SQUAT), { from: '2026-11-01', to: '2027-01-31' });
  // Not part of the program, or not done in it yet: every day
  assert.equal(programPeriodFor({ ...progress, program_exercise_ids: [] }, SQUAT), null);
  assert.equal(programPeriodFor({ ...progress, current_program: { ...progress.current_program, start_date: '2027-01-01' } }, SQUAT), null);
  assert.equal(programPeriodFor({ current_program: null, program_exercise_ids: ['squat'] }, SQUAT), null);
  assert.equal(programPeriod({ current_program: null }), null);
});

test('words for days', () => {
  assert.equal(dayMonthLabel('2026-10-15', TODAY), '15 Oct');
  assert.equal(dayMonthLabel('2025-10-15', TODAY), '15 Oct 2025');
  assert.equal(dayLabel(TODAY, TODAY), 'Thu 10 Dec');
});

test('sparkValues: the last ten top sets, oldest first, up to the latest one shown', () => {
  const days = Array.from({ length: 12 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
  const many = { kind: 'weight_reps', sessions: days.map((d, i) => session(d, [set(0, 50 + i, 8)])) };
  const all = exerciseSummary(many, null);
  assert.deepEqual(sparkValues(many, all), [52, 53, 54, 55, 56, 57, 58, 59, 60, 61]);
  assert.deepEqual(sparkValues(many, all, 3), [59, 60, 61]);
  // In a window that ends earlier, the line ends there too, and may reach back before it
  const early = exerciseSummary(many, { from: '2026-11-03', to: '2026-11-05' });
  assert.deepEqual(sparkValues(many, early), [50, 51, 52, 53, 54]);
  // One workout is one value: a single dot, not an empty row
  const once = { kind: 'weight_reps', sessions: [session('2026-12-01', [set(0, 60, 8)])] };
  assert.deepEqual(sparkValues(once, exerciseSummary(once, null)), [60]);
  // A bodyweight workout among weighted ones is left out
  const mixed = { kind: 'weight_reps', sessions: [session('2026-12-01', [set(0, 60, 8)]), session('2026-12-02', [set(0, null, 12)]), session('2026-12-03', [set(0, 62.5, 8)])] };
  assert.deepEqual(sparkValues(mixed, exerciseSummary(mixed, null)), [60, 62.5]);
});

test('the workouts before one, latest first, for the coach\'s open row', () => {
  const sessions = [
    session('2026-11-19', [set(1, 90, 5)], 'a'),
    session('2026-11-26', [set(1, 92.5, 5)], 'b'),
    session('2026-12-03', [], 'empty'),
    session('2026-12-05', [set(1, 95, 5)], 'c'),
    session('2026-12-10', [set(1, 100, 5)], 'd'),
  ];
  // Found by its id: the two with sets before it, the nearest first
  assert.deepEqual(workoutsBefore(sessions, 'd', '2026-12-10').map((s) => s.session_id), ['c', 'b']);
  assert.deepEqual(workoutsBefore(sessions, 'c', '2026-12-05').map((s) => s.session_id), ['b', 'a']);
  assert.deepEqual(workoutsBefore(sessions, 'b', '2026-11-26').map((s) => s.session_id), ['a']);
  assert.deepEqual(workoutsBefore(sessions, 'a', '2026-11-19'), []);
  // Not in the list yet (finished a moment ago): by its date
  assert.deepEqual(workoutsBefore(sessions, 'new', '2026-12-12').map((s) => s.session_id), ['d', 'c']);
  assert.deepEqual(workoutsBefore(sessions, 'new', '2026-12-10').map((s) => s.session_id), ['c', 'b']);
  assert.deepEqual(workoutsBefore(sessions, 'd', '2026-12-10', 3).map((s) => s.session_id), ['c', 'b', 'a']);
});
