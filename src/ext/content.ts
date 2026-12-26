/**
 * Runs in every web page (and frame): shows the microphone button on the focused text field,
 * listens for the hotkeys, shows what is going on, and puts the finished text into the field.
 *
 * It never hears any audio. It only says "start" and "stop" and gets text back.
 */
import { alive, api } from './api.ts';
import { describe, matches, releases } from './hotkey.ts';
import { deepActiveElement, editableFrom, insert, remember, type Target } from './insert.ts';
import { failure, type Answer, type Request } from './messages.ts';
import { DEFAULTS, addRun, isOff, loadSettings, saveSettings, watchSettings, type Settings } from './settings.ts';

/** A press shorter than this is a tap (toggles); longer is a hold. */
const TAP_MS = 400;
/** A recording never runs longer than this, whatever happens to the release. */
const MAX_RECORDING_MS = 120000;
const BUTTON = 26;
const NOTE_MS = 4500;

type Phase = 'idle' | 'starting' | 'recording' | 'finishing';

let settings: Settings = DEFAULTS;
/** The text field that has focus now, if any. */
let field: HTMLElement | null = null;
/** The field and cursor position remembered when dictation started. */
let target: Target | null = null;
let phase: Phase = 'idle';
let pressedAt = 0;
/** True once a tap has switched recording on: it then runs until the next press. */
let latched = false;
/** The release came while the microphone was still opening. */
let endWhenOpen = false;
let keyHeld = false;
let openedMs = 0;
let limit: ReturnType<typeof setTimeout> | undefined;
let noteTimer: ReturnType<typeof setTimeout> | undefined;

let host: HTMLElement;
let button: HTMLButtonElement;
let note: HTMLDivElement;
let panel: HTMLDivElement;

/** `blurtPaused` is set by the settings page while a new hotkey is being chosen there. */
const marker = window as unknown as { blurtStarted?: boolean; blurtPaused?: boolean };
if (alive() && !marker.blurtStarted) {
  marker.blurtStarted = true;
  void init();
}

async function init(): Promise<void> {
  settings = await loadSettings();
  watchSettings((next) => {
    settings = next;
    render();
  });
  build();

  field = editableFrom(deepActiveElement(document));
  document.addEventListener('focusin', (event) => {
    field = editableFrom(event.composedPath()[0] ?? event.target);
    render();
  }, true);
  document.addEventListener('focusout', () => {
    setTimeout(() => {
      field = editableFrom(deepActiveElement(document));
      render();
    }, 0);
  }, true);

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);

  // Recording must never stay on because a release was missed.
  window.addEventListener('blur', () => endNow());
  window.addEventListener('pagehide', () => endNow());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) endNow();
  });

  window.addEventListener('scroll', place, { capture: true, passive: true });
  window.addEventListener('resize', place, { passive: true });
  setInterval(place, 300); // follows fields that move or resize without an event
  render();
}

// ───────────────────────────── pressing and releasing ─────────────────────────────

function down(): void {
  if (!usableHere()) return;
  if (phase === 'idle') void begin();
  else if (phase === 'recording' && latched) void finish();
}

function up(): void {
  if (phase !== 'starting' && phase !== 'recording') return;
  if (latched) return; // already running as a toggle; the next press ends it
  const held = performance.now() - pressedAt;
  if (settings.press === 'hold' || (settings.press === 'both' && held >= TAP_MS)) endNow();
  else latched = true;
}

/** Ends the recording as soon as possible and uses what was said. */
function endNow(): void {
  keyHeld = false;
  if (phase === 'recording') void finish();
  else if (phase === 'starting') endWhenOpen = true;
}

async function begin(): Promise<void> {
  target = field ? remember(field) : null;
  phase = 'starting';
  pressedAt = performance.now();
  latched = settings.press === 'toggle';
  endWhenOpen = false;
  hideNote();
  render();

  const answer = await ask({ type: 'start' });
  if (phase !== 'starting') {
    // Cancelled while the microphone was opening: make sure it really is off.
    if (answer.ok) void ask({ type: 'cancel' });
    return;
  }
  if (!answer.ok) {
    phase = 'idle';
    render();
    showProblem(answer);
    return;
  }
  openedMs = answer.openedMs ?? 0;
  phase = 'recording';
  limit = setTimeout(() => endNow(), MAX_RECORDING_MS);
  render();
  if (endWhenOpen) void finish();
}

async function finish(): Promise<void> {
  phase = 'finishing';
  clearTimeout(limit);
  const released = performance.now();
  render();

  const answer = await ask({ type: 'stop' });
  phase = 'idle';
  render();
  if (!answer.ok) {
    showProblem(answer);
    return;
  }
  const text = (answer.text ?? '').trim();
  if (text === '') {
    say('Nothing was heard.');
    return;
  }
  const inserted = target !== null && insert(target, text);
  const releaseToTextMs = performance.now() - released;
  if (!inserted) offerCopy(text, target === null ? 'No text field was selected.' : 'The text field is gone.');
  void addRun({
    at: Date.now(),
    site: siteHost(),
    audioSeconds: answer.stats?.audioSeconds ?? 0,
    releaseToTextMs,
    engineMs: answer.stats?.finalPassMs ?? 0,
    openedMs,
    inserted,
  }).catch(() => {});
}

