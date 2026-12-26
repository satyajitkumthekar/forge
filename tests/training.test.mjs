/**
 * Tests for the training helpers: the schedule (it must match the server's
 * training__schedule), the wording of targets and tempo, what a tick saves,
 * workout states, new bests and the builder checks.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  assignmentPreview,
  blockSummary,
  isTextOnly,
  lineText,
  cardioTargetOn,
  dayLong,
  dayShort,
  daysBetween,
  formatSet,
  isoWeekday,
  isOverProgram,
  lastTimeFor,
  nameTakenProblem,
  newBests,
  parseDecimal,
  parseWhole,
  programAccess,
  programOn,
  programProblem,
  programSummary,
  progressPoints,
  relativeDay,
  inMinutes,
  timeBoxText,
  typedSeconds,
  resolveSetEntry,
  scheduleProgram,
  sessionState,
  targetText,
  tempoCode,
  tempoWords,
  trainingErrorMessage,
  totalSets,
  unloggedSetCount,
  weekOfLabel,
  weekRangeLabel,
  weekStartOf,
  workoutProblem,
} from '../utils/training.ts';

const A = 'aaaaaaaa-0000-0000-0000-000000000001';
const B = 'bbbbbbbb-0000-0000-0000-000000000002';

test('dates: weekdays, week starts and day counts never shift with the time zone', () => {
  assert.equal(isoWeekday('2026-12-09'), 3); // Wednesday
  assert.equal(isoWeekday('2026-12-13'), 7); // Sunday
  assert.equal(weekStartOf('2026-12-13'), '2026-12-07');
  assert.equal(weekStartOf('2026-12-07'), '2026-12-07');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(daysBetween('2026-12-10', '2027-02-03'), 55);
  assert.equal(dayLong('2026-12-09'), 'Wednesday 9 December');
  assert.equal(dayShort('2026-12-12'), 'Sat 12 Dec');
  assert.equal(dayShort('2026-12-10', true), 'Thu 10 Dec 2026');
  assert.equal(weekRangeLabel('2026-12-07'), '7 – 13 Dec');
  assert.equal(weekRangeLabel('2026-12-28'), '28 Dec – 3 Jan');
  assert.equal(relativeDay('2026-12-10', '2026-12-09'), 'Tomorrow');
  assert.equal(relativeDay('2026-12-12', '2026-12-09'), 'Saturday');
  assert.equal(relativeDay('2026-12-20', '2026-12-09'), 'Sun 20 Dec');
});

test("the owner's example: Tue/Wed/Sat/Sun for 8 weeks from Thu 10 Dec is 32 workouts, Sat 12 Dec to Wed 3 Feb", () => {
  const content = { phases: [{ weeks: 8, days: [null, A, B, null, null, A, B] }] };
  const days = scheduleProgram(content, '2026-12-10');
  assert.equal(days.length, 32);
  assert.deepEqual(days.slice(0, 4).map((d) => d.date), ['2026-12-12', '2026-12-13', '2026-12-15', '2026-12-16']);
  assert.ok(days.slice(0, 4).every((d) => d.week === 1));
  assert.equal(days[4].week, 2);
  assert.equal(days.at(-1).date, '2027-02-03');
  assert.equal(days.at(-1).week, 8);
  assert.deepEqual(assignmentPreview(content, '2026-12-10'), {
    count: 32, first: '2026-12-12', last: '2027-02-03', end: '2027-02-03', weeks: 8,
  });
  assert.equal(programSummary(content), '8 weeks · 4 days a week · 32 workouts');
  assert.equal(
    programSummary({ phases: [{ weeks: 2, days: [null, null, A, null, null, null, null] }] }),
    '2 weeks · 1 day a week · 2 workouts',
  );
});

test('phases run back to back and keep counting weeks from the start date (matches the server)', () => {
  const content = {
    phases: [
      { weeks: 1, days: [A, null, null, null, null, null, null] },
      { weeks: 2, days: [null, null, null, null, B, null, null] },
    ],
  };
  const days = scheduleProgram(content, '2026-12-10');
  assert.deepEqual(days.map((d) => [d.date, d.week, d.phase]), [
    ['2026-12-14', 1, 0],
    ['2026-12-18', 2, 1],
    ['2026-12-25', 3, 1],
  ]);
  assert.equal(programSummary(content), '3 weeks · 2 phases · 3 workouts');
});

test('the program running on a day, its week, and cardio days', () => {
  const programs = [
    { id: 'old', start_date: '2026-11-02', end_date: '2026-11-29', content: { phases: [{ weeks: 4, days: [A, null, null, null, null, null, null] }] } },
    { id: 'now', start_date: '2026-11-30', end_date: '2027-01-24', content: { phases: [{ weeks: 8, days: [null, A, B, null, null, A, B] }], cardio: { minutes: 30, days: [1, 4] } } },
    { id: 'cancelled', start_date: '2026-12-20', end_date: '2026-12-08', content: { phases: [{ weeks: 4, days: [A, null, null, null, null, null, null] }] } },
  ];
  assert.equal(programOn(programs, '2026-12-09').id, 'now');
  assert.equal(programOn(programs, '2026-11-15').id, 'old');
  assert.equal(programOn(programs, '2026-12-21').id, 'now');
  assert.equal(weekOfLabel(programs[1], '2026-12-09'), 'Week 2 of 8');
  assert.equal(cardioTargetOn(programs, '2026-12-10'), 30); // Thursday
  assert.equal(cardioTargetOn(programs, '2026-12-09'), null); // Wednesday
  assert.equal(cardioTargetOn(programs, '2027-02-01'), null); // after the program
});

test('cardio with two programs running: a second program without cardio does not hide it', () => {
  const withCardio = { id: 'a', start_date: '2026-11-30', end_date: '2027-01-24', content: { phases: [{ weeks: 8, days: [null, A, null, null, null, null, null] }], cardio: { minutes: 30, days: [1, 4] } } };
  const without = { id: 'b', start_date: '2026-12-07', end_date: '2027-01-31', content: { phases: [{ weeks: 8, days: [B, null, null, null, null, null, null] }] } };
  const newer = { id: 'c', start_date: '2026-12-08', end_date: '2027-02-01', content: { phases: [{ weeks: 8, days: [B, null, null, null, null, null, null] }], cardio: { minutes: 45, days: [4] } } };
  assert.equal(cardioTargetOn([withCardio, without], '2026-12-10'), 30); // Thursday
  assert.equal(cardioTargetOn([withCardio, without], '2026-12-09'), null); // Wednesday
  assert.equal(cardioTargetOn([withCardio, without, newer], '2026-12-10'), 45); // the newest with cardio that day
  assert.equal(cardioTargetOn([withCardio, without, newer], '2026-12-14'), 30); // Monday: only the first has it
});

test('numbers: a comma works like a dot, junk is refused', () => {
  assert.equal(parseDecimal('62.5'), 62.5);
  assert.equal(parseDecimal('62,5'), 62.5);
  assert.equal(parseDecimal(' 60 '), 60);
  assert.equal(parseDecimal('1.25'), 1.25);
  assert.equal(parseDecimal('.5'), 0.5);
  assert.equal(parseDecimal('62.555'), 62.56);
  assert.equal(parseDecimal(''), null);
  assert.equal(parseDecimal('abc'), null);
  assert.equal(parseDecimal('-5'), null);
  assert.equal(parseDecimal('6.2.5'), null);
  assert.equal(parseWhole('10'), 10);
  assert.equal(parseWhole('10.5'), null);
  assert.equal(parseWhole('-1'), null);
});

test('targets and sets in words', () => {
  assert.equal(targetText('weight_reps', { reps_min: 8, reps_max: 10, weight_kg: 60 }), '8-10 reps @ 60 kg');
  assert.equal(targetText('weight_reps', { reps_min: 8, reps_max: 8 }), '8 reps');
  assert.equal(targetText('weight_reps', { weight_kg: 57.5 }), '57.5 kg');
  assert.equal(targetText('reps', { reps_min: 6, reps_max: 8 }), '6-8 reps');
  assert.equal(targetText('time', { seconds: 45 }), '45s');
  assert.equal(targetText('time', { seconds: 90 }), '1:30');
  const same = { reps_min: 8, reps_max: 10, weight_kg: 60 };
  assert.equal(blockSummary({ kind: 'weight_reps', sets: [same, same, same] }), '3 sets × 8-10 reps @ 60 kg');
  assert.equal(
    blockSummary({ kind: 'weight_reps', sets: [{ reps_min: 12, weight_kg: 50 }, { reps_min: 10, weight_kg: 55 }, { reps_min: 8, weight_kg: 60 }] }),
    '3 sets: 12 @ 50, 10 @ 55, 8 @ 60 kg'
  );
  assert.equal(blockSummary({ kind: 'time', sets: [{ seconds: 45 }] }), '1 set × 45s');
  assert.equal(formatSet('weight_reps', { reps: 8, weight_kg: 62.5, seconds: null }), '62.5 × 8');
  assert.equal(formatSet('weight_reps', { reps: 12, weight_kg: null, seconds: null }), '12 reps');
  assert.equal(formatSet('reps', { reps: 7, weight_kg: null, seconds: null }), '7 reps');
  assert.equal(formatSet('time', { reps: null, weight_kg: null, seconds: 40 }), '40s');
});

test("tempo reads in the owner's order: up, pause at the top, down, pause at the bottom", () => {
  assert.equal(tempoCode({ up: 1, top: 0, down: 3, bottom: 1 }), '1·0·3·1');
  assert.equal(tempoWords({ up: 1, top: 0, down: 3, bottom: 1 }), '1s up, no pause at the top, 3s down, 1s pause at the bottom');
  assert.equal(tempoWords({ up: 'X', top: 2, down: 2, bottom: 0 }), 'Explosive up, 2s pause at the top, 2s down, no pause at the bottom');
});

test('a tick: blank boxes take a single-number target, a range needs the real reps typed', () => {
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 10, reps_max: 10, weight_kg: 60 }, { reps: '', kg: '', seconds: '' }),
    { ok: true, set: { reps: 10, weight_kg: 60, seconds: null } });
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 8, reps_max: 10, weight_kg: 60 }, { reps: '', kg: '', seconds: '' }),
    { ok: false, error: 'Type the reps you did.' });
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 8, reps_max: 10, weight_kg: 60 }, { reps: '9', kg: '62,5', seconds: '' }),
    { ok: true, set: { reps: 9, weight_kg: 62.5, seconds: null } });
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 8 }, { reps: '', kg: '', seconds: '' }),
    { ok: true, set: { reps: 8, weight_kg: null, seconds: null } });
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 8 }, { reps: '8', kg: 'heavy', seconds: '' }),
    { ok: false, error: 'Weight should be a number, like 62.5.' });
  assert.deepEqual(resolveSetEntry('reps', { reps_min: 6, reps_max: 8 }, { reps: '7', kg: '20', seconds: '' }),
    { ok: true, set: { reps: 7, weight_kg: null, seconds: null } });
  assert.deepEqual(resolveSetEntry('time', { seconds: 45 }, { reps: '', kg: '', seconds: '' }),
    { ok: true, set: { reps: null, weight_kg: null, seconds: 45 } });
  assert.deepEqual(resolveSetEntry('time', {}, { reps: '', kg: '', seconds: '' }),
    { ok: false, error: 'Type the seconds you held.' });
  assert.deepEqual(resolveSetEntry('weight_reps', undefined, { reps: '5', kg: '', seconds: '' }),
    { ok: true, set: { reps: 5, weight_kg: null, seconds: null } });
});

test('a tick with blank boxes takes last time\'s numbers for that set', () => {
  const blank = { reps: '', kg: '', seconds: '' };
  const range = { reps_min: 6, reps_max: 8, weight_kg: null };
  // A range used to need the reps typed: with a last time, a straight tick saves it
  assert.deepEqual(resolveSetEntry('weight_reps', range, blank, 'kg', [], { reps: 7, weight_kg: 22.5, seconds: null }),
    { ok: true, set: { reps: 7, weight_kg: 22.5, seconds: null } });
  // Last time comes before the plan's own numbers
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 10, reps_max: 10, weight_kg: 60 }, blank, 'kg', [], { reps: 9, weight_kg: 62.5, seconds: null }),
    { ok: true, set: { reps: 9, weight_kg: 62.5, seconds: null } });
  // Whatever is typed still wins, box by box
  assert.deepEqual(resolveSetEntry('weight_reps', range, { reps: '8', kg: '', seconds: '' }, 'kg', [], { reps: 7, weight_kg: 22.5, seconds: null }),
    { ok: true, set: { reps: 8, weight_kg: 22.5, seconds: null } });
  assert.deepEqual(resolveSetEntry('weight_reps', range, { reps: '', kg: '25', seconds: '' }, 'kg', [], { reps: 7, weight_kg: 22.5, seconds: null }),
    { ok: true, set: { reps: 7, weight_kg: 25, seconds: null } });
  // In pounds the saved weight is last time's kilograms exactly, not a rounded trip through pounds
  assert.deepEqual(resolveSetEntry('weight_reps', range, blank, 'lbs', [], { reps: 7, weight_kg: 22.5, seconds: null }),
    { ok: true, set: { reps: 7, weight_kg: 22.5, seconds: null } });
  // Last time without a weight: the plan's weight, if it has one
  assert.deepEqual(resolveSetEntry('weight_reps', { reps_min: 6, reps_max: 8, weight_kg: 20 }, blank, 'kg', [], { reps: 7, weight_kg: null, seconds: null }),
    { ok: true, set: { reps: 7, weight_kg: 20, seconds: null } });
  // Reps only, and holds
  assert.deepEqual(resolveSetEntry('reps', range, blank, 'kg', [], { reps: 12, weight_kg: null, seconds: null }),
    { ok: true, set: { reps: 12, weight_kg: null, seconds: null } });
  assert.deepEqual(resolveSetEntry('time', { seconds: 45 }, blank, 'kg', [], { reps: null, weight_kg: null, seconds: 40 }),
    { ok: true, set: { reps: null, weight_kg: null, seconds: 40 } });
  // A first time has no last time: a range still needs the real number
  assert.deepEqual(resolveSetEntry('weight_reps', range, blank, 'kg', [], null), { ok: false, error: 'Type the reps you did.' });
});

test('workout states for the calendar', () => {
  const base = { sets: [], status: 'planned' };
  assert.equal(sessionState({ ...base, session_date: '2026-12-09' }, '2026-12-09'), 'today');
  assert.equal(sessionState({ ...base, session_date: '2026-12-08' }, '2026-12-09'), 'missed');
  assert.equal(sessionState({ ...base, session_date: '2026-12-12' }, '2026-12-09'), 'planned');
  assert.equal(sessionState({ ...base, status: 'removed', session_date: '2026-12-08' }, '2026-12-09'), 'removed');
  assert.equal(sessionState({ ...base, status: 'done', session_date: '2026-12-08' }, '2026-12-09'), 'done');
  assert.equal(sessionState({ sets: [{}], status: 'planned', session_date: '2026-12-08' }, '2026-12-09'), 'in_progress');
});

const benchBlock = { key: 'b1', exercise_id: A, name: 'Bench press', kind: 'weight_reps', sets: [{ reps_min: 8 }, { reps_min: 8 }, { reps_min: 8 }] };
const plankBlock = { key: 'p1', exercise_id: B, name: 'Plank', kind: 'time', sets: [{ seconds: 45 }] };

test('new bests beat the best set before this workout; a first time is not a "best"', () => {
  const session = {
    blocks: [benchBlock, plankBlock],
    sets: [
      { block_key: 'b1', set_index: 0, exercise_id: A, reps: 10, weight_kg: 60, seconds: null },
      { block_key: 'b1', set_index: 1, exercise_id: A, reps: 8, weight_kg: 62.5, seconds: null },
      { block_key: 'p1', set_index: 0, exercise_id: B, reps: null, weight_kg: null, seconds: 50 },
    ],
    history: {
      [A]: { last: null, best: { date: '2026-12-01', reps: 10, weight_kg: 60, seconds: null } },
      [B]: { last: null, best: null },
    },
  };
  const bests = newBests(session);
  assert.equal(bests.length, 1);
  assert.equal(bests[0].name, 'Bench press');
  assert.equal(formatSet(bests[0].kind, bests[0].set), '62.5 × 8');
  assert.equal(unloggedSetCount(session), 1); // bench set 3
});

test('last time: the same set number, else the last set done', () => {
  const history = { sets: [{ set_index: 0, reps: 10, weight_kg: 57.5, seconds: null }, { set_index: 1, reps: 9, weight_kg: 57.5, seconds: null }] };
  assert.equal(lastTimeFor(history, 1).reps, 9);
  assert.equal(lastTimeFor(history, 2).reps, 9);
  assert.equal(lastTimeFor(null, 0), null);
});

test('progress points use the top set of each workout', () => {
  const points = progressPoints({
    exercise_id: A, name: 'Bench press', kind: 'weight_reps', body_part: 'Chest', last_date: '2026-12-08',
    sessions: [
      { session_id: '1', date: '2026-12-01', workout: 'Upper A', sets: [{ set_index: 0, reps: 10, weight_kg: 57.5, seconds: null }, { set_index: 1, reps: 8, weight_kg: 57.5, seconds: null }] },
      { session_id: '2', date: '2026-12-08', workout: 'Upper A', sets: [{ set_index: 0, reps: 10, weight_kg: 60, seconds: null }] },
    ],
  });
  assert.deepEqual(points, [
    { date: '2026-12-01', value: 57.5, label: '57.5 × 10' },
    { date: '2026-12-08', value: 60, label: '60 × 10' },
  ]);
});

test('builder checks word the same rules the server enforces', () => {
  assert.equal(workoutProblem('  ', [benchBlock]), 'Give the workout a name.');
  assert.equal(workoutProblem('Upper A', []), 'Add at least one exercise.');
  assert.equal(workoutProblem('Upper A', [{ ...benchBlock, sets: [{ reps_min: 10, reps_max: 8 }] }]),
    'Bench press: a rep range goes from the lower number to the higher one.');
  assert.equal(workoutProblem('Upper A', [{ ...benchBlock, tempo: { up: 'X', top: 0, down: 3, bottom: 21 } }]),
    'Bench press: tempo takes whole seconds from 0 to 20, or X for Up.');
  assert.equal(workoutProblem('Upper A', [benchBlock, plankBlock]), null);
  const rest = [null, null, null, null, null, null, null];
  assert.equal(programProblem('Plan', { phases: [{ weeks: 4, days: rest }] }),
    'Pick at least one training day, or add cardio or a habit.');
  assert.equal(programProblem('Plan', { phases: [{ weeks: 4, days: rest }], cardio: { minutes: 30, days: [1] } }), null);
  // A running habit is enough on its own; an ended one (until set) isn't
  assert.equal(programProblem('Plan', { phases: [{ weeks: 4, days: rest }], habits: [{ key: A, name: 'Creatine', days: [1, 2, 3, 4, 5, 6, 7] }] }), null);
  assert.equal(programProblem('Plan', {
    phases: [{ weeks: 4, days: rest }],
    habits: [{ key: A, name: 'Creatine', days: [1], from: '2026-12-01', until: '2026-12-08' }],
  }), 'Pick at least one training day, or add cardio or a habit.');
  assert.equal(programProblem('Plan', { phases: [{ weeks: 40, days: [A, null, null, null, null, null, null] }, { weeks: 13, days: [A, null, null, null, null, null, null] }] }),
    'A program can run for up to 52 weeks in total.');
});

test('errors: server wording passes through, everything else gets plain words', () => {
  assert.equal(trainingErrorMessage({ code: 'P0001', message: 'Pick a start date from today onwards.' }), 'Pick a start date from today onwards.');
  assert.equal(trainingErrorMessage({ code: '42501', message: 'Access denied' }), "You don't have access to that.");
  assert.equal(trainingErrorMessage(new TypeError('Failed to fetch')), "Couldn't reach the server. Check your connection and try again.");
  assert.equal(trainingErrorMessage({ code: '23505', message: 'duplicate key' }), 'That name is already taken in the library.');
  assert.equal(trainingErrorMessage({ code: 'XX000', message: 'internal' }, 'Could not save.'), 'Could not save.');
});

test('a set beats last time when it is heavier, or the same weight for more reps', async () => {
  const { beatLastTime } = await import('../utils/training.ts');
  const last = { sets: [{ set_index: 0, reps: 10, weight_kg: 57.5, seconds: null }, { set_index: 1, reps: 9, weight_kg: 57.5, seconds: null }] };
  assert.equal(beatLastTime('weight_reps', { set_index: 0, reps: 10, weight_kg: 60, seconds: null }, last), true);
  assert.equal(beatLastTime('weight_reps', { set_index: 1, reps: 10, weight_kg: 57.5, seconds: null }, last), true);
  assert.equal(beatLastTime('weight_reps', { set_index: 1, reps: 9, weight_kg: 57.5, seconds: null }, last), false);
  assert.equal(beatLastTime('weight_reps', { set_index: 0, reps: 12, weight_kg: 55, seconds: null }, last), false);
  assert.equal(beatLastTime('weight_reps', { set_index: 0, reps: 12, weight_kg: 55, seconds: null }, null), false);
});

test('one name per library: capitals and extra spaces do not make a name new', () => {
  assert.equal(nameTakenProblem('workout', 'Lower A', ['Upper A', 'Upper B']), null);
  assert.equal(
    nameTakenProblem('workout', '  lower   a ', ['Upper A', 'Lower A']),
    'You already have a workout called Lower A. Give this one a different name.'
  );
  assert.equal(nameTakenProblem('program', 'Push', []), null);
  assert.equal(trainingErrorMessage(Object.assign(new Error('Taken'), { code: 'P0001' })), 'Taken');
});

test('who may open the Program part: staff always, a client only once the owner switches it on', () => {
  // Off by default: a client is turned away once the app has heard back
  assert.equal(programAccess({ staff: false, enabled: false, checked: true }), 'no');
  // Switched on for this client
  assert.equal(programAccess({ staff: false, enabled: true, checked: true }), 'yes');
  // Staff see their own whatever the switch says
  assert.equal(programAccess({ staff: true, enabled: false, checked: true }), 'yes');
  // A remembered yes shows at once; anything else waits for the answer
  // instead of turning the person away on a guess
  assert.equal(programAccess({ staff: false, enabled: true, checked: false }), 'yes');
  assert.equal(programAccess({ staff: true, enabled: false, checked: false }), 'yes');
  assert.equal(programAccess({ staff: false, enabled: false, checked: false }), 'checking');
});

test('a walk is a line of words: no sets, the coach types what to do', () => {
  // The Walking exercise, however it is described
  for (const name of ['Walking', 'walking', ' Walk ', 'Incline walk', 'Incline walking', 'Treadmill walk', 'Brisk outdoor walk']) {
    assert.equal(isTextOnly({ kind: 'time', name }), true, name);
  }
  // Timed holds, carries and drills keep their sets and seconds, even with "walk" in the name
  for (const name of ['Plank', 'Wall sit', 'Deep squat hold', 'Bar hang', "Farmer's carry", "Farmer's walk", 'Bear walk', 'Monster walk', 'Walking high knees', 'Sidewalk stretch', 'Running', 'Cycling', 'Cardio']) {
    assert.equal(isTextOnly({ kind: 'time', name }), false, name);
  }
  // A weighted or counted exercise is never one, whatever it is called
  assert.equal(isTextOnly({ kind: 'weight_reps', name: 'Walking' }), false);
  assert.equal(isTextOnly({ kind: 'weight_reps', name: 'Walking lunge' }), false);
  assert.equal(isTextOnly({ kind: 'reps', name: 'Walk' }), false);
  assert.equal(isTextOnly({ kind: 'time' }), false);

  // What the coach typed, trimmed
  assert.equal(lineText({ sets: [{ seconds: null }], text: '  20 min at 15 incline, 3 kmph ' }), '20 min at 15 incline, 3 kmph');
  // A line saved before it had a box reads as its minutes
  assert.equal(lineText({ sets: [{ seconds: 600 }] }), '10 min');
  assert.equal(lineText({ sets: [{ seconds: 1200 }], text: null }), '20 min');
  assert.equal(lineText({ sets: [{ seconds: 90 }] }), '1 min 30 sec');
  assert.equal(lineText({ sets: [{ seconds: 45 }] }), '45 sec');
  // Cleared by the coach stays cleared, even if an old time is still there
  assert.equal(lineText({ sets: [{ seconds: 600 }], text: '' }), '');
  assert.equal(lineText({ sets: [{}] }), '');

  // The summary is the words, never "1 set × 10:00"
  assert.equal(blockSummary({ kind: 'time', name: 'Walking', sets: [{ seconds: 600 }] }), '10 min');
  assert.equal(blockSummary({ kind: 'time', name: 'Walking', sets: [{ seconds: null }], text: '10 min before, 20 min after' }), '10 min before, 20 min after');
  assert.equal(blockSummary({ kind: 'time', name: 'Plank', sets: [{ seconds: 45 }] }), '1 set × 45s');
});

test('a walk counts as one tick, however many sets it was saved with', () => {
  const squat = { key: 'a', exercise_id: 'e1', name: 'Back squat', kind: 'weight_reps', notes: null, sets: [{}, {}, {}] };
  const walk = { key: 'w', exercise_id: 'e2', name: 'Walking', kind: 'time', notes: null, sets: [{}, {}, {}] };
  assert.equal(totalSets([squat, walk]), 4);
  assert.equal(unloggedSetCount({ blocks: [squat, walk], sets: [] }), 4);
  const ticked = { block_key: 'w', set_index: 0, reps: null, weight_kg: null, seconds: 60 };
  assert.equal(unloggedSetCount({ blocks: [squat, walk], sets: [ticked] }), 3);
});

test('a program ended early today is over for the coach, one on its last planned day is not', () => {
  const content = { phases: [{ name: 'Phase 1', weeks: 2, days: [null, null, null, null, null, null, null] }] };
  const program = (end_date) => ({ start_date: '2026-12-07', end_date, content });
  assert.equal(isOverProgram(program('2026-12-20'), '2026-12-20'), false); // last planned day
  assert.equal(isOverProgram(program('2026-12-20'), '2026-12-21'), true);
  assert.equal(isOverProgram(program('2026-12-15'), '2026-12-15'), true); // ended early, today
  assert.equal(isOverProgram(program('2026-12-15'), '2026-12-14'), false); // still to come
});

test('a run is typed in minutes and saved in seconds; every other timed exercise stays in seconds', () => {
  for (const name of ['Running', ' run ', 'Easy run', 'Treadmill running', 'Zone 2 run', 'Jogging']) assert.equal(inMinutes({ kind: 'time', name }), true, name);
  for (const name of ['Plank', 'Bar hang', 'Walking', 'Jumping jack', 'Runner stretch', "Runner's lunge", 'Battle ropes', '']) assert.equal(inMinutes({ kind: 'time', name }), false, name);
  assert.equal(inMinutes({ kind: 'reps', name: 'Running' }), false);
  assert.equal(inMinutes(undefined), false);

  const typed = (seconds) => ({ reps: '', kg: '', seconds });
  const saved = (seconds) => ({ ok: true, set: { reps: null, weight_kg: null, seconds } });
  const run = (raw, target = {}, last = null) => resolveSetEntry('time', target, typed(raw), 'kg', [], last, true);
  assert.deepEqual(run('40'), saved(2400));
  assert.deepEqual(run('32.5'), saved(1950));
  assert.deepEqual(run('32,5'), saved(1950));
  // A blank box is the time it shows, already in seconds: never multiplied again
  assert.deepEqual(run('', { seconds: 2400 }), saved(2400));
  assert.deepEqual(run('', { seconds: 2400 }, { seconds: 1800 }), saved(1800));
  assert.equal(run('').error, 'Type the minutes you ran.');
  assert.equal(run('forty').error, 'Minutes should be a number, like 40 or 32.5.');
  assert.equal(run('0').error, 'Minutes should be between 1 and 1440.');
  assert.equal(run('2400').error, 'Minutes should be between 1 and 1440.');
  assert.deepEqual(resolveSetEntry('time', {}, typed('45')), saved(45));

  assert.equal(timeBoxText(2400, true), '40');
  assert.equal(timeBoxText(1950, true), '32.5');
  assert.equal(timeBoxText(45, false), '45');
  // Shown in minutes and saved back untouched, no time moves by a second
  for (let s = 1; s <= 86400; s++) if (typedSeconds(timeBoxText(s, true), true) !== s) assert.fail(`${s} seconds changed`);
});
