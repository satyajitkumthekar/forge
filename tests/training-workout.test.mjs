/**
 * Tests for the workout-screen helpers: the plan line and tempo in words,
 * which exercise opens and which are finished, set progress, the best-set and
 * top-set lines, how-to steps, who may remove what, the add-a-workout window,
 * a workout row's sub line, the week label and the picker's "last time".
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTextOnly as isTextOnlyShared, lineText as lineTextShared } from '../utils/training.ts';
import {
  ADD_WINDOW,
  addedByClient,
  bestLine,
  blockProgress,
  canAddWorkoutOn,
  canMoveOrRemove,
  canChangeBlock, changeWords,
  dayMonthOf,
  dayTitle,
  finishedLine,
  isTextOnly,
  lineText,
  firstUnfinished,
  foldedLine,
  HOW_TO_MAX,
  howToFields,
  howToParts,
  howToSteps,
  howToText,
  howToForLine,
  ownHowToText,
  lastTimeLabels,
  MAX_SET_ROWS,
  namesList,
  nextUnfinished,
  PICKER_PARTS,
  planLine,
  TEXT_ONLY_SECONDS,
  repsRange,
  rowCount,
  sessionLineParts,
  sessionWeekLabel,
  setProgress,
  setText,
  shortSetText,
  tempoCode,
  tempoSentence,
  changeSets,
  DROP_SET_HOW,
  dropSetHow,
  dropSetNumbers,
  dropSetWhere,
  restText,
  supersetPlaces,
  supersetHow,
  supersetSentence,
  targetNote,
  programTargets,
  withTargets,
  withTargetNotes,
  liveTargetNote,
  programNotes,
  targetContext,
  targetAsk,
  tidySupersets,
  clockText,
  NAMED_REST,
  namedRestText,
  restSecondsFor,
  SUPERSET_NAMES,
  supersetLabel,
  supersetNames,
  WARM_UP_MAX,
  warmUpCount,
  warmUpHow,
  warmUpPercents,
  warmUpWeight,
  workoutRuns,
} from '../utils/training-workout.ts';

const TODAY = '2026-12-10'; // a Thursday

const set = (block_key, set_index, reps = 8, weight_kg = 60, seconds = null) => ({
  block_key,
  set_index,
  exercise_id: `ex-${block_key}`,
  reps,
  weight_kg,
  seconds,
});

const block = (key, n = 3, extra = {}) => ({
  key,
  exercise_id: `ex-${key}`,
  name: key,
  kind: 'weight_reps',
  sets: Array.from({ length: n }, () => ({ reps_min: 8, reps_max: 10 })),
  ...extra,
});

// ============================================
// WORDS
// ============================================

test('the question on Finish names what was swapped and what was deleted', () => {
  const blocks = [{ key: 'n', name: 'Goblet Squat' }];
  assert.equal(
    changeWords({ blocks, changes: [{ from: 'a', name: 'Deadlift', to: 'n' }, { from: 'b', name: 'Leg Curl', to: null }] }),
    'Goblet Squat replaces Deadlift. Leg Curl is removed.'
  );
  assert.equal(changeWords({ blocks, changes: null }), '');
  assert.equal(changeWords({ blocks }), '');
});

test('dayTitle and dayMonthOf', () => {
  assert.equal(dayTitle(TODAY), 'Thursday 10 Dec');
  assert.equal(dayTitle('2027-01-03'), 'Sunday 3 Jan');
  assert.equal(dayMonthOf('2026-11-12', TODAY), '12 Nov');
  assert.equal(dayMonthOf('2025-11-12', TODAY), '12 Nov 2025');
});

test('setText and shortSetText', () => {
  assert.equal(setText('weight_reps', { reps: 5, weight_kg: 100, seconds: null }), '100 kg × 5');
  assert.equal(setText('weight_reps', { reps: 8, weight_kg: 62.5, seconds: null }), '62.5 kg × 8');
  assert.equal(setText('weight_reps', { reps: 8, weight_kg: 0, seconds: null }), '8 reps');
  assert.equal(setText('weight_reps', { reps: 8, weight_kg: null, seconds: null }), '8 reps');
  assert.equal(setText('reps', { reps: 1, weight_kg: null, seconds: null }), '1 rep');
  assert.equal(setText('time', { reps: null, weight_kg: null, seconds: 45 }), '45s');
  assert.equal(setText('time', { reps: null, weight_kg: null, seconds: 90 }), '1:30');
  assert.equal(shortSetText('weight_reps', { reps: 5, weight_kg: 100, seconds: null }), '100 × 5');
  assert.equal(shortSetText('reps', { reps: 12, weight_kg: null, seconds: null }), '12 reps');
});

test('repsRange uses an en dash for ranges', () => {
  assert.equal(repsRange({ reps_min: 8, reps_max: 10 }), '8–10');
  assert.equal(repsRange({ reps_min: 8, reps_max: 8 }), '8');
  assert.equal(repsRange({ reps_min: 8 }), '8');
  assert.equal(repsRange({ reps_max: 12 }), '12');
  assert.equal(repsRange({}), null);
});

test('planLine: sets, reps, kilograms and the tempo as text', () => {
  const tempo = { up: 1, top: 0, down: 3, bottom: 1 };
  assert.equal(planLine({ kind: 'weight_reps', sets: [{ reps_min: 8, reps_max: 10 }, { reps_min: 8, reps_max: 10 }, { reps_min: 8, reps_max: 10 }], tempo }), '3 sets · 8–10 reps · tempo 1·0·3·1');
  assert.equal(planLine({ kind: 'weight_reps', sets: [{ reps_min: 8, weight_kg: 60 }, { reps_min: 8, weight_kg: 60 }] }), '2 sets · 8 reps · 60 kg');
  assert.equal(
    planLine({ kind: 'weight_reps', sets: [{ reps_min: 12, weight_kg: 50 }, { reps_min: 10, weight_kg: 55 }, { reps_min: 8, weight_kg: 60 }] }),
    '3 sets · 12, 10, 8 reps · 50, 55, 60 kg'
  );
  assert.equal(planLine({ kind: 'reps', sets: [{ reps_min: 1 }] }), '1 set · 1 rep');
  assert.equal(planLine({ kind: 'time', sets: [{ seconds: 45 }, { seconds: 45 }] }), '2 sets · 45s');
  // A client's added exercise: three empty sets
  assert.equal(planLine({ kind: 'weight_reps', sets: [{}, {}, {}], tempo: null }), '3 sets');
  assert.equal(planLine({ kind: 'weight_reps', sets: [{ reps_min: 8, reps_max: 10 }], tempo: { up: 'X', top: 0, down: 2, bottom: 0 } }), '1 set · 8–10 reps · tempo X·0·2·0');
});

test('tempo in the owner order: up, the top, down, the bottom', () => {
  const t = { up: 1, top: 0, down: 3, bottom: 1 };
  assert.equal(tempoCode(t), '1·0·3·1');
  assert.equal(tempoSentence(t), '1s up, no pause at the top, 3s down, 1s pause at the bottom');
  assert.equal(tempoSentence({ up: 'X', top: 2, down: 4, bottom: 0 }), 'explosive up, 2s pause at the top, 4s down, no pause at the bottom');
});

test('bestLine: the best before this workout, or a first time', () => {
  assert.equal(bestLine('weight_reps', { reps: 8, weight_kg: 100, seconds: null, date: '2026-11-12' }, TODAY), 'Best set 100 kg × 8 on 12 Nov');
  assert.equal(bestLine('reps', { reps: 15, weight_kg: null, seconds: null, date: '2025-03-02' }, TODAY), 'Best set 15 reps on 2 Mar 2025');
  assert.equal(bestLine('weight_reps', null, TODAY), 'First time doing this one');
  assert.equal(bestLine('time', undefined, TODAY), 'First time doing this one');
});

// ============================================
// THE EXERCISE LIST
// ============================================

test('rowCount: its sets, never fewer than logged, warm-ups not counted', () => {
  const b = block('a', 3);
  assert.equal(rowCount(b, []), 3);
  assert.equal(rowCount(b, [set('a', 4)]), 5);
  assert.equal(rowCount(b, [set('b', 7)]), 3);
  assert.equal(rowCount(b, [set('a', 400)]), MAX_SET_ROWS);
  assert.equal(rowCount({ ...b, warm_ups: 2 }, []), 3);
});

test('blockProgress: finished when every row is ticked', () => {
  const b = block('a', 3);
  assert.deepEqual(blockProgress(b, []), { logged: 0, rows: 3, finished: false });
  assert.deepEqual(blockProgress(b, [set('a', 0), set('a', 1)]), { logged: 2, rows: 3, finished: false });
  assert.deepEqual(blockProgress(b, [set('a', 0), set('a', 1), set('a', 2)]), { logged: 3, rows: 3, finished: true });
  assert.equal(blockProgress({ key: 'z', sets: [] }, []).finished, false);
});

test('setProgress counts ticked rows out of rows shown', () => {
  const blocks = [block('a', 4), block('b', 3), block('c', 3)];
  assert.deepEqual(setProgress(blocks, []), { done: 0, total: 10 });
  assert.deepEqual(setProgress(blocks, [set('a', 0), set('a', 1), set('b', 0)]), { done: 3, total: 10 });
  assert.deepEqual(setProgress([], []), { done: 0, total: 0 });
});

test('firstUnfinished and nextUnfinished pick the exercise to open', () => {
  const blocks = [block('a', 2), block('b', 2), block('c', 2)];
  const aDone = [set('a', 0), set('a', 1)];
  assert.equal(firstUnfinished(blocks, []), 'a');
  assert.equal(firstUnfinished(blocks, aDone), 'b');
  assert.equal(firstUnfinished(blocks, [...aDone, set('b', 0), set('b', 1), set('c', 0), set('c', 1)]), null);
  assert.equal(firstUnfinished([], []), null);
  // Finishing b opens c; finishing c (with a still open) goes back up to a
  const bDone = [set('b', 0), set('b', 1)];
  assert.equal(nextUnfinished(blocks, bDone, 'b'), 'c');
  assert.equal(nextUnfinished(blocks, [set('c', 0), set('c', 1)], 'c'), 'a');
  assert.equal(nextUnfinished(blocks, [...aDone, ...bDone, set('c', 0), set('c', 1)], 'c'), null);
});

test('finishedLine and foldedLine', () => {
  const b = block('a', 4);
  const sets = [set('a', 0, 5, 95), set('a', 1, 5, 100), set('a', 2, 6, 97.5), set('a', 3, 4, 100)];
  assert.equal(finishedLine(b, sets), 'Top set 100 kg × 5 · 4 of 4 sets');
  assert.equal(finishedLine({ key: 'r', kind: 'reps', sets: [{}] }, [{ ...set('r', 0, 12, null) }]), 'Top set 12 reps · 1 of 1 set');
  const c = block('c', 3, { tempo: { up: 1, top: 0, down: 3, bottom: 1 } });
  assert.equal(foldedLine(c, []), '3 sets · 8–10 reps · tempo 1·0·3·1');
  assert.equal(foldedLine(c, [set('c', 0)]), '3 sets · 8–10 reps · tempo 1·0·3·1 · 1 of 3 done');
});

test('howToSteps splits lines and drops typed numbering', () => {
  const text = '1. Stand tall with the bar at your hips.\n\n2) Push your hips back.\n- Stop at a stretch.\n  Drive your hips forward.  ';
  assert.deepEqual(howToSteps(text), [
    'Stand tall with the bar at your hips.',
    'Push your hips back.',
    'Stop at a stretch.',
    'Drive your hips forward.',
  ]);
  assert.deepEqual(howToSteps('10 reps a side, slow.'), ['10 reps a side, slow.']);
  // One paragraph: a step per sentence, decimals kept whole
  assert.deepEqual(
    howToSteps('Lie with your eyes under the bar. Lower it to mid-chest, then press up. Add 2.5 kg when it moves fast.'),
    ['Lie with your eyes under the bar.', 'Lower it to mid-chest, then press up.', 'Add 2.5 kg when it moves fast.']
  );
  assert.deepEqual(howToSteps('Brace. keep going'), ['Brace. keep going']);
  // ! and ? end a sentence too, and extra spaces between sentences are dropped
  assert.deepEqual(
    howToSteps('Brace hard!  Then pull. Ready?   Go again... Rest 90 s. now breathe'),
    ['Brace hard!', 'Then pull.', 'Ready?', 'Go again...', 'Rest 90 s. now breathe']
  );
  assert.deepEqual(howToSteps(null), []);
  assert.deepEqual(howToSteps('   \n  '), []);
});

test('how to do it reads and writes as technique, tempo and attention', () => {
  const text =
    'Technique: Knee and hand on the bench.\nLet the arm hang loose.\nTempo: Pull 1s · squeeze 1s · 2s down\nAttention: Trace your elbow. Forget the dumbbell exists.';
  assert.deepEqual(howToFields(text), {
    technique: 'Knee and hand on the bench.\nLet the arm hang loose.',
    tempo: 'Pull 1s · squeeze 1s · 2s down',
    attention: 'Trace your elbow. Forget the dumbbell exists.',
  });
  assert.deepEqual(howToParts(text), {
    technique: ['Knee and hand on the bench.', 'Let the arm hang loose.'],
    tempo: 'Pull 1s · squeeze 1s · 2s down',
    attention: 'Trace your elbow. Forget the dumbbell exists.',
  });
  // What the form saves reads back the same
  assert.equal(howToText(howToFields(text)), text);
  // Labels in any case, any order, with stray spaces and blank lines
  assert.deepEqual(howToParts('  attention :  Heels.\n\nTECHNIQUE: Sit down slowly. Then stand.'), {
    technique: ['Sit down slowly.', 'Then stand.'],
    tempo: null,
    attention: 'Heels.',
  });
  // Text written before the three parts is all technique, and stays plain when saved
  const old = 'Bar on your upper back. Sit down between your heels, then drive up.';
  assert.deepEqual(howToParts(old), {
    technique: ['Bar on your upper back.', 'Sit down between your heels, then drive up.'],
    tempo: null,
    attention: null,
  });
  assert.equal(howToText(howToFields(old)), old);
  assert.equal(howToText({ technique: '', tempo: ' 2s down \n fast up ', attention: '' }), 'Tempo: 2s down fast up');
  assert.equal(howToText({ technique: '', tempo: '', attention: '' }), '');
  assert.deepEqual(howToParts(null), { technique: [], tempo: null, attention: null });
  // The three parts, full, still fit the library's one text
  const full = howToText({
    technique: 'a'.repeat(HOW_TO_MAX.technique),
    tempo: 'b'.repeat(HOW_TO_MAX.tempo),
    attention: 'c'.repeat(HOW_TO_MAX.attention),
  });
  assert.ok(full.length <= 2000);
});

// ============================================
// WHAT THE CLIENT MAY CHANGE
// ============================================

test('canChangeBlock: any exercise with nothing ticked, unless the workout is removed', () => {
  const day = { status: 'planned', sets: [] };
  assert.equal(canChangeBlock(day, { key: 'a' }), true);
  assert.equal(canChangeBlock({ ...day, status: 'done' }, { key: 'a' }), true);
  assert.equal(canChangeBlock({ ...day, sets: [set('a', 0)] }, { key: 'a' }), false);
  assert.equal(canChangeBlock({ ...day, sets: [set('b', 0)] }, { key: 'a' }), true);
  assert.equal(canChangeBlock({ ...day, status: 'removed' }, { key: 'a' }), false);
});

test('addedByClient and canMoveOrRemove', () => {
  assert.equal(addedByClient({ origin: 'client' }), true);
  assert.equal(addedByClient({ origin: 'coach' }), false);
  assert.equal(canMoveOrRemove({ status: 'planned', sets: [] }), true);
  assert.equal(canMoveOrRemove({ status: 'planned', sets: [set('a', 0)] }), false);
  assert.equal(canMoveOrRemove({ status: 'done', sets: [] }), false);
  assert.equal(canMoveOrRemove({ status: 'removed', sets: [] }), false);
});

test('canAddWorkoutOn: 6 days ago to 62 days ahead', () => {
  assert.deepEqual(ADD_WINDOW, { back: 6, ahead: 62 });
  assert.equal(canAddWorkoutOn(TODAY, TODAY), true);
  assert.equal(canAddWorkoutOn('2026-12-04', TODAY), true);
  assert.equal(canAddWorkoutOn('2026-12-03', TODAY), false);
  assert.equal(canAddWorkoutOn('2027-02-10', TODAY), true);
  assert.equal(canAddWorkoutOn('2027-02-11', TODAY), false);
});

// ============================================
// ADD A WORKOUT
// ============================================

const text = (parts) => parts.map((p) => p.text).join(' · ');

test('sessionLineParts: added by you, the state and the counts', () => {
  const blocks = [block('a', 4), block('b', 5)];
  const base = { origin: 'schedule', status: 'planned', session_date: TODAY, blocks, sets: [] };
  assert.equal(text(sessionLineParts(base, TODAY)), '2 exercises · 9 sets');
  assert.equal(text(sessionLineParts({ ...base, origin: 'client', status: 'done', sets: Array.from({ length: 9 }, (_, i) => set('a', i)) }, TODAY)), 'Added by you · done · 9 sets');
  assert.equal(text(sessionLineParts({ ...base, sets: [set('a', 0), set('a', 1)] }, TODAY)), 'In progress · 2 of 9 sets');
  const missed = sessionLineParts({ ...base, session_date: '2026-12-08' }, TODAY);
  assert.equal(text(missed), 'Missed · 2 exercises · 9 sets');
  assert.equal(missed[0].tone, 'warn');
  assert.equal(text(sessionLineParts({ ...base, origin: 'client', blocks: [] }, TODAY)), 'Added by you · no exercises yet');
  assert.equal(text(sessionLineParts({ ...base, blocks: [] }, TODAY)), 'No exercises yet');
  assert.equal(text(sessionLineParts({ ...base, status: 'removed' }, TODAY)), 'Removed · 2 exercises · 9 sets');
});

test('sessionWeekLabel: the week of the program it belongs to', () => {
  const programs = [{ id: 'p', start_date: '2026-10-12', content: { phases: [{ weeks: 8, days: [] }, { weeks: 4, days: [] }] } }];
  assert.equal(sessionWeekLabel({ client_program_id: 'p', week_number: 9, session_date: TODAY }, programs), 'Week 9 of 12');
  assert.equal(sessionWeekLabel({ client_program_id: 'p', week_number: null, session_date: TODAY }, programs), 'Week 9 of 12');
  assert.equal(sessionWeekLabel({ client_program_id: null, week_number: null, session_date: TODAY }, programs), null);
  assert.equal(sessionWeekLabel({ client_program_id: 'gone', week_number: 2, session_date: TODAY }, programs), null);
});

// ============================================
// THE PICKER
// ============================================

test('lastTimeLabels: the top set of the latest workout', () => {
  const labels = lastTimeLabels([
    {
      exercise_id: 'squat',
      kind: 'weight_reps',
      sessions: [
        { session_id: 's1', date: '2026-11-30', workout: 'Lower A', sets: [{ set_index: 0, reps: 5, weight_kg: 105, seconds: null }] },
        { session_id: 's2', date: '2026-12-07', workout: 'Lower A', sets: [{ set_index: 0, reps: 5, weight_kg: 95, seconds: null }, { set_index: 1, reps: 5, weight_kg: 100, seconds: null }] },
      ],
    },
    { exercise_id: 'plank', kind: 'time', sessions: [{ session_id: 's3', date: '2026-12-01', workout: 'Core', sets: [{ set_index: 0, reps: null, weight_kg: null, seconds: 60 }] }] },
    { exercise_id: 'never', kind: 'reps', sessions: [] },
  ]);
  assert.deepEqual(labels, { squat: 'last time 100 × 5', plank: 'last time 1:00' });
});

test('PICKER_PARTS and namesList', () => {
  assert.deepEqual([...PICKER_PARTS], ['Legs', 'Glutes', 'Back', 'Chest', 'Shoulders', 'Arms', 'Core', 'Full body']);
  assert.equal(namesList([]), '');
  assert.equal(namesList(['Leg curl']), 'Leg curl');
  assert.equal(namesList(['Leg curl', 'Hip thrust']), 'Leg curl and Hip thrust');
  assert.equal(namesList(['A', 'B', 'C']), 'A, B and C');
});

test('supersets: two or more exercises next to each other with the same id', () => {
  const blocks = [
    { key: 'a', superset: 'x' },
    { key: 'b', superset: 'x' },
    { key: 'c' },
    { key: 'd', superset: 'x' },
    { key: 'e', superset: 'y' },
    { key: 'f', superset: 'y' },
    { key: 'g', superset: 'y' },
  ];
  const places = supersetPlaces(blocks);
  assert.deepEqual(places.get('a'), { keys: ['a', 'b'], position: 0 });
  assert.deepEqual(places.get('b'), { keys: ['a', 'b'], position: 1 });
  // c has no id; d shares x but stands apart from a and b, so it is on its own
  assert.equal(places.has('c'), false);
  assert.equal(places.has('d'), false);
  assert.deepEqual(places.get('g'), { keys: ['e', 'f', 'g'], position: 2 });
  assert.equal(supersetPlaces([]).size, 0);
});

test('supersets: saving drops an id left on a lone exercise and keeps real ones', () => {
  const tidy = tidySupersets([
    { key: 'a', superset: 'x', name: 'Row' },
    { key: 'b', name: 'Press' },
    { key: 'c', superset: 'x', name: 'Curl' },
    { key: 'd', superset: 'y', name: 'Dip' },
    { key: 'e', superset: 'y', name: 'Fly' },
  ]);
  assert.deepEqual(tidy, [
    { key: 'a', name: 'Row' },
    { key: 'b', name: 'Press' },
    { key: 'c', name: 'Curl' },
    { key: 'd', superset: 'y', name: 'Dip' },
    { key: 'e', superset: 'y', name: 'Fly' },
  ]);
});

test('supersets and drop sets: the words the client reads', () => {
  // A superset is not back to back: there is a rest after every set
  assert.equal(supersetSentence(['Pull-up']), 'Superset with Pull-up: one set of each in turn. Rest after every set, between the exercises too.');
  assert.equal(
    supersetSentence(['Pull-up', 'Dip', 'Fly'], namedRestText('primary')),
    'Superset with Pull-up, Dip and Fly: one set of each in turn. Rest 2 min 30 sec after every set, between the exercises too.'
  );
  // A superset with a name is called by it
  assert.equal(
    supersetSentence(['Chest Supported Row'], namedRestText('primary'), supersetLabel('primary')),
    'Primary superset with Chest Supported Row: one set of each in turn. Rest 2 min 30 sec after every set, between the exercises too.'
  );
  assert.equal(
    supersetSentence(['Curl', 'Raise'], namedRestText('tertiary'), supersetLabel('tertiary')),
    'Tertiary superset with Curl and Raise: one set of each in turn. Rest 1 min after every set, between the exercises too.'
  );
  assert.equal(supersetSentence(['Dip'], restText(45)), 'Superset with Dip: one set of each in turn. Rest 45 sec after every set, between the exercises too.');
  assert.equal(supersetSentence(['Dip'], null), 'Superset with Dip: one set of each in turn. Rest after every set, between the exercises too.');
  assert.ok(!supersetSentence(['Dip'], '1 min').includes('back to back'));
  assert.match(DROP_SET_HOW, /about half the weight/);
  assert.doesNotMatch(DROP_SET_HOW, /\u2014/);
  const block = { kind: 'weight_reps', tempo: null, sets: [{ reps_min: 8 }, { reps_min: 8 }, { reps_min: 8 }] };
  assert.equal(planLine({ ...block, drop_set: true }), '3 sets · 8 reps · drop set');
  assert.equal(planLine(block), '3 sets · 8 reps');
});

test('drop sets: on any set, and the older last-set mark still reads', () => {
  const sets = [{ reps_min: 8 }, { reps_min: 8 }, { reps_min: 8 }];
  const block = { kind: 'weight_reps', tempo: null, sets };
  assert.deepEqual(dropSetNumbers(block), []);
  // Saved before a set could be picked: the last set
  assert.deepEqual(dropSetNumbers({ ...block, drop_set: true }), [3]);
  // Picked sets win, in order, without repeats or sets that aren't there
  assert.deepEqual(dropSetNumbers({ ...block, drop_set: true, drop_sets: [2] }), [2]);
  assert.deepEqual(dropSetNumbers({ ...block, drop_sets: [3, 1, 3, 9, 0, 1.5] }), [1, 3]);
  assert.deepEqual(dropSetNumbers({ ...block, drop_sets: [] }), []);
  // Only weighted exercises have them
  assert.deepEqual(dropSetNumbers({ ...block, kind: 'reps', drop_sets: [1] }), []);
  assert.deepEqual(dropSetNumbers({ ...block, sets: [], drop_set: true }), []);

  assert.equal(dropSetWhere([3], 3), 'the last set');
  assert.equal(dropSetWhere([2], 3), 'set 2');
  assert.equal(dropSetWhere([1, 3], 3), 'sets 1 and 3');
  assert.equal(dropSetWhere([1, 2, 3], 4), 'sets 1, 2 and 3');
  assert.match(dropSetHow([2], 3), /^Drop set on set 2: when you hit failure/);
  assert.equal(dropSetHow([3], 3), DROP_SET_HOW);
  assert.doesNotMatch(dropSetHow([1, 2], 3), /\u2014/);

  assert.equal(planLine({ ...block, drop_sets: [2] }), '3 sets · 8 reps · drop set');
  assert.equal(planLine({ ...block, drop_sets: [1, 3] }), '3 sets · 8 reps · 2 drop sets');
});

test('rest: in the coach\'s words, and on the plan line', () => {
  assert.equal(restText(45), '45 sec');
  assert.equal(restText(60), '60 sec');
  assert.equal(restText(90), '90 sec');
  assert.equal(restText(120), '2 min');
  assert.equal(restText(150), '2 min 30 sec');
  assert.equal(restText(180), '3 min');
  const block = { kind: 'weight_reps', tempo: null, sets: [{ reps_min: 8, reps_max: 10 }, { reps_min: 8, reps_max: 10 }] };
  assert.equal(planLine({ ...block, rest_seconds: 120 }), '2 sets · 8–10 reps · rest 2 min');
  assert.equal(planLine({ ...block, rest_seconds: null }), '2 sets · 8–10 reps');
});

test('a workout line can have its own how to do it, part by part', () => {
  const usual = 'Technique: Knee and hand on the bench.\nTempo: Pull 1s · squeeze 1s · 2s down\nAttention: Trace your elbow.';

  // Nothing of its own: the client reads the exercise's usual text
  assert.deepEqual(howToForLine(usual, null), howToFields(usual));
  assert.deepEqual(howToForLine(usual, undefined), howToFields(usual));
  assert.deepEqual(howToForLine(usual, '  '), howToFields(usual));

  // Only the tempo is its own: technique and attention still follow the exercise
  assert.deepEqual(howToForLine(usual, 'Tempo: 4s down · hold 1s at the bottom · fast up'), {
    technique: 'Knee and hand on the bench.',
    tempo: '4s down · hold 1s at the bottom · fast up',
    attention: 'Trace your elbow.',
  });

  // The exercise has no text at all: the line's own parts still show
  assert.deepEqual(howToForLine(null, 'Technique: Go light here.'), { technique: 'Go light here.', tempo: '', attention: '' });
});

test('only the parts the coach changed are kept as the line\'s own', () => {
  const usual = { technique: 'Knee and hand on the bench.', tempo: 'Pull 1s · squeeze 1s · 2s down', attention: 'Trace your elbow.' };
  const untouched = { technique: null, tempo: null, attention: null };

  assert.equal(ownHowToText(untouched, usual), '');
  assert.equal(ownHowToText({ ...untouched, tempo: 'Pull 1s · squeeze 1s · 4s down' }, usual), 'Tempo: Pull 1s · squeeze 1s · 4s down');
  // A lone technique is still labelled, so it can't be mistaken for anything else
  assert.equal(ownHowToText({ ...untouched, technique: 'Reps are per side.\nKnee and hand on the bench.' }, usual), 'Technique: Reps are per side.\nKnee and hand on the bench.');
  // Typed back to the usual words (spaces aside), or emptied: it follows the exercise again
  assert.equal(ownHowToText({ technique: '  Knee and hand on the bench.  ', tempo: '', attention: '   ' }, usual), '');
  // All three changed
  const all = ownHowToText({ technique: 'A', tempo: 'B', attention: 'C' }, usual);
  assert.equal(all, 'Technique: A\nTempo: B\nAttention: C');
  // What is saved reads back as the same parts
  assert.deepEqual(howToFields(all), { technique: 'A', tempo: 'B', attention: 'C' });
  assert.deepEqual(howToForLine(howToText(usual), all), { technique: 'A', tempo: 'B', attention: 'C' });
});

test('a walk on the workout screen: its words, one tick, no numbers', () => {
  const walk = { key: 'w', exercise_id: 'ex-w', name: 'Walking', kind: 'time', sets: [{ seconds: null }], text: '20 min at 15 incline, 3 kmph' };
  const old = { key: 'o', exercise_id: 'ex-w', name: 'Walking', kind: 'time', sets: [{ seconds: 600 }] };
  const plank = { key: 'p', exercise_id: 'ex-p', name: 'Plank', kind: 'time', sets: [{ seconds: 45 }, { seconds: 45 }] };

  assert.equal(planLine(walk), '20 min at 15 incline, 3 kmph');
  assert.equal(planLine(old), '10 min');
  assert.equal(planLine({ ...walk, text: '' }), '');
  assert.equal(planLine(plank), '2 sets · 45s');

  // Folded: the words before it is ticked, Done after
  assert.equal(foldedLine(walk, []), '20 min at 15 incline, 3 kmph');
  const ticked = [{ ...set('w', 0, null, null, TEXT_ONLY_SECONDS) }];
  assert.equal(blockProgress(walk, ticked).finished, true);
  assert.equal(finishedLine(walk, ticked), 'Done');
  assert.equal(finishedLine(plank, [set('p', 0, null, null, 45), set('p', 1, null, null, 50)]), 'Top set 50s · 2 of 2 sets');
  assert.ok(TEXT_ONLY_SECONDS >= 1 && TEXT_ONLY_SECONDS <= 86400);

  // One tick finishes it, even if it was saved with three sets (a client's own add)
  const added = { ...walk, key: 'c', sets: [{}, {}, {}] };
  assert.equal(rowCount(added, []), 1);
  assert.equal(blockProgress(added, [set('c', 0, null, null, TEXT_ONLY_SECONDS)]).finished, true);
  assert.deepEqual(setProgress([added, plank], [set('c', 0, null, null, TEXT_ONLY_SECONDS)]), { done: 1, total: 3 });

  // utils/training.ts repeats these two helpers: both files must agree
  const names = ['Walking', ' walk ', 'Incline walk', 'Treadmill walking', 'Brisk outdoor walk', "Farmer's walk", 'Bear walk', 'Walking lunge', 'Walking high knees', 'Running', 'Cycling', 'Plank', 'Wall sit', "Farmer's carry", 'Sidewalk stretch', ''];
  for (const name of names) {
    for (const kind of ['time', 'reps', 'weight_reps']) {
      assert.equal(isTextOnly({ kind, name }), isTextOnlyShared({ kind, name }), `${kind} ${name}`);
    }
  }
  for (const b of [walk, old, plank, { sets: [{}] }, { sets: [{ seconds: 90 }], text: null }, { sets: [{ seconds: 600 }], text: '' }]) {
    assert.equal(lineText(b), lineTextShared(b));
  }
});

// ============================================
// THE SUPERSETS' NAMES: PRIMARY, SECONDARY, TERTIARY
// ============================================

/** A line as the helpers read it */
const ln = (key, superset = undefined) => ({ key, ...(superset !== undefined ? { superset } : {}) });
const nameList = (blocks) => blocks.map((b) => supersetNames(blocks).get(b.key) ?? '-').join(' ');

