/**
 * Tests for a day's colour (calories and protein against the targets) and
 * the small heat maps on Progress: which days they cover, today left open,
 * and the days counted per colour.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDayStatus, getProteinStatus, heatMap, heatStart, totalsByDay } from '../utils/day-status.ts';

test('calories: gentle on the side the plan asks for, strict on the other', () => {
  // Cutting: target 2000 under maintenance 2500
  assert.equal(getDayStatus(0, 2000, 2500), 'empty');
  assert.equal(getDayStatus(1900, 2000, 2500), 'good'); // 5% under
  assert.equal(getDayStatus(1800, 2000, 2500), 'good'); // 10% under
  assert.equal(getDayStatus(1700, 2000, 2500), 'warn'); // 15% under
  assert.equal(getDayStatus(1500, 2000, 2500), 'alert'); // 25% under
  assert.equal(getDayStatus(1300, 2000, 2500), 'danger'); // 35% under
  assert.equal(getDayStatus(2100, 2000, 2500), 'good'); // 5% over
  assert.equal(getDayStatus(2120, 2000, 2500), 'danger'); // 6% over
  // Bulking: over is the gentle side
  assert.equal(getDayStatus(3300, 3000, 2500), 'good');
  assert.equal(getDayStatus(3500, 3000, 2500), 'warn');
  assert.equal(getDayStatus(2800, 3000, 2500), 'danger');
  // No target: nothing to judge against
  assert.equal(getDayStatus(1800, 0, 2500), 'empty');
});

test('protein: the Admin grid\'s steps, and more is never off', () => {
  assert.equal(getProteinStatus(0, 150), 'empty');
  assert.equal(getProteinStatus(120, 0), 'empty');
  assert.equal(getProteinStatus(200, 150), 'good');
  assert.equal(getProteinStatus(150, 150), 'good');
  assert.equal(getProteinStatus(135, 150), 'good'); // 10% under
  assert.equal(getProteinStatus(134, 150), 'warn');
  assert.equal(getProteinStatus(120, 150), 'warn'); // 20% under
  assert.equal(getProteinStatus(119, 150), 'alert');
  assert.equal(getProteinStatus(105, 150), 'alert'); // 30% under
  assert.equal(getProteinStatus(104, 150), 'danger');
});

test('a day\'s totals are its foods added up', () => {
  const totals = totalsByDay([
    { entry_date: '2026-12-14', calories: 400, protein: 30 },
    { entry_date: '2026-12-14', calories: 650, protein: 45 },
    { entry_date: '2026-12-15', calories: 300, protein: null },
    { entry_date: '2026-12-15', calories: null, protein: 20 },
  ]);
  assert.deepEqual(totals['2026-12-14'], { calories: 1050, protein: 75 });
  assert.deepEqual(totals['2026-12-15'], { calories: 300, protein: 20 });
  assert.equal(totals['2026-12-16'], undefined);
});

test('a heat map starts on a Monday and ends in the week that holds today', () => {
  // 16 Dec 2026 is a Wednesday
  assert.equal(heatStart('2026-12-16', 1), '2026-12-14');
  assert.equal(heatStart('2026-12-16', 5), '2026-11-16');
  // A Monday and a Sunday stay in their own week
  assert.equal(heatStart('2026-12-14', 1), '2026-12-14');
  assert.equal(heatStart('2026-12-20', 1), '2026-12-14');
  // Across a year end
  assert.equal(heatStart('2027-01-01', 2), '2026-12-21');
});

test('a heat map colours finished days, leaves today open and counts each colour', () => {
  const colours = { '2026-12-14': 'good', '2026-12-15': 'warn', '2026-12-08': 'danger', '2026-12-09': 'good', '2026-12-16': 'danger' };
  const map = heatMap('2026-12-16', 2, (date) => colours[date] ?? 'empty');
  assert.equal(map.from, '2026-12-07');
  assert.equal(map.to, '2026-12-16');
  assert.equal(map.weeks.length, 2);
  assert.ok(map.weeks.every((week) => week.length === 7));
  assert.deepEqual(map.weeks[0].map((d) => d.status), ['empty', 'danger', 'good', 'empty', 'empty', 'empty', 'empty']);
  // Today is still open (its half-eaten total would read as far off), the rest of the week is to come
  assert.deepEqual(map.weeks[1].map((d) => d.status), ['good', 'warn', 'today', 'future', 'future', 'future', 'future']);
  assert.deepEqual(map.weeks[1].map((d) => d.date)[2], '2026-12-16');
  // Nine finished days: today and the days to come are not counted
  assert.deepEqual(map.counts, { good: 2, warn: 1, alert: 0, danger: 1, empty: 5 });
});