function cancel(): void {
  if (phase !== 'starting' && phase !== 'recording') return;
  phase = 'idle';
  keyHeld = false;
  clearTimeout(limit);
  void ask({ type: 'cancel' });
  render();
  say('Recording thrown away.');
}

// ───────────────────────────── keys ─────────────────────────────

function onKeyDown(event: KeyboardEvent): void {
  if (!alive() || marker.blurtPaused) return;
  if (event.code === 'Escape' && (phase === 'starting' || phase === 'recording')) {
    swallow(event);
    cancel();
    return;
  }
  if (matches(event, settings.buttonsKey) && !isOff(siteHost(), settings.offSites)) {
    swallow(event);
    if (!event.repeat) {
      const buttons = !settings.buttons;
      void saveSettings({ buttons });
      say(buttons ? 'Microphone buttons are on.' : `Microphone buttons are off. ${describe(settings.buttonsKey)} brings them back.`);
    }
    return;
  }
  if (matches(event, settings.dictateKey) && usableHere()) {
    swallow(event);
    if (event.repeat || keyHeld) return; // a held key repeats; only the first press counts
    keyHeld = true;
    down();
  }
}

function onKeyUp(event: KeyboardEvent): void {
  if (!keyHeld || !releases(event, settings.dictateKey)) return;
  keyHeld = false;
  swallow(event);
  up();
}

function swallow(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

// ───────────────────────────── what the user sees ─────────────────────────────

function build(): void {
  host = document.createElement('div');
  host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STYLE;

  button = document.createElement('button');
  button.type = 'button';
  button.tabIndex = -1;
  button.className = 'mic';
  button.append(micIcon());
  // The button must not take the cursor out of the text field.
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    down();
  });
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('pointerup', () => up());
  button.addEventListener('pointercancel', () => up());
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });

  note = document.createElement('div');
  note.className = 'note';
  panel = document.createElement('div');
  panel.className = 'panel';

  root.append(style, button, note, panel);
  document.documentElement.append(host);
}

function render(): void {
  if (!alive()) {
    host?.remove();
    return;
  }
  button.dataset.phase = phase;
  button.title =
    phase === 'recording' ? (latched ? 'Recording. Click to finish, Esc to throw away.' : 'Recording. Release to finish.')
    : phase === 'starting' ? 'Opening the microphone…'
    : phase === 'finishing' ? 'Writing…'
    : `Dictate: hold, or click to switch on and off${settings.dictateKey ? ` (${describe(settings.dictateKey)})` : ''}`;
  place();
}

/** Puts the button on the field it belongs to; hides it when there is nothing to show. */
function place(): void {
  if (!button) return;
  const busy = phase !== 'idle';
  const anchor = busy ? (target?.element ?? null) : field;
  const wanted = busy || (settings.buttons && usableHere() && anchor !== null);
  if (!wanted) {
    button.style.display = 'none';
    return;
  }
  let x = window.innerWidth - BUTTON - 16;
  let y = window.innerHeight - BUTTON - 16;
  if (anchor?.isConnected) {
    const box = anchor.getBoundingClientRect();
    const hidden = box.width < 60 || box.height < 16 || box.bottom < 0 || box.top > window.innerHeight;
    if (hidden && !busy) {
      button.style.display = 'none';
      return;
    }
    if (!hidden) {
      x = box.right - BUTTON - 6;
      // One-line fields: centred at the right end. Larger boxes: top right corner.
      y = box.height <= 52 ? box.top + (box.height - BUTTON) / 2 : box.top + 6;
    }
  }
  x = Math.max(4, Math.min(x, window.innerWidth - BUTTON - 4));
  y = Math.max(4, Math.min(y, window.innerHeight - BUTTON - 4));
  button.style.display = 'flex';
  button.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  note.style.transform = `translate(${Math.round(Math.max(4, x - 250))}px, ${Math.round(y + BUTTON + 6 > window.innerHeight - 60 ? y - 44 : y + BUTTON + 6)}px)`;
}

function say(message: string, action?: { label: string; run: () => void }): void {
  note.replaceChildren(document.createTextNode(message));
  if (action) {
    const link = document.createElement('button');
    link.type = 'button';
    link.textContent = action.label;
    link.addEventListener('click', () => {
      hideNote();
      action.run();
    });
    note.append(link);
  }
  if (button.style.display === 'none') {
    // No button to stand next to: bottom right corner.
    note.style.transform = `translate(${window.innerWidth - 300}px, ${window.innerHeight - 70}px)`;
  }
  note.classList.add('shown');
  clearTimeout(noteTimer);
  noteTimer = setTimeout(hideNote, action ? NOTE_MS * 2 : NOTE_MS);
}

function hideNote(): void {
  clearTimeout(noteTimer);
  note?.classList.remove('shown');
}