test('the names and their rests: 2 min 30 sec, 1 min 30 sec, 1 min', () => {
  assert.deepEqual([...SUPERSET_NAMES], ['primary', 'secondary', 'tertiary']);
  assert.deepEqual(NAMED_REST, { primary: 150, secondary: 90, tertiary: 60 });
  assert.equal(namedRestText('primary'), '2 min 30 sec');
  assert.equal(namedRestText('secondary'), '1 min 30 sec');
  assert.equal(namedRestText('tertiary'), '1 min');
  assert.equal(supersetLabel('primary'), 'Primary');
  assert.equal(supersetLabel('secondary'), 'Secondary');
  assert.equal(supersetLabel('tertiary'), 'Tertiary');
  // A superset with no name is still called a superset
  assert.equal(supersetLabel(null), 'Superset');
  assert.equal(supersetLabel(undefined), 'Superset');
});

test('a workout\'s first three supersets are Primary, Secondary, Tertiary, by their order', () => {
  // The coach's own shape: a walk, three supersets (2, 2, 3), a walk
  const usual = [ln('w1'), ln('a', 'A'), ln('b', 'A'), ln('c', 'B'), ln('d', 'B'), ln('e', 'C'), ln('f', 'C'), ln('g', 'C'), ln('w2')];
  assert.equal(nameList(usual), '- primary primary secondary secondary tertiary tertiary tertiary -');
  assert.deepEqual(workoutRuns(usual), [
    { name: null, keys: ['w1'] },
    { name: 'primary', keys: ['a', 'b'] },
    { name: 'secondary', keys: ['c', 'd'] },
    { name: 'tertiary', keys: ['e', 'f', 'g'] },
    { name: null, keys: ['w2'] },
  ]);
  // No supersets, no names: the workout is one plain list, as before
  const singles = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => ln(k));
  assert.equal(nameList(singles), '- - - - - -');
  assert.deepEqual(workoutRuns(singles), [{ name: null, keys: ['a', 'b', 'c', 'd', 'e', 'f'] }]);
  // Single exercises between them don't count; a fourth superset has no name
  const four = [ln('a', 'A'), ln('b', 'A'), ln('x'), ln('c', 'B'), ln('d', 'B'), ln('e', 'C'), ln('f', 'C'), ln('g', 'D'), ln('h', 'D')];
  assert.equal(nameList(four), 'primary primary - secondary secondary tertiary tertiary - -');
  assert.deepEqual(workoutRuns(four).map((r) => `${r.name ?? '-'}:${r.keys.join('')}`), ['primary:ab', '-:x', 'secondary:cd', 'tertiary:ef', '-:gh']);
  // One or two supersets: Primary alone, or Primary and Secondary
  assert.equal(nameList([ln('w'), ln('a', 'A'), ln('b', 'A'), ln('x')]), '- primary primary -');
  assert.equal(nameList([ln('a', 'A'), ln('b', 'A'), ln('c', 'B'), ln('d', 'B')]), 'primary primary secondary secondary');
  // A superset id left on one exercise alone is not a superset
  assert.equal(nameList([ln('a', 'A'), ln('b'), ln('c', 'B'), ln('d', 'B')]), '- - primary primary');
  assert.equal(nameList([]), '');
});

