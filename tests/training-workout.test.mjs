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
  canRemoveBlock,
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
  DROP_SET_HOW,
  dropSetHow,
  dropSetNumbers,
  dropSetWhere,
  restText,
  supersetPlaces,
  supersetSentence,
  tidySupersets,
  builderGroups,
  canMoveLine,
  clockText,
  moveLine,
  moveToSection,
  restSecondsFor,
  SECTION_NAME,
  SECTION_REST,
  SECTIONS,
  sectionInsertIndex,
  sectionRestText,
  sectionRuns,
  sectionsOf,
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

test('rowCount: the plan, extra rows, and never fewer than logged', () => {
  const b = block('a', 3);
  assert.equal(rowCount(b, []), 3);
  assert.equal(rowCount(b, [], 2), 5);
  assert.equal(rowCount(b, [set('a', 4)]), 5);
  assert.equal(rowCount(b, [set('b', 7)]), 3);
  assert.equal(rowCount(b, [], 500), MAX_SET_ROWS);
});

test('blockProgress: finished when every row is ticked', () => {
  const b = block('a', 3);
  assert.deepEqual(blockProgress(b, []), { logged: 0, rows: 3, finished: false });
  assert.deepEqual(blockProgress(b, [set('a', 0), set('a', 1)]), { logged: 2, rows: 3, finished: false });
  assert.deepEqual(blockProgress(b, [set('a', 0), set('a', 1), set('a', 2)]), { logged: 3, rows: 3, finished: true });
  // An added row opens it up again until that row is ticked
  assert.equal(blockProgress(b, [set('a', 0), set('a', 1), set('a', 2)], 1).finished, false);
  assert.equal(blockProgress(b, [set('a', 0), set('a', 1), set('a', 2), set('a', 3)], 1).finished, true);
  assert.equal(blockProgress({ key: 'z', sets: [] }, []).finished, false);
});

