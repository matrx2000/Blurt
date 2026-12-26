/**
 * Putting the recognised text into the field the user was in.
 *
 * Rules: plain text only, at the cursor (replacing a selection), never into a password field, never
 * pressing Enter or submitting anything, and never into any field other than the remembered one.
 */

/** The field that had focus when dictation started, and where the cursor was. */
export interface Target {
  element: HTMLElement;
  /** Cursor or selection in an input or textarea. */
  start: number | null;
  end: number | null;
  /** Cursor or selection in a rich-text area. */
  range: Range | null;
}

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', '']);

/** The editable field this element is or sits in, or null. Password fields are never editable here. */
export function editableFrom(node: EventTarget | null): HTMLElement | null {
  if (!(node instanceof HTMLElement)) return null;
  if (node instanceof HTMLTextAreaElement) return usable(node) ? node : null;
  if (node instanceof HTMLInputElement) {
    return TEXT_INPUT_TYPES.has((node.getAttribute('type') ?? '').toLowerCase()) && usable(node) ? node : null;
  }
  if (node.isContentEditable) {
    // The outermost editable element is the editor; inner ones are its paragraphs.
    let host: HTMLElement = node;
    while (host.parentElement?.isContentEditable) host = host.parentElement;
    return host;
  }
  return null;
}

function usable(field: HTMLInputElement | HTMLTextAreaElement): boolean {
  return !field.disabled && !field.readOnly;
}

function isField(element: HTMLElement): element is HTMLInputElement | HTMLTextAreaElement {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
}

/** Remembers the field and the cursor position at the moment dictation starts. */
export function remember(element: HTMLElement): Target {
  if (isField(element)) {
    let start: number | null = null;
    let end: number | null = null;
    try {
      start = element.selectionStart;
      end = element.selectionEnd;
    } catch {
      // Some input types (email) do not tell where the cursor is.
    }
    return { element, start, end, range: null };
  }
  const selection = element.ownerDocument.getSelection();
  const range = selection && selection.rangeCount > 0 && element.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
  return { element, start: null, end: null, range };
}

/** True while the remembered field is still on the page and may be written to. */
export function stillThere(target: Target): boolean {
  const element = target.element;
  if (!element.isConnected) return false;
  if (isField(element)) {
    if (!usable(element)) return false;
    return !(element instanceof HTMLInputElement) || TEXT_INPUT_TYPES.has((element.getAttribute('type') ?? '').toLowerCase());
  }
  return element.isContentEditable;
}

/**
 * Inserts the text. Returns false if it could not be done; the caller then offers the text for
 * copying instead.
 */
export function insert(target: Target, text: string): boolean {
  if (text === '' || !stillThere(target)) return false;
  const element = target.element;
  const page = element.ownerDocument;

  // If the user clicked elsewhere meanwhile, go back to the remembered field and cursor position.
  if (deepActiveElement(page) !== element && !element.contains(deepActiveElement(page))) {
    element.focus({ preventScroll: true });
    restoreCursor(target);
  }

  const before = isField(element) ? element.value : (element.textContent ?? '');
  const spaced = withSpace(textBeforeCursor(element), text);

  // The browser's own "type this text" command: keeps undo working and tells the page (React and
  // other frameworks included) that the user typed something.
  let done = false;
  try {
    done = page.execCommand('insertText', false, spaced);
  } catch {
    done = false;
  }
  const after = isField(element) ? element.value : (element.textContent ?? '');
  if (done && after !== before) return true;

  return isField(element) ? setValue(element, spaced) : insertNode(element, spaced);
}

/** Fallback for inputs: set the value the way frameworks notice, then announce it. Undo is lost. */
function setValue(field: HTMLInputElement | HTMLTextAreaElement, text: string): boolean {
  let start = field.value.length;
  let end = start;
  try {
    start = field.selectionStart ?? start;
    end = field.selectionEnd ?? start;
  } catch {
    // no cursor information: append
  }
  const next = field.value.slice(0, start) + text + field.value.slice(end);
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(field, next);
  else field.value = next;
  try {
    field.setSelectionRange(start + text.length, start + text.length);
  } catch {
    // not all input types have a cursor to place
  }
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return field.value === next;
}

/** Fallback for rich-text areas: a plain text node at the cursor. Undo is lost. */
function insertNode(element: HTMLElement, text: string): boolean {
  const selection = element.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0 || !element.contains(selection.anchorNode)) return false;
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = element.ownerDocument.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return true;
}

function restoreCursor(target: Target): void {
  const element = target.element;
  if (isField(element)) {
    if (target.start === null) return;
    try {
      element.setSelectionRange(target.start, target.end ?? target.start);
    } catch {
      // input type without a cursor
    }
    return;
  }
  const selection = element.ownerDocument.getSelection();
  if (!selection || !target.range || !element.contains(target.range.startContainer)) return;
  selection.removeAllRanges();
  selection.addRange(target.range);
}

/** Up to a few characters in front of the cursor, to decide whether a space is needed. */
function textBeforeCursor(element: HTMLElement): string {
  if (isField(element)) {
    try {
      const start = element.selectionStart;
      return start === null ? element.value : element.value.slice(Math.max(0, start - 2), start);
    } catch {
      return element.value;
    }
  }
  const selection = element.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0) return '';
  const range = selection.getRangeAt(0);
  const node = range.startContainer;
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? '').slice(Math.max(0, range.startOffset - 2), range.startOffset);
  return '';
}

/** Adds a space in front when the text would otherwise stick to the word before it. */
export function withSpace(before: string, text: string): string {
  const last = before.slice(-1);
  if (last === '' || /\s/.test(last) || /[([{"'“‘/-]/.test(last)) return text;
  if (/^[\s.,;:!?)\]}]/.test(text)) return text;
  return ` ${text}`;
}

/** The focused element, looking into open shadow roots. */
export function deepActiveElement(page: Document): Element | null {
  let active = page.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
}
