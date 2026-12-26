import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_WORDS, MAX_WORD_LENGTH, readWords, takesWords } from '../src/engine/words.ts';

test('the list is read one word or name per line', () => {
  assert.deepEqual(readWords('Croatia\nZagreb\n\n  Jurgen   Klopp  \n'), ['Croatia', 'Zagreb', 'Jurgen Klopp']);
});

test('commas and semicolons separate too, since the engine cannot take them inside a word', () => {
  assert.deepEqual(readWords('Croatia, Zagreb; Rijeka'), ['Croatia', 'Zagreb', 'Rijeka']);
  assert.ok(readWords('a,b\nc;d').every((word) => !/[,;\n]/.test(word)));
});

test('nothing is kept twice, whatever the capitals; the first spelling wins', () => {
  assert.deepEqual(readWords('Croatia\ncroatia\nCROATIA\nZagreb'), ['Croatia', 'Zagreb']);
});

test('the list and its words have a longest size', () => {
  const many = Array.from({ length: MAX_WORDS + 20 }, (_, at) => `word${at}`).join('\n');
  assert.equal(readWords(many).length, MAX_WORDS);
  assert.equal(readWords('x'.repeat(200))[0]!.length, MAX_WORD_LENGTH);
});

test('a stored list is read the same way, and what is no text in it is left out', () => {
  assert.deepEqual(readWords(['Croatia', ' Zagreb ', '', 'croatia', 7 as unknown as string]), ['Croatia', 'Zagreb']);
  assert.deepEqual(readWords(''), []);
});

test('only the streaming models can use the list', () => {
  assert.equal(takesWords('small-streaming'), true);
  assert.equal(takesWords('medium-streaming'), true);
  assert.equal(takesWords('base'), false);
});