test('the names follow the order: moving or ungrouping a superset renames the rest', () => {
  const three = [ln('a', 'A'), ln('b', 'A'), ln('c', 'B'), ln('d', 'B'), ln('e', 'C'), ln('f', 'C')];
  assert.equal(nameList(three), 'primary primary secondary secondary tertiary tertiary');
  // The third moved to the top is now the first
  const moved = [three[4], three[5], three[0], three[1], three[2], three[3]];
  assert.equal(moved.map((b) => `${b.key}:${supersetNames(moved).get(b.key)}`).join(' '), 'e:primary f:primary a:secondary b:secondary c:tertiary d:tertiary');
  // The first one ungrouped: the next two move up a name
  const ungrouped = [ln('a'), ln('b'), ln('c', 'B'), ln('d', 'B'), ln('e', 'C'), ln('f', 'C')];
  assert.equal(nameList(ungrouped), '- - primary primary secondary secondary');
  // Anything else saved on a line changes nothing: only the supersets count
  assert.equal(nameList([{ key: 'a', superset: 'A', section: 'tertiary' }, { key: 'b', superset: 'A', section: 'none' }]), 'primary primary');
});

test('rest after a set: the superset\'s name decides, any other line keeps its own', () => {
  assert.equal(restSecondsFor({ rest_seconds: 60 }, 'primary'), 150);
  assert.equal(restSecondsFor({ rest_seconds: 120 }, 'secondary'), 90);
  assert.equal(restSecondsFor({}, 'tertiary'), 60);
  assert.equal(restSecondsFor({ rest_seconds: 45 }, null), 45);
  assert.equal(restSecondsFor({ rest_seconds: null }, null), null);
  assert.equal(restSecondsFor({}, undefined), null);
  assert.equal(restSecondsFor({ rest_seconds: 0 }, null), null);
});

