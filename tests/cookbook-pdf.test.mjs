/**
 * Tests for the cookbook PDF helpers: file checks before upload, titles from
 * file names and sizes in plain words.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cookbookFileProblem,
  cookbookTitleProblem,
  firstName,
  formatFileSize,
  titleFromFileName,
} from '../utils/cookbook-pdf.ts';

const MB = 1024 * 1024;

test('sizes read like a file browser', () => {
  assert.equal(formatFileSize(300), '1 KB');
  assert.equal(formatFileSize(820 * 1024), '820 KB');
  assert.equal(formatFileSize(3.44 * MB), '3.4 MB');
  assert.equal(formatFileSize(20 * MB), '20.0 MB');
});

test('picked files: PDFs up to 20 MB pass', () => {
  assert.equal(cookbookFileProblem({ name: 'Kitchen.pdf', type: 'application/pdf', size: 3 * MB }), null);
  // Some phones send no type; the name decides
  assert.equal(cookbookFileProblem({ name: 'KITCHEN.PDF', type: '', size: MB }), null);
  assert.equal(cookbookFileProblem({ name: 'Kitchen.pdf', type: 'application/pdf', size: 20 * MB }), null);
});

test('picked files: the reason is in plain words', () => {
  assert.equal(
    cookbookFileProblem({ name: 'Kitchen.docx', type: 'application/msword', size: MB }),
    "That file isn't a PDF. Choose the PDF of the cookbook."
  );
  assert.equal(cookbookFileProblem({ name: 'Kitchen.pdf', type: 'application/pdf', size: 0 }), 'That PDF is empty. Export it again and try again.');
  assert.equal(
    cookbookFileProblem({ name: 'Kitchen.pdf', type: 'application/pdf', size: 24.3 * MB }),
    'This PDF is 24.3 MB. The most a cookbook can be is 20 MB. Export it smaller (for example with compressed images) and try again.'
  );
});

test('titles come from the file name, tidied', () => {
  assert.equal(titleFromFileName("Priya's High-Protein Kitchen.pdf"), "Priya's High-Protein Kitchen");
  assert.equal(titleFromFileName('Priyas__High-Protein_Kitchen (2).PDF'), 'Priyas High-Protein Kitchen (2)');
  assert.equal(titleFromFileName('   .pdf'), 'Cookbook');
  assert.equal(titleFromFileName(`${'a'.repeat(100)}.pdf`).length, 80);
});

test('titles: something, and not too long', () => {
  assert.equal(cookbookTitleProblem('  '), 'Give the cookbook a title');
  assert.equal(cookbookTitleProblem('a'.repeat(81)), 'Keep the title under 80 characters');
  assert.equal(cookbookTitleProblem(' Kitchen '), null);
});

test('first names, or the email', () => {
  assert.equal(firstName('Priya Sharma', 'p@x.com'), 'Priya');
  assert.equal(firstName('  ', 'p@x.com'), 'p@x.com');
  assert.equal(firstName(null, 'p@x.com'), 'p@x.com');
});
