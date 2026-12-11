/**
 * Tests for the coach-side client program helpers: where phases stand (they
 * must match the server's edit checks), copies with fresh ids, the
 * sentences shown before saving, done-so-far counts and the month grid.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonths,
  changeSentence,
  copyProgram,
  daysPhrase,
  dayTitle,
  dayWorkoutState,
  habitChangeSentence,
  habitItemsOf,
  monthGrid,
  monthLabel,
  newProgramSentence,
  phaseDaysLine,
  phasePlan,
  phaseTitle,
  programDoneSoFar,
  toComeByWorkout,
  workoutPhasesNote,
} from '../utils/client-program.ts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const C = 'cccccccc-0000-4000-8000-000000000003';
const P = 'dddddddd-0000-4000-8000-000000000004';

const twoPhases = {
  phases: [
    { name: 'Build', weeks: 6, days: [B, A, null, B, A, null, null] },
    { name: 'Strength', weeks: 6, days: [B, A, null, B, A, C, null] },
  ],
  cardio: { minutes: 20, days: [1, 3, 5] },
  habits: [
    { key: 'eeeeeeee-0000-4000-8000-000000000005', name: 'Creatine', days: [1, 2, 3, 4, 5, 6, 7], from: '2026-10-12' },
    { key: 'ffffffff-0000-4000-8000-000000000006', name: 'Stretch', days: [1], from: '2026-10-12', until: '2026-11-02' },
  ],
};

test('phases: finished, now (with the week it is in), upcoming; matches the server', () => {
  // Mon 12 Oct start, today Thu 10 Dec: week 9 of 12, phase 2 week 3
  const plan = phasePlan({ content: twoPhases, start_date: '2026-10-12', end_date: '2027-01-03' }, '2026-12-10');
  assert.equal(plan[0].state, 'finished');
  assert.equal(plan[0].end, '2026-11-22');
  assert.equal(plan[1].state, 'now');
  assert.equal(plan[1].weekNow, 3);
  assert.equal(plan[1].firstWeek, 7);
  assert.equal(plan[1].lastWeek, 12);
  assert.equal(phaseTitle(plan[0]), 'Phase 1 · Build · weeks 1 to 6 · finished');
  assert.equal(phaseTitle(plan[1]), 'Phase 2 · Strength · weeks 7 to 12 · now');

  // On a phase's first day it is "now", week 1
  const first = phasePlan({ content: twoPhases, start_date: '2026-10-12', end_date: '2027-01-03' }, '2026-11-23');
  assert.equal(first[0].state, 'finished');
  assert.equal(first[1].state, 'now');
  assert.equal(first[1].weekNow, 1);

  // Not started yet: every phase is upcoming
  const ahead = phasePlan({ content: twoPhases, start_date: '2027-01-04', end_date: '2027-03-28' }, '2026-12-10');
  assert.deepEqual(ahead.map((p) => p.state), ['upcoming', 'upcoming']);

  // Ended early: phases after the end won't run
  const early = phasePlan({ content: twoPhases, start_date: '2026-10-12', end_date: '2026-11-20' }, '2026-11-20');
  assert.deepEqual(early.map((p) => p.state), ['now', 'skipped']);
});

test('schedule words: day lines, days phrases and which phases use a workout', () => {
  const names = { [A]: 'Upper A', [B]: 'Lower B', [C]: 'Arms and core' };
  assert.equal(phaseDaysLine(twoPhases.phases[0], (id) => names[id]), 'Mon Lower B · Tue Upper A · Thu Lower B · Fri Upper A');
  assert.equal(phaseDaysLine({ days: [null, null, null, null, null, null, null] }, () => ''), 'Rest all week');
  assert.equal(daysPhrase([1, 3, 5]), 'on Mon, Wed and Fri');
  assert.equal(daysPhrase([7, 1, 2, 3, 4, 5, 6]), 'every day');
  assert.equal(daysPhrase([5, 4, 3, 2, 1]), 'on weekdays');
  assert.equal(daysPhrase([2]), 'on Tue');
  assert.equal(workoutPhasesNote(twoPhases, C), 'phase 2 only');
  assert.equal(workoutPhasesNote(twoPhases, A), null);
  assert.equal(workoutPhasesNote(twoPhases, P), 'not on the schedule');
  assert.equal(dayTitle('2026-12-11'), 'Friday 11 Dec');
});

test('copying a program: new ids everywhere, days follow them, only running habits come along', () => {
  let n = 0;
  const newId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const workouts = [A, B, C].map((id) => ({
    id, user_id: 'u', client_program_id: 'old', name: id.slice(0, 1), instructions: null,
    blocks: [{ key: 'k1', exercise_id: 'e', name: 'Squat', kind: 'weight_reps', sets: [{}], added_by_client: true }],
    source_workout_id: null, created_by: null, created_at: '', updated_at: '',
  }));
  const copy = copyProgram(twoPhases, workouts, newId);
  assert.equal(copy.workouts.length, 3);
  const newIds = copy.workouts.map((w) => w.id);
  assert.ok(newIds.every((id) => ![A, B, C].includes(id)));
  // Days point at the new ids, in the same places
  assert.equal(copy.content.phases[0].days[0], copy.workouts[1].id);
  assert.equal(copy.content.phases[1].days[5], copy.workouts[2].id);
  assert.equal(copy.content.phases[0].days[2], null);
  // Client marks never travel; the ended habit stays behind; habits get new keys
  assert.equal('added_by_client' in copy.workouts[0].blocks[0], false);
  assert.equal(copy.content.habits.length, 1);
  assert.equal(copy.content.habits[0].name, 'Creatine');
  assert.notEqual(copy.content.habits[0].key, twoPhases.habits[0].key);
  assert.equal('from' in copy.content.habits[0], false);
  assert.deepEqual(copy.content.cardio, { minutes: 20, days: [1, 3, 5] });
});

test('saving: the dry run in plain words', () => {
  const base = { kept: 10, refreshed: 24, added: 0, removed: 0, unlinked: 0, end_date: '2027-01-03' };
  const opts = { firstName: 'Priya', endDate: '2027-01-03' };
  assert.equal(changeSentence(base, opts), 'Saving updates 24 upcoming workouts from today. Past and started workouts stay as they are.');
  assert.equal(changeSentence({ ...base, refreshed: 4, added: 6, removed: 2 }, opts),
    'Saving updates 4 upcoming workouts, adds 6 and takes 2 off from today. Past and started workouts stay as they are.');
  assert.equal(changeSentence({ ...base, refreshed: 0, added: 1 }, opts),
    'Saving adds 1 workout from today. Past and started workouts stay as they are.');
  assert.equal(changeSentence({ ...base, refreshed: 0 }, opts), "Nothing on Priya's calendar changes.");
  assert.equal(changeSentence({ ...base, refreshed: 0, removed: 3, unlinked: 1, end_date: '2026-12-27' }, opts),
    "Saving takes 3 workouts off from today. Past and started workouts stay as they are. 1 workout Priya added leaves the program and stays on its day. The program now ends Sun 27 Dec.");
});

test('habit changes in words', () => {
  const before = [{ key: 'k1', name: 'Creatine' }, { key: 'k2', name: 'Stretch 10 min' }];
  assert.equal(habitChangeSentence(before, before, '2026-10-12', '2026-12-10'), null);
  assert.equal(habitChangeSentence(before, [before[0], { key: 'k3', name: '10,000 steps' }], '2026-10-12', '2026-12-10'),
    '10,000 steps starts today. Stretch 10 min stops today; earlier ticks stay.');
  assert.equal(habitChangeSentence([], [{ key: 'k3', name: 'Walk' }], '2027-01-04', '2026-12-10'), 'Walk starts on Mon 4 Jan.');
});

test('creating: dates, workouts and what it replaces', () => {
  const preview = { sessions: 60, end_date: '2027-03-28', replaces: [], removes: 0, unlinks: 0 };
  assert.equal(newProgramSentence(preview, { start: '2027-01-04', firstName: 'Priya', follows: 'the current program' }),
    'Runs Mon 4 Jan to Sun 28 Mar, 60 workouts. It starts after the current program ends, so nothing is replaced.');
  assert.equal(newProgramSentence(preview, { start: '2027-01-04', firstName: 'Priya' }), 'Runs Mon 4 Jan to Sun 28 Mar, 60 workouts.');
  assert.equal(
    newProgramSentence(
      { ...preview, replaces: [{ id: P, name: 'Upper/Lower 4 days', start_date: '2026-10-12', end_date: '2027-01-03' }], removes: 12, unlinks: 1 },
      { start: '2026-12-14', firstName: 'Priya' }
    ),
    "Runs Mon 14 Dec to Sun 28 Mar, 60 workouts. It replaces Upper/Lower 4 days from Mon 14 Dec: 12 upcoming workouts come off Priya's calendar. Done and started workouts stay. 1 workout Priya added stays on its day."
  );
  assert.equal(newProgramSentence({ ...preview, sessions: 0 }, { start: '2027-01-04', firstName: 'Priya' }),
    'Runs Mon 4 Jan to Sun 28 Mar, with no workouts on the calendar.');
});

test('done so far and to come count the program workouts only', () => {
  const today = '2026-12-10';
  const s = (over) => ({
    id: Math.random().toString(36), client_program_id: P, client_workout_id: A, workout_id: null, origin: 'schedule',
    name: 'Upper A', planned_date: over.session_date, week_number: 1, phase_index: 0, status: 'planned',
    removed_by_client: false, set_count: 0, ...over,
  });
  const sessions = [
    s({ session_date: '2026-12-07', status: 'done' }),
    s({ session_date: '2026-12-08', set_count: 3 }), // a past day with sets: done
    s({ session_date: '2026-12-09' }), // missed
    s({ session_date: '2026-12-09', status: 'removed', removed_by_client: true }), // client removed: missed
    s({ session_date: '2026-12-09', status: 'removed' }), // a coach removed it: not counted
    s({ session_date: '2026-12-09', origin: 'client', status: 'done' }), // client's own: not counted
    s({ session_date: today }), // today, not done yet: not due
    s({ session_date: '2026-12-11' }),
    s({ session_date: '2026-12-12', client_workout_id: B }),
    s({ session_date: '2026-12-14', origin: 'client' }),
    s({ session_date: '2026-12-15', client_program_id: 'other' }),
  ];
  assert.deepEqual(programDoneSoFar(sessions, P, today), { done: 2, due: 4 });
  const toCome = toComeByWorkout(sessions, P, today);
  assert.equal(toCome.get(A), 2); // today and the 11th
  assert.equal(toCome.get(B), 1);
  assert.equal(dayWorkoutState(sessions[1], today), 'done');
  assert.equal(dayWorkoutState(sessions[2], today), 'missed');
  assert.equal(dayWorkoutState(sessions[3], today), 'removed');
  assert.equal(dayWorkoutState(s({ session_date: today, set_count: 2 }), today), 'started');
  assert.equal(dayWorkoutState(sessions[7], today), 'planned');
});

test('the month grid: six Monday-first weeks, month steps across years', () => {
  const grid = monthGrid('2026-12-01');
  assert.equal(grid.length, 42);
  assert.equal(grid[0], '2026-11-30');
  assert.equal(grid[41], '2027-01-10');
  assert.equal(monthGrid('2027-02-01')[0], '2027-02-01'); // starts on a Monday
  assert.equal(addMonths('2026-12-01', 1), '2027-01-01');
  assert.equal(addMonths('2027-01-01', -1), '2026-12-01');
  assert.equal(monthLabel('2026-12-01'), 'December 2026');
});

test("habit items take the program's start when a habit has no from", () => {
  const items = habitItemsOf([
    { id: P, program_id: null, name: 'X', notes: null, start_date: '2026-10-12', end_date: '2027-01-03', content: twoPhases },
    { id: 'gone', program_id: null, name: 'Y', notes: null, start_date: '2026-10-12', end_date: '2026-10-11', content: { phases: [], habits: [{ key: 'z', name: 'Z', days: [1] }] } },
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[0].from, '2026-10-12');
  assert.equal(items[1].until, '2026-11-02');
});