test('a timer reads minutes and seconds, with hours when it gets there', () => {
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(45), '0:45');
  assert.equal(clockText(150), '2:30');
  assert.equal(clockText(59.9), '0:59');
  assert.equal(clockText(3600 + 2 * 60 + 10), '1:02:10');
  assert.equal(clockText(-5), '0:00');
});

// ---------- the target line (an exercise with the target switched on)

const targeted = (n, lo, hi, kg = null) => ({
  kind: 'weight_reps',
  auto_target: true,
  sets: Array.from({ length: n }, () => ({ reps_min: lo, reps_max: hi, weight_kg: kg })),
});
const did = (kg, reps) => ({ sets: reps.map((r, i) => ({ set_index: i, reps: r, weight_kg: kg, seconds: null })) });
const didEach = (sets) => ({ sets: sets.map(([kg, r], i) => ({ set_index: i, reps: r, weight_kg: kg, seconds: null })) });

const FAIL = 'Go to failure on every set.';
const STAY = `Stay at 22.5 kg until you breach 10 reps. ${FAIL}`;
const GO = `Go up to 25 kg. If a set drops under 8 reps, do the rest at 22.5 kg. ${FAIL}`;
const START = GO;
const up = (to, held) => `Go up to ${to}. If a set drops under 8 reps, do the rest at ${held}. ${FAIL}`;