test('setProgress counts ticked rows out of rows shown', () => {
  const blocks = [block('a', 4), block('b', 3), block('c', 3)];
  assert.deepEqual(setProgress(blocks, []), { done: 0, total: 10 });
  assert.deepEqual(setProgress(blocks, [set('a', 0), set('a', 1), set('b', 0)]), { done: 3, total: 10 });
  assert.deepEqual(setProgress(blocks, [set('a', 0)], { b: 1 }), { done: 1, total: 11 });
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
  assert.equal(nextUnfinished(blocks, bDone, {}, 'b'), 'c');
  assert.equal(nextUnfinished(blocks, [set('c', 0), set('c', 1)], {}, 'c'), 'a');
  assert.equal(nextUnfinished(blocks, [...aDone, ...bDone, set('c', 0), set('c', 1)], {}, 'c'), null);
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

test('canRemoveBlock: nothing ticked, and theirs to remove', () => {
  const coach = { origin: 'schedule', status: 'planned', sets: [] };
  const mine = { origin: 'client', status: 'planned', sets: [] };
  assert.equal(canRemoveBlock(coach, { key: 'a' }), false);
  assert.equal(canRemoveBlock(coach, { key: 'a', added_by_client: true }), true);
  assert.equal(canRemoveBlock({ ...coach, origin: 'coach' }, { key: 'a', added_by_client: true }), true);
  assert.equal(canRemoveBlock(mine, { key: 'a' }), true);
  assert.equal(canRemoveBlock({ ...mine, sets: [set('a', 0)] }, { key: 'a' }), false);
  assert.equal(canRemoveBlock({ ...mine, sets: [set('b', 0)] }, { key: 'a' }), true);
  assert.equal(canRemoveBlock({ ...mine, status: 'removed' }, { key: 'a' }), false);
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
    supersetSentence(['Pull-up', 'Dip', 'Fly'], sectionRestText('primary')),
    'Superset with Pull-up, Dip and Fly: one set of each in turn. Rest 2 min 30 sec after every set, between the exercises too.'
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
// THE THREE PARTS: PRIMARY, SECONDARY, TERTIARY
// ============================================

/** A line as the helpers read it */
const ln = (key, section = undefined, superset = undefined) => ({
  key,
  ...(section !== undefined ? { section } : {}),
  ...(superset !== undefined ? { superset } : {}),
});
const sectionList = (blocks) => blocks.map((b) => sectionsOf(blocks).get(b.key) ?? '-').join(' ');
/** A builder line: its part is always said (null = outside the parts) */
const bl = (key, section = null, superset = null) => ({ key, section, superset });
const show = (lines) => lines.map((l) => `${l.key}:${l.section ? l.section[0] : '-'}`).join(' ');

test('the parts, their names and their rests: 2 min 30 sec, 1 min 30 sec, 1 min', () => {
  assert.deepEqual([...SECTIONS], ['primary', 'secondary', 'tertiary']);
  assert.deepEqual(SECTION_NAME, { primary: 'Primary', secondary: 'Secondary', tertiary: 'Tertiary' });
  assert.deepEqual(SECTION_REST, { primary: 150, secondary: 90, tertiary: 60 });
  assert.equal(sectionRestText('primary'), '2 min 30 sec');
  assert.equal(sectionRestText('secondary'), '1 min 30 sec');
  assert.equal(sectionRestText('tertiary'), '1 min');
});

test('a workout saved before there were parts: its first three supersets are Primary, Secondary, Tertiary', () => {
  // The coach's own shape: a walk, three supersets (2, 2, 3), a walk
  const usual = [ln('w1'), ln('a', undefined, 'A'), ln('b', undefined, 'A'), ln('c', undefined, 'B'), ln('d', undefined, 'B'), ln('e', undefined, 'C'), ln('f', undefined, 'C'), ln('g', undefined, 'C'), ln('w2')];
  assert.equal(sectionList(usual), '- primary primary secondary secondary tertiary tertiary tertiary -');
  assert.deepEqual(sectionRuns(usual), [
    { section: null, keys: ['w1'] },
    { section: 'primary', keys: ['a', 'b'] },
    { section: 'secondary', keys: ['c', 'd'] },
    { section: 'tertiary', keys: ['e', 'f', 'g'] },
    { section: null, keys: ['w2'] },
  ]);
  // Exercises on their own are in no part; neither is a fourth superset
  const singles = ['a', 'b', 'c', 'd', 'e', 'f'].map((k) => ln(k));
  assert.equal(sectionList(singles), '- - - - - -');
  assert.deepEqual(sectionRuns(singles), [{ section: null, keys: ['a', 'b', 'c', 'd', 'e', 'f'] }]);
  const four = [ln('a', undefined, 'A'), ln('b', undefined, 'A'), ln('x'), ln('c', undefined, 'B'), ln('d', undefined, 'B'), ln('e', undefined, 'C'), ln('f', undefined, 'C'), ln('g', undefined, 'D'), ln('h', undefined, 'D')];
  assert.equal(sectionList(four), 'primary primary - secondary secondary tertiary tertiary - -');
  // A superset id left on one exercise alone is not a superset
  assert.equal(sectionList([ln('a', undefined, 'A'), ln('b'), ln('c', undefined, 'B'), ln('d', undefined, 'B')]), '- - primary primary');
  assert.equal(sectionList([]), '');
});

test('a workout saved with parts is read as saved, supersets or not', () => {
  const saved = [ln('w', 'none'), ln('a', 'primary'), ln('b', 'primary'), ln('c', 'secondary'), ln('d', 'tertiary', 'S'), ln('e', 'tertiary', 'S'), ln('w2', 'none')];
  assert.equal(sectionList(saved), '- primary primary secondary tertiary tertiary -');
  // Every part taken away: three supersets stay outside the parts
  const none = [ln('a', 'none', 'A'), ln('b', 'none', 'A'), ln('c', 'none', 'B'), ln('d', 'none', 'B')];
  assert.equal(sectionList(none), '- - - -');
  // An exercise the client added to a saved workout carries no part: it is outside them
  assert.equal(sectionList([ln('a', 'primary'), ln('b', 'secondary'), ln('mine')]), 'primary secondary -');
  // Each part is one run: a line naming a part that already ended is outside the parts
  assert.equal(sectionList([ln('a', 'primary'), ln('x', 'none'), ln('b', 'primary'), ln('c', 'primary')]), 'primary - - -');
  // Anything that is not a part reads as none
  assert.equal(sectionList([ln('a', 'warmup'), ln('b', null), ln('c', 'primary')]), '- - primary');
});

test('rest after a set: the part decides, a line outside the parts keeps its own', () => {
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

test('a line joining a part goes to the end of it, or to where the part would be', () => {
  const lines = [bl('w'), bl('a', 'primary'), bl('b', 'primary'), bl('e', 'tertiary'), bl('w2')];
  assert.equal(sectionInsertIndex(lines, 'primary'), 3);
  // Secondary is empty: right after Primary
  assert.equal(sectionInsertIndex(lines, 'secondary'), 3);
  assert.equal(sectionInsertIndex(lines, 'tertiary'), 4);
  // Nothing before it: in front of the next part
  assert.equal(sectionInsertIndex([bl('w'), bl('e', 'tertiary')], 'primary'), 1);
  assert.equal(sectionInsertIndex([bl('w'), bl('c', 'secondary')], 'primary'), 1);
  // No part has a line yet
  assert.equal(sectionInsertIndex([bl('w'), bl('x')], 'secondary'), null);
  assert.equal(sectionInsertIndex([], 'primary'), null);
});

test('moving lines to a part keeps a superset together and in order', () => {
  const lines = [bl('w'), bl('a', 'primary', 'A'), bl('b', 'primary', 'A'), bl('c', 'secondary', 'B'), bl('d', 'secondary', 'B'), bl('e', 'tertiary'), bl('w2')];
  // One exercise to the end of another part
  assert.equal(show(moveToSection(lines, ['e'], 'primary')), 'w:- a:p b:p e:p c:s d:s w2:-');
  // A whole superset
  const moved = moveToSection(lines, ['a', 'b'], 'tertiary');
  assert.equal(show(moved), 'w:- c:s d:s e:t a:t b:t w2:-');
  assert.deepEqual(moved.filter((l) => l.superset === 'A').map((l) => l.key), ['a', 'b']);
  // Out of the parts: right after the part it was in
  assert.equal(show(moveToSection(lines, ['c'], null)), 'w:- a:p b:p d:s c:- e:t w2:-');
  assert.equal(show(moveToSection(lines, ['e'], null)), 'w:- a:p b:p c:s d:s e:- w2:-');
  // A walk into a part
  assert.equal(show(moveToSection(lines, ['w'], 'secondary')), 'a:p b:p c:s d:s w:s e:t w2:-');
  // Already there, or no such line: nothing changes
  assert.equal(moveToSection(lines, ['a', 'b'], 'primary'), lines);
  assert.equal(moveToSection(lines, ['zz'], 'primary'), lines);
  // No part has a line yet: it becomes the part where it stands
  const plain = [bl('w'), bl('x'), bl('y'), bl('z')];
  assert.equal(show(moveToSection(plain, ['x'], 'primary')), 'w:- x:p y:- z:-');
  assert.equal(show(moveToSection(moveToSection(plain, ['y'], 'tertiary'), ['z'], 'primary')), 'w:- x:- z:p y:t');
  // The lines given are not changed
  assert.equal(show(lines), 'w:- a:p b:p c:s d:s e:t w2:-');
});

test('one step up or down: inside its part, or past a whole part for a line outside them', () => {
  const lines = [bl('w'), bl('a', 'primary'), bl('b', 'primary'), bl('c', 'secondary'), bl('w2'), bl('x')];
  // In a part: among that part's lines only
  assert.equal(canMoveLine(lines, 'a', -1), false);
  assert.equal(canMoveLine(lines, 'a', 1), true);
  assert.equal(canMoveLine(lines, 'b', 1), false);
  assert.equal(canMoveLine(lines, 'c', -1), false);
  assert.equal(canMoveLine(lines, 'c', 1), false);
  assert.equal(show(moveLine(lines, 'a', 1)), 'w:- b:p a:p c:s w2:- x:-');
  assert.equal(moveLine(lines, 'b', 1), lines);
  // Outside the parts: past the whole part next to it
  assert.equal(canMoveLine(lines, 'w', -1), false);
  assert.equal(show(moveLine(lines, 'w', 1)), 'a:p b:p w:- c:s w2:- x:-');
  assert.equal(show(moveLine(lines, 'w2', -1)), 'w:- a:p b:p w2:- c:s x:-');
  // Or past its neighbour outside the parts
  assert.equal(show(moveLine(lines, 'w2', 1)), 'w:- a:p b:p c:s x:- w2:-');
  assert.equal(canMoveLine(lines, 'x', 1), false);
  assert.equal(canMoveLine(lines, 'nope', 1), false);
  // All the way down: every step lands outside a part
  let walk = lines;
  for (let i = 0; i < 6; i++) walk = moveLine(walk, 'w', 1);
  assert.equal(show(walk), 'a:p b:p c:s w2:- x:- w:-');
});

test("the builder's cards: the runs, and each open part with nothing in it where it would go", () => {
  // A new workout: all three parts, empty
  assert.deepEqual(builderGroups([], [...SECTIONS]), [
    { section: 'primary', keys: [] },
    { section: 'secondary', keys: [] },
    { section: 'tertiary', keys: [] },
  ]);
  assert.deepEqual(builderGroups([], []), []);
  // An empty part sits between its neighbours
  assert.deepEqual(
    builderGroups([bl('w'), bl('a', 'primary'), bl('e', 'tertiary'), bl('w2')], ['primary', 'secondary', 'tertiary']).map((g) => `${g.section ?? '-'}:${g.keys.join('')}`),
    ['-:w', 'primary:a', 'secondary:', 'tertiary:e', '-:w2']
  );
  // Only later parts have lines: in front of them. None has: at the end.
  assert.deepEqual(
    builderGroups([bl('w'), bl('c', 'secondary')], ['primary', 'secondary']).map((g) => `${g.section ?? '-'}:${g.keys.join('')}`),
    ['-:w', 'primary:', 'secondary:c']
  );
  assert.deepEqual(
    builderGroups([bl('w'), bl('x')], ['primary', 'tertiary']).map((g) => `${g.section ?? '-'}:${g.keys.join('')}`),
    ['-:wx', 'primary:', 'tertiary:']
  );
  // A part that is not open and has no line is not shown
  assert.deepEqual(builderGroups([bl('a', 'primary')], []).map((g) => g.section), ['primary']);
  // Where a new line would go matches where its empty card is
  const some = [bl('w'), bl('a', 'primary'), bl('e', 'tertiary'), bl('w2')];
  assert.equal(sectionInsertIndex(some, 'secondary'), 2);
});
