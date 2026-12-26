import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphs, pauseSoFar, plain, type SpokenLine } from '../src/engine/lines.ts';
import { allFileName, allToMarkdown, append, clock, fileName, matches, newNote, safeName, stamp, toMarkdown, unsaved, wordCount, type Note } from '../src/ext/diary-notes.ts';

const line = (text: string, startTime: number, duration: number, isComplete = true): SpokenLine => ({ text, startTime, duration, isComplete });
/** 26 December 2026, 14:05, in whatever time zone the test runs in. */
const WHEN = new Date(2026, 11, 26, 14, 5, 30).getTime();
const note = (change: Partial<Note> = {}): Note => ({ ...newNote(WHEN, 'n1'), ...change });

test('a short dictation is all lines in one run of text', () => {
  assert.equal(plain([line(' First part. ', 0, 2), line('', 2.5, 0.2), line('Second part.', 6, 2)]), 'First part. Second part.');
  assert.equal(plain([]), '');
});

test('a long recording gets a new paragraph where the speaker paused', () => {
  const lines = [line('One.', 0, 2), line('Two.', 2.6, 2), line('Three.', 7, 2), line('  ', 9.1, 0.1), line('Four.', 9.3, 1)];
  assert.equal(paragraphs(lines), 'One. Two.\n\nThree. Four.');
  assert.equal(paragraphs(lines, 0.5), 'One.\n\nTwo.\n\nThree. Four.');
  assert.equal(paragraphs([]), '');
});

test('the pause so far is only known once the last line is finished', () => {
  assert.equal(pauseSoFar([], 10), -1);
  assert.equal(pauseSoFar([line('Still talking', 3, 4, false)], 10), -1);
  assert.equal(pauseSoFar([line('Done.', 3, 4)], 10), 3);
});

test('a new note is named after the moment it was started and counts as nothing to lose', () => {
  const fresh = newNote(WHEN, 'n7');
  assert.equal(stamp(WHEN), '2026-12-26 14:05');
  assert.equal(fresh.title, 'Diary 2026-12-26 14:05');
  assert.equal(fresh.saved, true);
  assert.deepEqual(unsaved([fresh]), []);
});

test('only notes with text that was not downloaded count as unsaved', () => {
  const written = note({ id: 'a', text: 'Something', saved: false });
  const downloaded = note({ id: 'b', text: 'Something', saved: true });
  const blank = note({ id: 'c', text: '  \n', saved: false });
  assert.deepEqual(unsaved([written, downloaded, blank]), [written]);
});

test('dictated text is added below what is there, as its own paragraph', () => {
  assert.equal(append('', ' Hello there. '), 'Hello there.');
  assert.equal(append('First.\n\n', 'Second.'), 'First.\n\nSecond.');
  assert.equal(append('First.', '   '), 'First.');
});

test('words are counted and searched', () => {
  assert.equal(wordCount('  one two\n\nthree '), 3);
  assert.equal(wordCount(''), 0);
  const about = note({ title: 'Monday thoughts', text: 'The propulsion review went well.' });
  assert.equal(matches(about, ''), true);
  assert.equal(matches(about, 'monday REVIEW'), true);
  assert.equal(matches(about, 'monday budget'), false);
});

test('file names are safe on Windows and carry the date once', () => {
  assert.equal(safeName('What: a "day"? <really>|'), 'What a day really');
  assert.equal(safeName('  trailing dots... '), 'trailing dots');
  assert.equal(safeName('///'), 'Untitled');
  assert.equal(safeName('x'.repeat(200)).length, 80);
  assert.equal(fileName(note()), 'Diary 2026-12-26 1405.md');
  assert.equal(fileName(note({ title: 'Ideas for the trip' })), '2026-12-26 1405 Ideas for the trip.md');
  assert.equal(allFileName(WHEN), 'Blurt Diary 2026-12-26.md');
});

test('a note becomes markdown with its title and date on top', () => {
  assert.equal(toMarkdown(note({ title: ' Ideas ', text: '\nFirst.\n\nSecond.\n\n' })), '# Ideas\n\n*2026-12-26 14:05*\n\nFirst.\n\nSecond.\n');
  assert.equal(toMarkdown(note({ title: '', text: 'x' })).startsWith('# Untitled\n'), true);
});

test('all notes in one file come oldest first with a line between them', () => {
  const older = note({ id: 'a', title: 'Older', text: 'A', created: WHEN - 3600000 });
  const newer = note({ id: 'b', title: 'Newer', text: 'B' });
  assert.equal(allToMarkdown([newer, older]), '# Older\n\n*2026-12-26 13:05*\n\nA\n\n---\n\n# Newer\n\n*2026-12-26 14:05*\n\nB\n');
});

test('the recording clock', () => {
  assert.equal(clock(0), '00:00');
  assert.equal(clock(187400), '03:07');
  assert.equal(clock(3729000), '1:02:09');
});
