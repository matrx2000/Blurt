/**
 * Key combinations. The extension listens for keys on the page itself (the browser's own shortcut
 * system only reports a press, never a release, so it cannot do hold-to-talk).
 */

export interface Hotkey {
  /** Physical key, as in KeyboardEvent.code: "F8", "KeyD", "Space". Independent of keyboard layout. */
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

/** The parts of a keyboard event that matter here. */
export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const MODIFIER_CODES = new Set([
  'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight',
]);

export function hotkey(code: string, modifiers: Partial<Omit<Hotkey, 'code'>> = {}): Hotkey {
  return { code, ctrl: false, alt: false, shift: false, meta: false, ...modifiers };
}

/** True when exactly this combination is pressed: the key and the same modifiers, no others. */
export function matches(event: KeyLike, key: Hotkey | null): boolean {
  return (
    key !== null &&
    event.code === key.code &&
    event.ctrlKey === key.ctrl &&
    event.altKey === key.alt &&
    event.shiftKey === key.shift &&
    event.metaKey === key.meta
  );
}

/**
 * True when a key release ends a held combination: the main key itself, or one of its modifiers
 * (people let go of Shift first as often as last).
 */
export function releases(event: KeyLike, key: Hotkey | null): boolean {
  if (key === null) return false;
  if (event.code === key.code) return true;
  if (key.ctrl && event.code.startsWith('Control')) return true;
  if (key.alt && event.code.startsWith('Alt')) return true;
  if (key.shift && event.code.startsWith('Shift')) return true;
  if (key.meta && event.code.startsWith('Meta')) return true;
  return false;
}

/** The combination in a key press, or null while only modifier keys are down. */
export function fromEvent(event: KeyLike): Hotkey | null {
  if (MODIFIER_CODES.has(event.code) || !event.code) return null;
  return { code: event.code, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey };
}

/**
 * Why a combination is a poor choice, or null if nothing speaks against it. A plain letter, digit or
 * Space would fire while typing; the others collide with things the browser or Windows already do.
 */
export function objection(key: Hotkey): string | null {
  const bare = !key.ctrl && !key.alt && !key.meta;
  if (bare && /^(Key[A-Z]|Digit\d|Numpad.*|Space|Enter|Backspace|Tab|Delete|Arrow.*|Minus|Equal|Comma|Period|Slash|Semicolon|Quote|Bracket.*|Backslash|Backquote)$/.test(key.code)) {
    return 'This key types or moves in a text field, so it would fire while you write. Add Ctrl or Alt, or use a function key.';
  }
  if (key.code === 'Escape') return 'Esc is used to throw a recording away.';
  if (bare && !key.shift && ['F5', 'F11', 'F12'].includes(key.code)) return 'The browser uses this key itself (reload, full screen, developer tools).';
  if (key.alt && key.shift && !key.ctrl && /^Key[A-Z]$/.test(key.code)) return 'Firefox uses Alt+Shift+letter for a page\'s access keys.';
  if (key.meta) return 'Windows and macOS keep most combinations with this key for themselves.';
  return null;
}

/** "Shift+F8", "Ctrl+Alt+D". */
export function describe(key: Hotkey | null): string {
  if (key === null) return 'none';
  const parts: string[] = [];
  if (key.ctrl) parts.push('Ctrl');
  if (key.alt) parts.push('Alt');
  if (key.shift) parts.push('Shift');
  if (key.meta) parts.push('Meta');
  parts.push(key.code.replace(/^Key([A-Z])$/, '$1').replace(/^Digit(\d)$/, '$1'));
  return parts.join('+');
}