test('no target line when it is off, for a hold or bodyweight line, or the first time', () => {
  const past = [did(22.5, [10, 9, 8])];
  assert.equal(targetNote({ ...targeted(3, 8, 10), auto_target: false }, past), null);
  assert.equal(targetNote({ kind: 'weight_reps', sets: targeted(3, 8, 10).sets }, past), null);
  assert.equal(targetNote({ ...targeted(3, 8, 10), kind: 'reps' }, past), null);
  assert.equal(targetNote({ ...targeted(3, 8, 10), kind: 'time' }, past), null);
  assert.equal(targetNote(targeted(3, 8, 10), null), null);
  assert.equal(targetNote(targeted(3, 8, 10), []), null);
  assert.equal(targetNote(targeted(3, 8, 10), [{ sets: [] }]), null);
  assert.equal(targetNote({ ...targeted(3, 8, 10), sets: [] }, past), null);
  // Nothing to stay at: no weight was logged
  assert.equal(targetNote(targeted(3, 8, 10), [did(null, [10, 9, 8])]), null);
  // Nothing to breach: the plan has no reps
  assert.equal(targetNote(targeted(3, null, null), past), null);
});

test('not every set at the top yet: stay at the weight', () => {
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 9, 8])]), STAY);
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [9, 8, 8]), did(22.5, [10, 10, 9])]), STAY);
  // Under the range changes nothing either
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [8, 7, 6])]), STAY);
  // One set past the top, but another under the range: not yet
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [11, 9, 7])]), STAY);
  // In pounds
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 9, 8])], 'lbs'), `Stay at 49.6 lbs until you breach 10 reps. ${FAIL}`);
  // One number for the reps is its own top and bottom
  assert.equal(targetNote(targeted(3, 12, null), [did(22.5, [12, 11, 10])]), `Stay at 22.5 kg until you breach 12 reps. ${FAIL}`);
});

