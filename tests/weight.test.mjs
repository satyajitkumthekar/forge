/**
 * Tests for the weigh-in helpers: reading typed weights, the change over a
 * window and the words shown for it.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  changeInDays,
  changeOver,
  changeSentence,
  changeShort,
  chartPoints,
  formatKg,
  lastBefore,
  normalise,
  parseWeight,
  shiftDays,
  weighInOn,
  weightProblem,
  windowed,
} from '../utils/weight.ts';

test('typing: dots and commas, one decimal, nothing else', () => {
  assert.equal(parseWeight('72.4'), 72.4);
  assert.equal(parseWeight(' 72,4 '), 72.4);
  assert.equal(parseWeight('72'), 72);
  assert.equal(parseWeight('72.46'), 72.5);
  assert.equal(parseWeight('.5'), 0.5);
  assert.equal(parseWeight(''), null);
  assert.equal(parseWeight('72kg'), null);
  assert.equal(parseWeight('-72'), null);
  assert.equal(parseWeight('7 2'), null);
  assert.equal(parseWeight('1e2'), null);
});

test('typing: the message says what to fix', () => {
  assert.equal(weightProblem(''), 'Enter your weight');
  assert.equal(weightProblem('abc'), 'Enter a number, like 72.4');
  assert.equal(weightProblem('19.9'), 'Enter a weight between 20 and 300 kg');
  assert.equal(weightProblem('300.1'), 'Enter a weight between 20 and 300 kg');
  assert.equal(weightProblem('20'), null);
  assert.equal(weightProblem('300'), null);
  assert.equal(weightProblem('72,4'), null);
});

test('numbers always show one decimal', () => {
  assert.equal(formatKg(72), '72.0');
  assert.equal(formatKg(72.4), '72.4');
});

test('dates step across months and years without time zone drift', () => {
  assert.equal(shiftDays('2026-12-09', -30), '2026-11-09');
  assert.equal(shiftDays('2027-01-02', -3), '2026-12-30');
  assert.equal(shiftDays('2028-03-01', -1), '2028-02-29');
});

const series = normalise([
  { date: '2026-12-08', kg: '72.7' },
  { date: '2026-11-09', kg: 74.6 },
  { date: '2026-11-10', kg: 74.4 },
  { date: '2026-12-01', kg: 73.2 },
  { date: '2026-12-01', kg: 73.1 }, // a second save that day wins
]);

test('normalise: oldest first, one per day, numeric', () => {
  assert.deepEqual(series, [
    { date: '2026-11-09', kg: 74.6 },
    { date: '2026-11-10', kg: 74.4 },
    { date: '2026-12-01', kg: 73.1 },
    { date: '2026-12-08', kg: 72.7 },
  ]);
});

test('finding the day on screen and the weigh-in before it', () => {
  assert.deepEqual(weighInOn(series, '2026-12-01'), { date: '2026-12-01', kg: 73.1 });
  assert.equal(weighInOn(series, '2026-12-02'), null);
  assert.deepEqual(lastBefore(series, '2026-12-09'), { date: '2026-12-08', kg: 72.7 });
  assert.deepEqual(lastBefore(series, '2026-12-08'), { date: '2026-12-01', kg: 73.1 });
  assert.equal(lastBefore(series, '2026-11-09'), null);
});

test('windows include both ends', () => {
  assert.equal(windowed(series, '2026-12-09', 30).length, 4);
  assert.equal(windowed(series, '2026-12-09', 29).length, 3);
});

test('change: from the first weigh-in in the window to the latest', () => {
  const c = changeOver(series, 30); // window 8 Nov to 8 Dec
  assert.deepEqual(c.from, { date: '2026-11-09', kg: 74.6 });
  assert.deepEqual(c.to, { date: '2026-12-08', kg: 72.7 });
  assert.equal(c.diff, -1.9);
  assert.equal(changeSentence(c), 'Down 1.9 kg since 9 Nov');
  assert.equal(changeInDays(c, 30), 'down 1.9 kg in 30 days');
  assert.equal(changeShort(c.diff), '↓1.9');
});

test('the window counts back from the latest weigh-in, not from today', () => {
  const c = changeOver(series, 28); // window 10 Nov to 8 Dec
  assert.deepEqual(c.from, { date: '2026-11-10', kg: 74.4 });
  assert.equal(c.diff, -1.7);
});

test('change: up, no change, and not enough weigh-ins', () => {
  const up = changeOver(normalise([{ date: '2026-12-01', kg: 70 }, { date: '2026-12-05', kg: 70.4 }]), 30);
  assert.equal(changeSentence(up), 'Up 0.4 kg since 1 Dec');
  assert.equal(changeShort(up.diff), '↑0.4');
  const same = changeOver(normalise([{ date: '2026-12-01', kg: 70 }, { date: '2026-12-05', kg: 70 }]), 30);
  assert.equal(changeSentence(same), 'No change since 1 Dec');
  assert.equal(changeInDays(same, 30), 'no change in 30 days');
  assert.equal(changeShort(0), '±0');
  assert.equal(changeOver(normalise([{ date: '2026-12-01', kg: 70 }]), 30), null);
  // Two weigh-ins, but the older one is outside the window
  assert.equal(changeOver(normalise([{ date: '2026-10-01', kg: 75 }, { date: '2026-12-05', kg: 70 }]), 30), null);
});

test('chart points carry the label shown when a dot is tapped', () => {
  assert.deepEqual(chartPoints([{ date: '2026-12-08', kg: 72 }]), [
    { date: '2026-12-08', value: 72, label: '72.0 kg' },
  ]);
});
