/**
 * Tests for the food photo rules: which photo a food may show, for how
 * long, which photos may be kept, and when a deleted food's photo can go.
 * No network: nothing here talks to storage.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FOOD_PHOTO_KEEP_DAYS,
  FOOD_PHOTO_MAX_BYTES,
  canKeepPhoto,
  deletedInLine,
  photoDaysLeft,
  photoIsUnused,
  photoPathOf,
  photosOf,
} from '../utils/food-photos.ts';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-14T12:00:00Z');
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const daysAgo = (days) => new Date(NOW - days * DAY).toISOString();
const row = (over = {}) => ({ user_id: USER, created_at: daysAgo(1), photo_path: `${USER}/a.jpg`, ...over });

test('a food shows the photo it was logged from', () => {
  assert.equal(photoPathOf(row(), NOW), `${USER}/a.jpg`);
});

test('a food without a photo shows none', () => {
  assert.equal(photoPathOf(row({ photo_path: null }), NOW), null);
  assert.equal(photoPathOf(row({ photo_path: undefined }), NOW), null);
  assert.equal(photoPathOf(row({ photo_path: '' }), NOW), null);
});

test("a path in someone else's folder is never shown", () => {
  assert.equal(photoPathOf(row({ photo_path: `${OTHER}/a.jpg` }), NOW), null);
  // A folder that only starts the same way is still someone else's
  assert.equal(photoPathOf(row({ photo_path: `${USER}x/a.jpg` }), NOW), null);
  assert.equal(photoPathOf(row({ user_id: '', photo_path: '/a.jpg' }), NOW), null);
});

test('a photo is shown for 30 days and not a moment longer', () => {
  assert.equal(FOOD_PHOTO_KEEP_DAYS, 30);
  assert.equal(photoPathOf(row({ created_at: daysAgo(29.99) }), NOW), `${USER}/a.jpg`);
  assert.equal(photoPathOf(row({ created_at: daysAgo(30) }), NOW), null);
  assert.equal(photoPathOf(row({ created_at: daysAgo(45) }), NOW), null);
});

test('a log time that cannot be read shows no photo', () => {
  assert.equal(photoPathOf(row({ created_at: 'not a date' }), NOW), null);
});

test('foods from one plate share one photo; a meal lists each photo once, in order', () => {
  const entries = [
    row({ photo_path: `${USER}/a.jpg`, created_at: daysAgo(2) }),
    row({ photo_path: `${USER}/a.jpg`, created_at: daysAgo(2) }),
    row({ photo_path: null }),
    row({ photo_path: `${USER}/b.jpg`, created_at: daysAgo(1) }),
    row({ photo_path: `${OTHER}/c.jpg` }),
    row({ photo_path: `${USER}/old.jpg`, created_at: daysAgo(31) }),
  ];
  assert.deepEqual(photosOf(entries, NOW), [
    { path: `${USER}/a.jpg`, created_at: daysAgo(2) },
    { path: `${USER}/b.jpg`, created_at: daysAgo(1) },
  ]);
  assert.deepEqual(photosOf([], NOW), []);
});

test('days left counts down from 30 and never reads 0', () => {
  assert.equal(photoDaysLeft(daysAgo(0), NOW), 30);
  assert.equal(photoDaysLeft(daysAgo(0.5), NOW), 30);
  assert.equal(photoDaysLeft(daysAgo(7), NOW), 23);
  assert.equal(photoDaysLeft(daysAgo(29.5), NOW), 1);
  assert.equal(photoDaysLeft(daysAgo(40), NOW), 1);
  assert.equal(photoDaysLeft('not a date', NOW), 1);
  // A phone clock that runs ahead never promises more than 30
  assert.equal(photoDaysLeft(daysAgo(-2), NOW), 30);
});

test('the line under a photo says when it goes, in plain words', () => {
  assert.equal(deletedInLine(daysAgo(7), NOW), 'Deleted in 23 days');
  assert.equal(deletedInLine(daysAgo(29.5), NOW), 'Deleted in 1 day');
});

test('only the shrunk JPEG is kept', () => {
  assert.equal(canKeepPhoto({ type: 'image/jpeg', size: 310 * 1024 }), true);
  assert.equal(canKeepPhoto({ type: 'image/jpeg', size: FOOD_PHOTO_MAX_BYTES }), true);
  assert.equal(canKeepPhoto({ type: 'image/jpeg', size: FOOD_PHOTO_MAX_BYTES + 1 }), false);
  assert.equal(canKeepPhoto({ type: 'image/png', size: 1000 }), false);
  assert.equal(canKeepPhoto({ type: 'image/heic', size: 1000 }), false);
  assert.equal(canKeepPhoto({ type: 'image/jpeg', size: 0 }), false);
  assert.equal(canKeepPhoto(null), false);
});

test('a photo goes with its last food, not before', () => {
  const path = `${USER}/a.jpg`;
  assert.equal(photoIsUnused(path, [{ photo_path: path }, { photo_path: null }]), false);
  assert.equal(photoIsUnused(path, [{ photo_path: `${USER}/b.jpg` }, { photo_path: null }]), true);
  assert.equal(photoIsUnused(path, []), true);
});

// ---- The daily delete job's choice of files (supabase/functions/purge-meal-photos)

import { expiredNames } from '../supabase/functions/purge-meal-photos/expired.ts';

test('the delete job takes only files older than the cutoff', () => {
  const cutoff = NOW - 30 * DAY;
  const files = [
    { name: 'old.jpg', id: 'a', created_at: daysAgo(31) },
    { name: 'edge.jpg', id: 'b', created_at: daysAgo(30) },
    { name: 'kept.jpg', id: 'c', created_at: daysAgo(29) },
    { name: 'today.jpg', id: 'd', created_at: daysAgo(0) },
  ];
  assert.deepEqual(expiredNames(files, cutoff), ['old.jpg']);
});

test('the delete job leaves alone anything it cannot date', () => {
  const cutoff = NOW - 30 * DAY;
  const files = [
    { name: 'a-folder', id: null, created_at: null },
    { name: 'no-date.jpg', id: 'a', created_at: null },
    { name: 'bad-date.jpg', id: 'b', created_at: 'not a date' },
    { name: 'no-id.jpg', created_at: daysAgo(90) },
  ];
  assert.deepEqual(expiredNames(files, cutoff), []);
  assert.deepEqual(expiredNames([], cutoff), []);
});