test('every set at the top, or one past it with the rest in range: go heavier', () => {
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 10, 10])]), GO);
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [11, 9, 8])]), GO);
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [12, 11, 10])]), GO);
  // A set of the plan not done is not "every set"
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 10])]), STAY);
  // A set the client added on top of the plan does not count either way
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 10, 10, 6])]), GO);
});

test('the next weight is one step up: small under 30 kg or in one hand, big from 30 kg', () => {
  const note = (kg, reps = [10, 10, 10], equipment = 'Barbell', name = 'Back squat', unit = 'kg') =>
    targetNote({ ...targeted(3, 8, 10), name }, [did(kg, reps)], unit, equipment);
  assert.equal(note(20), up('22.5 kg', '20 kg'));
  assert.equal(note(27.5), up('30 kg', '27.5 kg'));
  assert.equal(note(30), up('35 kg', '30 kg'));
  assert.equal(note(60), up('65 kg', '60 kg'));
  // Held in one hand, by the library or by the name, however heavy
  assert.equal(note(32.5, [10, 10, 10], 'Dumbbell', 'Arnold press'), up('35 kg', '32.5 kg'));
  assert.equal(note(32, [10, 10, 10], 'Kettlebell', 'Swing'), up('34.5 kg', '32 kg'));
  assert.equal(note(40, [10, 10, 10], 'Machine', 'Machine seated single arm neutral grip row'), up('42.5 kg', '40 kg'));
  assert.equal(note(35, [10, 10, 10], null, 'One-arm dumbbell row'), up('37.5 kg', '35 kg'));
  // One leg is not one hand
  assert.equal(note(60, [10, 10, 10], 'Machine', 'Single leg press'), up('65 kg', '60 kg'));
});

test('every set two or more past the top is two steps', () => {
  const note = (kg, reps, equipment = 'Barbell') => targetNote(targeted(3, 8, 10), [did(kg, reps)], 'kg', equipment);
  assert.equal(note(20, [12, 12, 12]), up('25 kg', '20 kg'));
  assert.equal(note(60, [13, 12, 12]), up('70 kg', '60 kg'));
  assert.equal(note(32.5, [13, 12, 12], 'Dumbbell'), up('37.5 kg', '32.5 kg'));
  // One set short of that: one step
  assert.equal(note(60, [13, 12, 11]), up('65 kg', '60 kg'));
  // It goes by last time: a smash before an ordinary day is one step
  assert.equal(targetNote(targeted(3, 8, 10), [did(60, [12, 12, 12]), did(60, [10, 9, 9])]), up('65 kg', '60 kg'));
});

test('in pounds the steps are 5 and 10, from 65', () => {
  const kg = (lbs) => Math.round((lbs / 2.2046226218) * 100) / 100;
  const note = (lbs, reps = [10, 10, 10]) => targetNote(targeted(3, 8, 10), [did(kg(lbs), reps)], 'lbs', 'Barbell');
  assert.equal(note(45), up('50 lbs', '45 lbs'));
  assert.equal(note(65), up('75 lbs', '65 lbs'));
  assert.equal(note(135, [12, 12, 12]), up('155 lbs', '135 lbs'));
});

test('once earned, going heavier stays earned on a worse day', () => {
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 10, 10]), did(22.5, [10, 9, 9])]), GO);
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 10, 10]), did(22.5, [7, 6, 6])]), GO);
});

test('a heavier weight tried is named, with the weight to drop back to', () => {
  const earned = did(22.5, [10, 10, 10]);
  // Started heavier and dropped back, as the line said
  assert.equal(targetNote(targeted(3, 8, 10), [earned, didEach([[25, 8], [25, 7], [22.5, 10]])]), START);
  // The same again until every set is at the new weight
  assert.equal(targetNote(targeted(3, 8, 10), [earned, didEach([[25, 8], [25, 7], [22.5, 10]]), didEach([[25, 9], [25, 8], [22.5, 10]])]), START);
  // A day back at the old weight keeps the weight tried
  assert.equal(targetNote(targeted(3, 8, 10), [earned, didEach([[25, 8], [25, 7], [22.5, 10]]), did(22.5, [10, 9, 9])]), START);
  // Tried heavier without earning it first: the same line
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 9, 8]), didEach([[25, 8], [22.5, 9], [22.5, 8]])]), START);
});

test('every set at the new weight: that is now the weight to stay at', () => {
  const past = [did(22.5, [10, 10, 10]), didEach([[25, 8], [25, 7], [22.5, 10]]), did(25, [9, 8, 8])];
  assert.equal(targetNote(targeted(3, 8, 10), past), `Stay at 25 kg until you breach 10 reps. ${FAIL}`);
  // And earned again there
  assert.equal(
    targetNote(targeted(3, 8, 10), [...past, did(25, [10, 10, 10])]),
    up('27.5 kg', '25 kg')
  );
});

test('a lighter day does not pull the weight down', () => {
  assert.equal(targetNote(targeted(3, 8, 10), [did(25, [9, 8, 8]), did(20, [10, 9, 8])]), `Stay at 25 kg until you breach 10 reps. ${FAIL}`);
  // Every set at the top on the lighter day earns nothing at the weight held
  assert.equal(targetNote(targeted(3, 8, 10), [did(25, [9, 8, 8]), did(20, [10, 10, 10])]), `Stay at 25 kg until you breach 10 reps. ${FAIL}`);
  // What was earned at the old weight does not carry to the new one
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 10, 10]), did(25, [9, 8, 8])]), `Stay at 25 kg until you breach 10 reps. ${FAIL}`);
});

test('a heavier weight in the plan is where to start; a lighter one changes nothing', () => {
  assert.equal(targetNote(targeted(3, 8, 10, 25), [did(22.5, [10, 9, 8])]), START);
  assert.equal(targetNote(targeted(3, 8, 10, 20), [did(22.5, [10, 9, 8])]), STAY);
  assert.equal(targetNote(targeted(3, 8, 10, 22.5), [did(22.5, [10, 9, 8])]), STAY);
  // The heavier of the plan and what was tried
  assert.equal(
    targetNote(targeted(3, 8, 10, 25), [did(22.5, [10, 9, 8]), didEach([[27.5, 8], [22.5, 9], [22.5, 8]])]),
    up('27.5 kg', '22.5 kg')
  );
});

