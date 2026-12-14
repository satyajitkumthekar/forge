/**
 * Things the oldest phones our clients use cannot load.
 *
 * The app is sent to the phone as one script. If that script contains a
 * pattern with a "look behind" (an opening bracket, a question mark, a less
 * than sign, then = or !), an iPhone on iOS older than 16.4 refuses to load
 * the whole script and the client sees a blank page, on every screen, even
 * if the pattern sits in a part of the app they never open.
 *
 * Write the pattern another way instead. howToSteps in
 * utils/training-workout.ts shows one: keep the character in the match and
 * put it back.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const folders = ['app', 'components', 'contexts', 'lib', 'utils'];

function sourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) out.push(path);
  }
  return out;
}

test('no pattern in the app uses a look behind (iPhones before iOS 16.4 would open blank)', () => {
  const lookBehind = /\(\?<[=!]/;
  const found = [];
  for (const folder of folders) {
    for (const file of sourceFiles(join(root, folder))) {
      readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        if (lookBehind.test(line)) found.push(`${relative(root, file)}:${index + 1}`);
      });
    }
  }
  assert.deepEqual(found, []);
});
