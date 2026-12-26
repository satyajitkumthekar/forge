/**
 * Tests for voice notes: the rules behind the mic, and what is sent
 * to and read from the speech model. No network, no mic and no keys.
 *
 *   node --test tests/*.test.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSpoken, loudness, micProblem, noteClock, noteFileName } from '../utils/voice.ts';
import { KEYWORDS, MODEL, PROMPT, inHindiLetters, lettersRequest, noteKind, readLetters, readWords, speechForm } from '../supabase/functions/transcribe-food/speech.ts';

test('what was said goes in an empty box, without its last full stop', () => {
  assert.equal(addSpoken('', '2 rotis and a bowl of dal.'), '2 rotis and a bowl of dal');
  assert.equal(addSpoken('  ', ' 2 rotis\n and  dal '), '2 rotis and dal');
  assert.equal(addSpoken('', 'Dal. Rice. Curd.'), 'Dal. Rice. Curd');
});

test('what was said goes after what was typed, which is never lost', () => {
  assert.equal(addSpoken('Lunch at home', '2 rotis.'), 'Lunch at home, 2 rotis');
  assert.equal(addSpoken('Lunch at home: ', '2 rotis'), 'Lunch at home: 2 rotis');
  assert.equal(addSpoken('2 eggs,', '1 toast'), '2 eggs, 1 toast');
  assert.equal(addSpoken('2 eggs ', '  '), '2 eggs ');
});

test('the time so far', () => {
  assert.equal(noteClock(0), '0:00');
  assert.equal(noteClock(6400), '0:06');
  assert.equal(noteClock(60_000), '1:00');
});

test('iPhones record mp4, Chrome webm, and the server takes each by its name', () => {
  assert.equal(noteFileName('audio/mp4;codecs=mp4a.40.2'), 'note.mp4');
  assert.equal(noteFileName('audio/webm;codecs=opus'), 'note.webm');
  // As iPhone Safari writes it, with a space
  assert.equal(noteFileName('audio/mp4; codecs=mp4a.40.2'), 'note.mp4');
  assert.equal(noteFileName('audio/webm; codecs=opus'), 'note.webm');
  assert.equal(noteFileName(''), 'note.mp4');
  for (const type of ['audio/mp4', 'audio/webm', 'audio/ogg', 'audio/wav', '']) assert.ok(noteKind(noteFileName(type)));
  assert.equal(noteKind('note.exe'), null);
  assert.equal(noteKind(''), null);
});

test('silence draws no bars, talking does, and it never goes over the top', () => {
  assert.equal(loudness(new Uint8Array(64).fill(128)), 0);
  assert.equal(loudness([]), 0);
  assert.ok(loudness([118, 138, 118, 138]) > 0.2);
  assert.equal(loudness([0, 255, 0, 255]), 1);
});

test('a mic that is turned off says how to turn it on', () => {
  assert.match(micProblem('NotAllowedError'), /Allow it in your phone or browser settings/);
  assert.match(micProblem(undefined), /could not be opened/);
});

test('the request to the speech model', () => {
  const form = speechForm(new Blob(['x'.repeat(500)], { type: 'audio/mp4' }), 'mp4');
  assert.equal(form.get('model'), MODEL);
  assert.equal(form.get('file').name, 'note.mp4');
  assert.deepEqual(form.getAll('languages[]'), ['en', 'hi']);
  assert.equal(form.getAll('keywords[]').length, KEYWORDS.length);
  // One bad character turns the whole request down
  for (const word of KEYWORDS) assert.doesNotMatch(word, /[<>\r\n]/);
  assert.equal(new Set(KEYWORDS).size, KEYWORDS.length);
  assert.doesNotMatch(PROMPT, /—/);
});

test('the reply is read as words on one line, or as nothing', () => {
  assert.equal(readWords({ text: ' 2 rotis\nand dal ', languages: [] }), '2 rotis and dal');
  for (const odd of [null, {}, { text: 4 }, 'words', { text: ' ' }]) assert.equal(readWords(odd), '');
});

test('only a note with Hindi letters in it is rewritten', () => {
  assert.equal(inHindiLetters('Lunch mein 2 roti, crème fraîche, 100g'), false);
  assert.equal(inHindiLetters('2 रोटी and dal'), true);
  assert.equal(lettersRequest('2 रोटी').input[0].content[0].text, '2 रोटी');
});

test('the rewritten note is used only when it is the note', () => {
  const reply = (text) => ({ output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }] });
  assert.equal(readLetters(reply(' 2 roti aur\n dal '), 'दो रोटी और दाल'), '2 roti aur dal');
  assert.equal(readLetters(reply('2 रोटी'), 'दो रोटी'), null);
  assert.equal(readLetters(reply('A roti is a flatbread. '.repeat(20)), 'दो रोटी'), null);
  for (const odd of [null, {}, { output: 'x' }, reply(''), { output: [null] }]) assert.equal(readLetters(odd, 'दो रोटी'), null);
});