test('a workout with no whole set of sets yet goes by the lightest of last time', () => {
  assert.equal(targetNote(targeted(3, 8, 10), [did(22.5, [10, 9])]), STAY);
  assert.equal(targetNote(targeted(3, 8, 10), [didEach([[25, 8], [22.5, 9]])]), START);
});

test('sets with their own rep ranges are judged each by its own, in plain words', () => {
  const block = {
    kind: 'weight_reps',
    auto_target: true,
    sets: [
      { reps_min: 6, reps_max: 8, weight_kg: null },
      { reps_min: 8, reps_max: 10, weight_kg: null },
    ],
  };
  assert.equal(targetNote(block, [did(40, [8, 9])]), `Stay at 40 kg until you breach the top of the rep range. ${FAIL}`);
  assert.equal(targetNote(block, [did(40, [8, 10])]), `Go up to 45 kg. If a set drops under its rep range, do the rest at 40 kg. ${FAIL}`);
  // A different weight planned for each set has no one weight to stay at
  const pyramid = { ...block, sets: [{ reps_min: 6, reps_max: 8, weight_kg: 40 }, { reps_min: 8, reps_max: 10, weight_kg: 35 }] };
  assert.equal(targetNote(pyramid, [didEach([[40, 8], [35, 10]])]), null);
});

// ---------- the coach's target switches (a client's Progress)

const line = (key, exercise_id, name, extra = {}) => ({
  key,
  exercise_id,
  name,
  kind: 'weight_reps',
  notes: null,
  tempo: null,
  sets: [{ reps_min: 8, reps_max: 10, weight_kg: null }],
  ...extra,
});
const programWorkouts = () => [
  {
    id: 'upper-a',
    blocks: [
      { ...line('w', 'walk', 'Walking'), kind: 'time', text: '10 min at 15 incline, 3 kmph' },
      line('a', 'press', 'Incline Dumbbell Press', { auto_target: true }),
      line('b', 'row', 'Chest Supported Row'),
      { ...line('c', 'plank', 'Plank'), kind: 'time' },
    ],
  },
  {
    id: 'upper-b',
    blocks: [line('a', 'press', 'Incline Dumbbell Press'), line('b', 'curl', 'Incline Dumbbell Curl', { auto_target: true })],
  },
  { id: 'lower', blocks: [line('a', 'squat', 'Back Squat')] },
];

test('the program\'s weighted exercises, each once, with where the target stands', () => {
  assert.deepEqual(programTargets(programWorkouts()), [
    { exercise_id: 'press', name: 'Incline Dumbbell Press', state: 'mixed' },
    { exercise_id: 'row', name: 'Chest Supported Row', state: 'off' },
    { exercise_id: 'curl', name: 'Incline Dumbbell Curl', state: 'on' },
    { exercise_id: 'squat', name: 'Back Squat', state: 'off' },
  ]);
  assert.deepEqual(programTargets([]), []);
});

test('switching a target changes every weighted line of that exercise and nothing else', () => {
  const before = programWorkouts();
  const after = withTargets(before, new Map([['press', true], ['curl', false], ['plank', true], ['walk', true]]));
  assert.deepEqual(programTargets(after), [
    { exercise_id: 'press', name: 'Incline Dumbbell Press', state: 'on' },
    { exercise_id: 'row', name: 'Chest Supported Row', state: 'off' },
    { exercise_id: 'curl', name: 'Incline Dumbbell Curl', state: 'off' },
    { exercise_id: 'squat', name: 'Back Squat', state: 'off' },
  ]);
  // Off is no key at all, as the builder saves it
  assert.equal('auto_target' in after[1].blocks[1], false);
  // A hold and a walk never get one
  assert.equal('auto_target' in after[0].blocks[0], false);
  assert.equal('auto_target' in after[0].blocks[3], false);
  // What was not touched is the very same object, and the input is left alone
  assert.equal(after[2], before[2]);
  assert.equal(after[0].blocks[2], before[0].blocks[2]);
  assert.equal(before[1].blocks[0].auto_target, undefined);
  assert.equal(before[1].blocks[1].auto_target, true);
  // Nothing to change: the same workouts back
  const same = withTargets(before, new Map([['press', true]]));
  assert.equal(same[0], before[0]);
  assert.notEqual(same[1], before[1]);
  assert.deepEqual(withTargets(before, new Map()), before);
});

test('a superset says to alternate, with its rest', () => {
  assert.equal(supersetHow(namedRestText('primary')), 'Alternate the exercises, one set of each in turn. Rest 2 min 30 sec after every set.');
  assert.equal(supersetHow(null), 'Alternate the exercises, one set of each in turn. Rest after every set.');
});

// ============================================
// A TARGET IN THE COACH'S WORDS
// ============================================

const note = (extra = {}) => ({ text: 'Own it at 60 kg.', on: '2026-12-10', after: '2026-12-07', for: 'me', ...extra });

test('a written target stands until the exercise has been done again', () => {
  assert.equal(liveTargetNote(note(), 'me', '2026-12-07').text, 'Own it at 60 kg.');
  assert.equal(liveTargetNote(note(), 'me', '2026-12-09'), null);
  // Never done when written: the first workout with it is the note's turn
  assert.equal(liveTargetNote(note({ after: null }), 'me', null).on, '2026-12-10');
  assert.equal(liveTargetNote(note({ after: null }), 'me', '2026-12-11'), null);
});

test('a written target copied to another client never shows', () => {
  assert.equal(liveTargetNote(note(), 'someone else', '2026-12-07'), null);
  assert.equal(liveTargetNote(null, 'me', null), null);
});

test('saving a written target turns the target on for that exercise everywhere', () => {
  const before = programWorkouts();
  const after = withTargetNotes(before, new Map([['press', note()], ['plank', note()]]));
  const presses = after.flatMap((w) => w.blocks).filter((b) => b.exercise_id === 'press');
  assert.ok(presses.length > 0);
  assert.ok(presses.every((b) => b.auto_target === true && b.target_note.text === 'Own it at 60 kg.'));
  // A hold never gets one
  assert.ok(after.flatMap((w) => w.blocks).every((b) => b.exercise_id !== 'plank' || !b.target_note));
  assert.equal(programNotes(after, 'me').get('press').on, '2026-12-10');
  // Another client's words never come back, not even to the AI
  assert.equal(programNotes(after, 'someone else').size, 0);
  // Clearing takes the words and leaves the switch
  const cleared = withTargetNotes(after, new Map([['press', null]]));
  assert.ok(cleared.flatMap((w) => w.blocks).filter((b) => b.exercise_id === 'press').every((b) => b.auto_target === true && !('target_note' in b)));
  assert.equal(programNotes(cleared, 'me').size, 0);
  // Switching off takes the words too
  const off = withTargets(after, new Map([['press', false]]));
  assert.ok(off.flatMap((w) => w.blocks).filter((b) => b.exercise_id === 'press').every((b) => !('target_note' in b) && !('auto_target' in b)));
});

const day = (date, workout, kg, reps) => ({ session_id: date + workout, date, workout, sets: reps.map((r, i) => ({ set_index: i, reps: r, weight_kg: kg, seconds: null })) });
const twice = [
  { name: 'Upper A', blocks: [line('a', 'press', 'Press', { sets: [{ reps_min: 8, reps_max: 10 }, { reps_min: 8, reps_max: 10 }, { reps_min: 8, reps_max: 10 }] })] },
  { name: 'Upper B', blocks: [line('b', 'press', 'Press', { sets: [{ reps_min: 12, reps_max: 15 }, { reps_min: 12, reps_max: 15 }] })] },
];