function showProblem(answer: Extract<Answer, { ok: false }>): void {
  const settingsHelp = ['no-model', 'mic-denied', 'mic-missing', 'unsupported'].includes(answer.problem);
  say(answer.message, settingsHelp ? { label: 'Open settings', run: () => void ask({ type: 'open-settings' }) } : undefined);
}

/** The text could not go into a field: show it so it can be copied. It is never put anywhere else. */
function offerCopy(text: string, why: string): void {
  const reason = document.createElement('div');
  reason.className = 'why';
  reason.textContent = `${why} Here is what you said:`;
  const box = document.createElement('textarea');
  box.readOnly = true;
  box.value = text;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy';
  copy.addEventListener('click', () => {
    box.select();
    const done = navigator.clipboard?.writeText ? navigator.clipboard.writeText(text).then(() => true, () => document.execCommand('copy')) : Promise.resolve(document.execCommand('copy'));
    void done.then((ok) => {
      copy.textContent = ok ? 'Copied' : 'Select and copy by hand';
    });
  });
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.addEventListener('click', () => panel.classList.remove('shown'));
  const row = document.createElement('div');
  row.className = 'row';
  row.append(copy, close);
  panel.replaceChildren(reason, box, row);
  panel.classList.add('shown');
}

// ───────────────────────────── helpers ─────────────────────────────

async function ask(request: Request): Promise<Answer> {
  try {
    const answer = (await api.runtime.sendMessage({ to: 'background', request })) as Answer | undefined;
    return answer ?? failure('failed', 'The extension did not answer.');
  } catch (error) {
    return failure('failed', alive() ? (error instanceof Error ? error.message : String(error)) : 'The extension was updated. Reload this page.');
  }
}

function usableHere(): boolean {
  return alive() && !isOff(siteHost(), settings.offSites);
}

/** Host name of the site in the address bar, also when this script runs inside a frame. */
function siteHost(): string {
  try {
    return window.top?.location.hostname ?? location.hostname;
  } catch {
    const origins = location.ancestorOrigins;
    const top = origins && origins.length > 0 ? origins[origins.length - 1] : undefined;
    try {
      return top ? new URL(top).hostname : location.hostname;
    } catch {
      return location.hostname;
    }
  }
}

/** Built node by node: pages with strict script rules refuse markup given as text. */
function micIcon(): SVGElement {
  const SVG = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(SVG, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('width', '15');
  icon.setAttribute('height', '15');
  icon.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS(SVG, 'path');
  shape.setAttribute('fill', 'currentColor');
  shape.setAttribute('d', 'M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 0 0-7 0v6A3.5 3.5 0 0 0 12 15Zm6-3.5a1 1 0 1 0-2 0 4 4 0 0 1-8 0 1 1 0 1 0-2 0 6 6 0 0 0 5 5.9V20H9a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-2.6a6 6 0 0 0 5-5.9Z');
  icon.append(shape);
  return icon;
}

const STYLE = `
  :host { all: initial; }
  * { box-sizing: border-box; font: 13px/1.4 system-ui, 'Segoe UI', sans-serif; }
  .mic {
    position: fixed; top: 0; left: 0; width: ${BUTTON}px; height: ${BUTTON}px; display: none;
    align-items: center; justify-content: center; padding: 0; border-radius: 50%;
    border: 1px solid rgba(0, 0, 0, 0.25); background: #fff; color: #444; cursor: pointer;
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25); opacity: 0.75; user-select: none; touch-action: none;
  }
  .mic:hover { opacity: 1; color: #6d28d9; border-color: #6d28d9; }
  .mic[data-phase='starting'] { opacity: 1; background: #f59e0b; border-color: #b45309; color: #fff; }
  .mic[data-phase='recording'] { opacity: 1; background: #dc2626; border-color: #991b1b; color: #fff; animation: pulse 1.1s ease-in-out infinite; }
  .mic[data-phase='finishing'] { opacity: 1; background: #6d28d9; border-color: #4c1d95; color: #fff; }
  @keyframes pulse { 50% { box-shadow: 0 0 0 7px rgba(220, 38, 38, 0.28); } }
  .note, .panel {
    position: fixed; display: none; max-width: 290px; padding: 8px 10px; border-radius: 8px;
    background: #1f2937; color: #fff; box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
  }
  .note { top: 0; left: 0; }
  .note.shown, .panel.shown { display: block; }
  .panel { right: 16px; bottom: 16px; width: 320px; max-width: calc(100vw - 32px); }
  .why { margin-bottom: 6px; color: #d1d5db; }
  textarea { display: block; width: 100%; height: 84px; resize: vertical; padding: 6px; border: 0; border-radius: 4px; background: #fff; color: #111; }
  .row { display: flex; gap: 8px; margin-top: 8px; }
  .note button, .panel button {
    margin-left: 8px; padding: 2px 8px; border: 1px solid #9ca3af; border-radius: 4px;
    background: transparent; color: #fff; cursor: pointer;
  }
  .panel .row button { margin-left: 0; }
`;
