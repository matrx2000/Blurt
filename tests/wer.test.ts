import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeError, errorRate, median, normalise, percentile, score } from '../src/eval/wer.ts';

test('case and punctuation do not count', () => {
  assert.deepEqual(normalise('Hello, World! (It\u2019s "fine".)'), ['hello', 'world', "it's", 'fine']);
  assert.deepEqual(normalise("the 'quoted' word"), ['the', 'quoted', 'word']);
  assert.deepEqual(normalise('pull-request, 16 kHz; v2.1'), ['pull', 'request', '16', 'khz', 'v2', '1']);
  assert.deepEqual(normalise('  \n '), []);
});

test('identical text has no errors', () => {
  const result = score('Open a pull request.', 'open a pull request');
  assert.equal(result.words, 4);
  assert.deepEqual(result.errors, []);
});

test('replaced, dropped and added words are named', () => {
  const result = score('open a pull request against the main branch', 'open a poll request against main branch now');
  assert.equal(result.replaced, 1);
  assert.equal(result.dropped, 1);
  assert.equal(result.added, 1);
  assert.deepEqual(result.errors.map(describeError), ['pull → poll', '−the', '+now']);
});

test('an empty answer drops every word; an answer to silence adds every word', () => {
  assert.equal(score('one two three', '').dropped, 3);
  const extra = score('', 'hello there');
  assert.equal(extra.words, 0);
  assert.equal(extra.added, 2);
});

test('the rate over several recordings is all errors over all reference words', () => {
  const scores = [score('a b c d', 'a b c d'), score('e f g h i j', 'e x g h i')];
  assert.equal(errorRate(scores), 2 / 10);
  assert.equal(errorRate([]), 0);
});

test('median and percentiles', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(percentile([10, 20, 30, 40, 50], 95), 48);
  assert.equal(percentile([7], 95), 7);
  assert.ok(Number.isNaN(median([])));
});
