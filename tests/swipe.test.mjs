/**
 * Tests for swiping between sections: what counts as a swipe, which page
 * comes next, and when a sideways area keeps the swipe for itself.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageAfter, scrollerKeeps, swipeStep } from '../utils/swipe.ts';

const swipe = (over) => swipeStep({ dx: -120, dy: 10, ms: 200, startX: 200, width: 390, ...over });
const ADMIN = ['/', '/train', '/analytics'];

test('left goes on, right goes back', () => {
  assert.equal(swipe({}), 1);
  assert.equal(swipe({ dx: 120 }), -1);
});

test('short, slanted, slow and edge touches are not swipes', () => {
  assert.equal(swipe({ dx: -59 }), 0);
  assert.equal(swipe({ dx: -60 }), 1);
  assert.equal(swipe({ dx: -120, dy: 90 }), 0);
  assert.equal(swipe({ ms: 900 }), 0);
  assert.equal(swipe({ startX: 10 }), 0);
  assert.equal(swipe({ startX: 380 }), 0);
});

test('the whole app is one strip for the owner', () => {
  const walk = [];
  let page = { href: '/', view: '' };
  while (page) {
    walk.push(`${page.href} ${page.view}`.trim());
    page = pageAfter(ADMIN, page.href, page.view, 1);
  }
  assert.deepEqual(walk, [
    '/',
    '/train day',
    '/train week',
    '/train progress',
    '/analytics clients',
    '/analytics library',
    '/analytics manage',
  ]);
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
