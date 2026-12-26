import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { describe, fromEvent, hotkey, matches, objection, releases, type KeyLike } from '../src/ext/hotkey.ts';
import { withSpace } from '../src/ext/insert.ts';
import { isOff } from '../src/ext/settings.ts';
import { isEngineLoader, textCodeIn, withoutTextCode } from '../scripts/no-text-code.ts';

function key(code: string, modifiers: Partial<Omit<KeyLike, 'code'>> = {}): KeyLike {
  return { code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...modifiers };
}

test('a hotkey matches only with exactly its modifiers', () => {
  const dictate = hotkey('F8');
  const buttons = hotkey('F8', { shift: true });
  assert.equal(matches(key('F8'), dictate), true);
  assert.equal(matches(key('F8', { shiftKey: true }), dictate), false);
  assert.equal(matches(key('F8', { shiftKey: true }), buttons), true);
  assert.equal(matches(key('F8', { shiftKey: true, ctrlKey: true }), buttons), false);
  assert.equal(matches(key('F9'), dictate), false);
});

test('a removed hotkey never matches and is never released', () => {
  assert.equal(matches(key('F8'), null), false);
  assert.equal(releases(key('F8'), null), false);
});

test('letting go of the key or of one of its modifiers ends a hold', () => {
  const combination = hotkey('KeyD', { ctrl: true, alt: true });
  assert.equal(releases(key('KeyD'), combination), true);
  assert.equal(releases(key('ControlLeft'), combination), true);
  assert.equal(releases(key('AltRight'), combination), true);
  assert.equal(releases(key('ShiftLeft'), combination), false);
  assert.equal(releases(key('KeyE'), combination), false);
});

test('a key press becomes a combination, modifier keys alone do not', () => {
  assert.equal(fromEvent(key('ShiftLeft', { shiftKey: true })), null);
  assert.deepEqual(fromEvent(key('KeyD', { ctrlKey: true, altKey: true })), hotkey('KeyD', { ctrl: true, alt: true }));
});

test('poor hotkey choices are refused with a reason', () => {
  assert.equal(objection(hotkey('F8')), null);
  assert.equal(objection(hotkey('F8', { shift: true })), null);
  assert.equal(objection(hotkey('KeyD', { ctrl: true, alt: true })), null);
  assert.match(objection(hotkey('KeyD')) ?? '', /while you write/);
  assert.match(objection(hotkey('Space', { shift: true })) ?? '', /while you write/);
  assert.match(objection(hotkey('Escape')) ?? '', /throw a recording away/);
  assert.match(objection(hotkey('F5')) ?? '', /browser uses this key/);
  assert.match(objection(hotkey('KeyD', { alt: true, shift: true })) ?? '', /access keys/);
  assert.match(objection(hotkey('KeyD', { meta: true })) ?? '', /Windows and macOS/);
});

test('hotkeys are written the way people read them', () => {
  assert.equal(describe(hotkey('F8', { shift: true })), 'Shift+F8');
  assert.equal(describe(hotkey('KeyD', { ctrl: true, alt: true })), 'Ctrl+Alt+D');
  assert.equal(describe(hotkey('Digit1', { alt: true })), 'Alt+1');
  assert.equal(describe(null), 'none');
});

test('the off-sites list covers a site and its subdomains, nothing else', () => {
  const list = ['example.com', ' *.Bank.test ', ''];
  assert.equal(isOff('example.com', list), true);
  assert.equal(isOff('mail.example.com', list), true);
  assert.equal(isOff('notexample.com', list), false);
  assert.equal(isOff('example.com.evil.test', list), false);
  assert.equal(isOff('login.bank.test', list), true);
  assert.equal(isOff('other.test', list), false);
  assert.equal(isOff('example.com', []), false);
});

test('a space goes before the dictated text only where one is needed', () => {
  assert.equal(withSpace('', 'Hello'), 'Hello');
  assert.equal(withSpace('Note:', 'Hello'), ' Hello');
  assert.equal(withSpace('Note: ', 'Hello'), 'Hello');
  assert.equal(withSpace('line\n', 'Hello'), 'Hello');
  assert.equal(withSpace('(', 'Hello'), 'Hello');
  assert.equal(withSpace('word', ', and more'), ', and more');
  assert.equal(withSpace('word', '.'), '.');
});

test("the engine's loader loses both places that build code from text", () => {
  const file = new URL('../node_modules/@moonshine-ai/moonshine-wasm/dist/moonshine.mjs', import.meta.url);
  assert.equal(isEngineLoader(file.pathname), true);
  assert.equal(isEngineLoader('C:\\x\\node_modules\\@moonshine-ai\\moonshine-wasm\\dist\\moonshine.mjs?v=1'), true);
  assert.equal(isEngineLoader('/x/src/engine/moonshine.ts'), false);
  const original = fs.readFileSync(file, 'utf8');
  assert.equal(original.split('new Function(').length - 1, 2);
  const changed = withoutTextCode(original);
  assert.equal(changed.includes('new Function('), false);
  assert.equal(textCodeIn(changed), '');
  // Only those two places differ: the rest of the file is the same, character for character.
  assert.ok(Math.abs(changed.length - original.length) < 1200);
  assert.equal(changed.slice(0, 2000), original.slice(0, 2000));
  assert.equal(changed.slice(-2000), original.slice(-2000));
});

test('a loader that is worded differently stops the build', () => {
  assert.throws(() => withoutTextCode('var invokerFn=somethingElse();'), /loader script changed/);
});

test('built files are checked for code built from text', () => {
  assert.equal(textCodeIn('var a=Function(...p,body)(...q)'), 'Function(');
  assert.equal(textCodeIn('x=new Function("return 1")'), 'Function(');
  assert.equal(textCodeIn('eval("1")'), 'eval(');
  assert.equal(textCodeIn('typeof globalThis==`object`?globalThis:Function(`return this`)()'), '');
  assert.equal(textCodeIn('a.createNamedFunction(b);myFunction(c);obj.eval(d)'), '');
});
