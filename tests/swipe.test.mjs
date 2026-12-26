/**
 * Tests for swiping between sections: telling a swipe from a scroll, when
 * letting go changes page, which page comes next, and when a sideways area
 * keeps the finger for itself.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  atEdge,
  axisOf,
  commits,
  fingerSpeed,
  lockDistance,
  pageAfter,
  pageName,
  rubberBand,
  scrollerKeeps,
  settleMs,
} from '../utils/swipe.ts';

const ADMIN = ['/', '/train', '/analytics'];

test('a swipe is told from a scroll once the finger has moved a little', () => {
  assert.equal(axisOf(5, 3), null);
  assert.equal(axisOf(-9, 2), 'x');
  assert.equal(axisOf(9, 9), 'y');
  assert.equal(axisOf(2, -20), 'y');
  assert.equal(axisOf(13, 10), 'x');
});

test('the edges of the screen belong to the phone', () => {
  assert.equal(atEdge(10, 390), true);
  assert.equal(atEdge(380, 390), true);
  assert.equal(atEdge(24, 390), false);
});

test('letting go changes page when dragged far enough', () => {
  const far = lockDistance(390);
  assert.equal(far, 117);
  assert.equal(lockDistance(1000), 140);
  assert.equal(commits({ dx: -far, speed: 0, width: 390 }), true);
  assert.equal(commits({ dx: -(far - 1), speed: 0, width: 390 }), false);
  assert.equal(commits({ dx: 0, speed: 2, width: 390 }), false);
});

test('a flick changes page from a short drag, a flick back calls it off', () => {
  assert.equal(commits({ dx: -40, speed: -0.9, width: 390 }), true);
  assert.equal(commits({ dx: -20, speed: -0.9, width: 390 }), false);
  assert.equal(commits({ dx: 40, speed: 0.9, width: 390 }), true);
  assert.equal(commits({ dx: -200, speed: 0.6, width: 390 }), false);
});

test('speed is what the finger was doing as it left', () => {
  const samples = [
    { x: 300, at: 0 },
    { x: 200, at: 500 },
    { x: 180, at: 540 },
    { x: 160, at: 580 },
  ];
  assert.equal(fingerSpeed(samples, 580), -0.5);
  // A finger that rested before lifting has no speed
  assert.equal(fingerSpeed(samples, 900), 0);
});

test('past the last page it pulls like elastic', () => {
  assert.ok(Math.abs(rubberBand(-100, 390)) < 60);
  assert.ok(rubberBand(200, 390) > rubberBand(100, 390));
  assert.ok(rubberBand(100000, 390) < 195);
  assert.equal(Math.sign(rubberBand(-100, 390)), -1);
});

test('the slide finishes quicker for a faster finger, within limits', () => {
  assert.equal(settleMs(390, 0), 300);
  assert.equal(settleMs(300, 1.5), 200);
  assert.equal(settleMs(100, 4), 170);
});

test('the whole app is one strip for the owner', () => {
  const walk = [];
  let page = { href: '/', view: '' };
  while (page) {
    walk.push(pageName(page));
    page = pageAfter(ADMIN, page.href, page.view, 1);
  }
  assert.deepEqual(walk, ['Track', 'Day', 'Calendar', 'Progress', 'Clients', 'Library', 'Manage']);
  assert.deepEqual(pageAfter(ADMIN, '/analytics', 'clients', -1), { href: '/train', view: 'progress' });
  assert.equal(pageAfter(ADMIN, '/', '', -1), null);
});

test('only the pages in the bar are in the strip', () => {
  assert.equal(pageAfter(['/', '/train'], '/train', 'progress', 1), null);
  assert.deepEqual(pageAfter(['/', '/analytics'], '/', '', 1), { href: '/analytics', view: 'clients' });
  // Track on its own has no bar, so there is nowhere to swipe to
  assert.equal(pageAfter([], '/', '', 1), null);
});

test('a sideways area keeps the swipe until it reaches its end', () => {
  const at = (scrollLeft) => ({ scrollLeft, scrollWidth: 800, clientWidth: 390 });
  assert.equal(scrollerKeeps(at(0), 1), true);
  assert.equal(scrollerKeeps(at(0), -1), false);
  assert.equal(scrollerKeeps(at(410), 1), false);
  assert.equal(scrollerKeeps(at(410), -1), true);
  assert.equal(scrollerKeeps({ scrollLeft: 0, scrollWidth: 390, clientWidth: 390 }, 1), false);
});