test('the coach reads the line of the workout due next', () => {
  const sessions = [day('2026-12-01', 'Upper B', 40, [12, 12]), day('2026-12-04', 'Upper A', 60, [10, 9, 8])];
  const context = targetContext('press', twice, sessions, '2026-12-01');
  assert.equal(context.block.key, 'b');
  assert.equal(context.lastDone, '2026-12-04');
  assert.deepEqual(context.past.map((s) => s.date), ['2026-12-01']);
  // A workout not done since the program began goes by last time
  assert.deepEqual(targetContext('press', twice, sessions, '2026-12-03').past.map((s) => s.date), ['2026-12-04']);
  assert.equal(targetContext('squat', twice, [], '2026-12-01'), null);
});

test('the AI is sent the plan, the app line and the last six workouts, and nothing about who', () => {
  const sessions = Array.from({ length: 8 }, (_, i) => day(`2026-12-0${i + 1}`, 'Upper A', 60, [10, 9, 8]));
  const context = targetContext('press', twice.slice(0, 1), sessions, '2026-12-01');
  const ask = targetAsk('press', 'Press', context, sessions, note(), 'kg');
  assert.equal(ask.usual_line, `Stay at 60 kg until you breach 10 reps. ${FAIL}`);
  assert.equal(ask.workouts.length, 6);
  assert.equal(ask.workouts[0].date, '2026-12-03');
  assert.deepEqual(ask.workouts[0].sets, ['60 kg × 10', '60 kg × 9', '60 kg × 8']);
  assert.deepEqual(ask.last_written_target, { text: 'Own it at 60 kg.', on: '2026-12-10' });
  assert.equal(JSON.stringify(ask).includes('"for"'), false);
});

// ============================================
// WARM-UPS AND CHANGING THE SETS
// ============================================

test('warm-ups: one at 60%, or two at 30% and then 60%, weighted exercises only', () => {
  assert.equal(warmUpCount(block('a')), 0);
  assert.equal(warmUpCount(block('a', 3, { warm_ups: 1 })), 1);
  assert.equal(warmUpCount(block('a', 3, { warm_ups: 7 })), WARM_UP_MAX);
  for (const odd of [0, -1, 1.5, 'x', null]) assert.equal(warmUpCount(block('a', 3, { warm_ups: odd })), 0);
  assert.equal(warmUpCount(block('a', 3, { kind: 'reps', warm_ups: 2 })), 0);
  assert.deepEqual(warmUpPercents(0), []);
  assert.deepEqual(warmUpPercents(1), [60]);
  assert.deepEqual(warmUpPercents(2), [30, 60]);
  assert.equal(planLine({ ...block('a'), tempo: null, warm_ups: 2, drop_sets: [3] }), '3 sets · 8–10 reps · 2 warm-ups · drop set');
  assert.match(warmUpHow(1), /^Warm-up: before your first set, do 1 set with 60% of its weight\. 6 to 8 reps/);
  assert.match(warmUpHow(2), /do 2 sets, the first with 30% of its weight and the second with 60%\./);
});

test('warm-up weights are ones you can load, in the client\'s unit', () => {
  assert.equal(warmUpWeight(100, 60), '60');
  assert.equal(warmUpWeight(100, 30), '30');
  assert.equal(warmUpWeight(62.5, 60), '37.5');
  assert.equal(warmUpWeight(62.5, 30), '20'); // 18.75, halfway between 17.5 and 20
  assert.equal(warmUpWeight(61.23, 60, 'lbs'), '80'); // 135 lbs: 81
  assert.equal(warmUpWeight(61.23, 30, 'lbs'), '40');
  // Light weights: to the half, and never nothing or as heavy as the set
  assert.equal(warmUpWeight(4, 30), '1');
  assert.equal(warmUpWeight(4, 60), '2.5');
  assert.equal(warmUpWeight(2.5, 60), '1.5');
  assert.equal(warmUpWeight(2.5, 30), '1');
  assert.equal(warmUpWeight(0.5, 30), '0.5');
  for (const none of [null, undefined, 0]) assert.equal(warmUpWeight(none, 60), null);
});

const dayWith = (blocks, sets = [], more = {}) => ({ id: 's', status: 'planned', started_at: sets.length ? '2026-12-28T08:00:00Z' : null, blocks, sets, ...more });
const target8 = { reps_min: 8, reps_max: 10 };

test('changeSets: add a set at the end, planned like the last one', () => {
  const before = dayWith([block('a', 2), block('b', 1)]);
  const after = changeSets(before, 'a', 'add');
  assert.deepEqual(after.blocks[0].sets, [target8, target8, { ...target8, added: true }]);
  assert.equal(after.blocks[1], before.blocks[1]);
  assert.equal(before.blocks[0].sets.length, 2, 'what was there is not touched');
  // An older workout marks "the last set" as the drop set: that stays the set it was
  assert.deepEqual(changeSets(dayWith([block('a', 3, { drop_set: true })]), 'a', 'add').blocks[0].drop_sets, [3]);
  assert.equal('drop_set' in changeSets(dayWith([block('a', 3, { drop_set: true })]), 'a', 'add').blocks[0], false);
  // A set logged past the plan (added before this was saved) counts
  assert.equal(changeSets(dayWith([block('a', 2)], [set('a', 3)]), 'a', 'add').blocks[0].sets.length, 5);
  assert.equal(changeSets(before, 'gone', 'add'), before);
});

test('changeSets: deleting a set takes its numbers and moves the rest up', () => {
  const before = dayWith([block('a', 4, { drop_sets: [2, 4] })], [set('a', 0, 10, 60), set('a', 1, 9, 60), set('a', 2, 8, 60), set('b', 2, 5, 20)]);
  const after = changeSets(before, 'a', 'delete', 1);
  assert.equal(after.blocks[0].sets.length, 3);
  assert.deepEqual(after.blocks[0].drop_sets, [3]);
  assert.deepEqual(after.sets.map((s) => [s.block_key, s.set_index, s.reps]), [['a', 0, 10], ['a', 1, 8], ['b', 2, 5]]);
  assert.equal(after.started_at, before.started_at);
  // The last logged set gone: not started again, and no longer done
  const emptied = changeSets(dayWith([block('a', 2)], [set('a', 0)], { status: 'done' }), 'a', 'delete', 0);
  assert.deepEqual([emptied.sets.length, emptied.started_at, emptied.status], [0, null, 'planned']);
  // Deleting the only drop set leaves no mark behind
  assert.equal('drop_sets' in changeSets(dayWith([block('a', 3, { drop_sets: [3] })]), 'a', 'delete', 2).blocks[0], false);
});

test('changeSets: a set becomes a drop set and back, warm-ups go from 0 to 2', () => {
  let s = dayWith([block('a', 3)]);
  s = changeSets(s, 'a', 'drop_on', 2);
  s = changeSets(s, 'a', 'drop_on', 0);
  s = changeSets(s, 'a', 'drop_on', 0);
  assert.deepEqual(s.blocks[0].drop_sets, [1, 3]);
  s = changeSets(changeSets(s, 'a', 'drop_off', 0), 'a', 'drop_off', 2);
  assert.equal('drop_sets' in s.blocks[0], false);
  s = changeSets(s, 'a', 'warm_up_add');
  assert.equal(s.blocks[0].warm_ups, 1);
  s = changeSets(changeSets(s, 'a', 'warm_up_add'), 'a', 'warm_up_add');
  assert.equal(s.blocks[0].warm_ups, 2);
  assert.equal(s.blocks[0].sets.length, 3);
  s = changeSets(changeSets(s, 'a', 'warm_up_delete'), 'a', 'warm_up_delete');
  assert.equal('warm_ups' in s.blocks[0], false);
  assert.deepEqual(s.blocks[0], block('a', 3));
});

test('a set added for the day does not change the target line', () => {
  const plan = { ...block('a', 2), auto_target: true };
  const before = [{ sets: [set('a', 0, 10, 60), set('a', 1, 10, 60)] }];
  const line = targetNote(plan, before);
  assert.match(line, /^Go up to 65 kg/);
  assert.equal(targetNote(changeSets(dayWith([plan]), 'a', 'add').blocks[0], before), line);
});
