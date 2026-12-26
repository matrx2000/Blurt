/**
 * Firefox: Blurt's microphone button, shown in a frame inside another add-on's page (see
 * embed-protocol.ts). The frame holds the microphone and the speech model itself, like the side
 * panel does, and hands the finished text to the page around it.
 *
 * While the other add-on's side panel is open, Blurt's own side panel is not (Firefox shows one per
 * window). So this frame also takes over the side panel's job for its browser window: dictation on
 * web pages keeps working.
 *
 * The model is loaded at the first press, not when the frame appears: the other add-on's panel is
 * opened for many things, and the model takes several hundred megabytes of memory.
 */
import { api } from './api.ts';
import type { FromWidget, ToWidget, WidgetPhase } from './embed-protocol.ts';
import { handle } from './host.ts';
import { describe, matches, releases } from './hotkey.ts';
import { failure, type Answer, type Request, type Wishes } from './messages.ts';
import { DEFAULTS, loadSettings, watchSettings, type Settings } from './settings.ts';
import { serveWindowByPort } from './window-host.ts';

/** Who is recording, as the host sees it. */
const OWNER = 'embed';
/** A press shorter than this is a tap: it switches recording on until the next press. */
const TAP_MS = 400;
/** A recording that runs longer than this ends by itself. */
const MAX_RECORDING_MS = 120000;

const NOT_ALLOWED = 'The add-on around this button has not been allowed the microphone yet.';
const NOT_KEPT = 'Firefox did not keep the microphone permission. Reload this panel, press the microphone button again and leave "Remember this decision" ticked.';

const button = document.getElementById('mic') as HTMLButtonElement;
/** The browser window the page around the frame sits in, as that page told us. */
const windowId = Number(new URLSearchParams(location.search).get('window') ?? NaN);

let settings: Settings = DEFAULTS;
let phase: WidgetPhase = 'idle';
let pressedAt = 0;
/** Recording runs as a toggle: the next press ends it. */
let latched = false;
/** The release came while the microphone was still opening. */
let endWhenOpen = false;
let limit: ReturnType<typeof setTimeout> | undefined;

// The button must not take the cursor out of the other page's text box.
button.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  button.setPointerCapture(event.pointerId);
  down();
});
button.addEventListener('mousedown', (event) => event.preventDefault());
button.addEventListener('pointerup', () => up());
button.addEventListener('pointercancel', () => up());
// With the keyboard: Enter or Space on the button starts, the same again stops.
button.addEventListener('click', (event) => {
  if (event.detail !== 0) return; // a mouse click; the pointer events above did the work
  if (phase === 'idle') {
    void begin(true);
  } else if (phase === 'recording') {
    void finish();
  }
});

window.addEventListener('message', (event) => {
  if (event.source !== window.parent || window.parent === window) return;
  const message = event.data as Partial<ToWidget> | null;
  switch (message?.blurt) {
    case 'down':
      down();
      break;
    case 'up':
      up();
      break;
    case 'end':
      endNow();
      break;
    case 'cancel':
      cancel();
      break;
    case 'allowed':
      void allowed();
      break;
    case 'settings':
      void api.runtime.sendMessage({ to: 'background', request: { type: 'open-settings' } }).catch(() => {});
      break;
    default:
      break;
  }
});

// The dictation key, for when the keyboard's focus is on the button itself.
window.addEventListener('keydown', (event) => {
  if (matches(event, settings.dictateKey)) {
    event.preventDefault();
    if (!event.repeat) down();
  } else if (event.code === 'Escape') {
    cancel();
  }
});
window.addEventListener('keyup', (event) => {
  if (releases(event, settings.dictateKey)) up();
});

// Recording must never stay on because the frame went away.
window.addEventListener('pagehide', () => cancel());

// Dictation on web pages in this window goes through this frame while it is open.
if (Number.isInteger(windowId)) {
  serveWindowByPort({
    window: () => windowId,
    async refuse(request: Request): Promise<Answer | undefined> {
      if (request.type !== 'start' && request.type !== 'check-microphone') return undefined;
      if (await microphoneAllowed()) return undefined;
      tell({ blurt: 'problem', problem: 'mic-permission', message: NOT_ALLOWED });
      return failure('mic-denied', 'The side panel that is open in this window has not been allowed the microphone yet. Press the microphone button in that panel once, then try again.');
    },
  });
}

void loadSettings().then(use);
watchSettings(use);
show();

function use(next: Settings): void {
  settings = next;
  const key = settings.dictateKey === null ? '' : ` (${describe(settings.dictateKey)})`;
  button.title = `Blurt: ${settings.press === 'toggle' ? 'click to start and to stop' : settings.press === 'hold' ? 'hold to talk' : 'hold to talk, or click to start and stop'}${key}`;
  tell({ blurt: 'ready', key: settings.dictateKey, press: settings.press, buttons: settings.buttons });
}

function wishes(): Wishes {
  return { model: settings.model, microphone: settings.microphone, words: settings.words };
}

// ───────────────────────────── pressing and releasing ─────────────────────────────

function down(): void {
  if (phase === 'idle') {
    void begin(false);
  } else if (phase === 'recording' && latched) {
    void finish();
  }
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
  if (phase === 'recording') void finish();
  else if (phase === 'starting') endWhenOpen = true;
}

async function begin(toggle: boolean): Promise<void> {
  phase = 'starting';
  pressedAt = performance.now();
  latched = toggle || settings.press === 'toggle';
  endWhenOpen = false;
  show();

  // Asking for the microphone without the permission would wait for ever: Firefox shows no question
  // for a frame.
  const answer = (await microphoneAllowed()) ? await handle({ type: 'start' }, OWNER, wishes()) : undefined;
  if (phase !== 'starting') {
    // Cancelled while the microphone was opening: make sure it really is off.
    if (answer?.ok) void handle({ type: 'cancel' }, OWNER, wishes());
    return;
  }
  if (!answer?.ok) {
    phase = 'idle';
    show();
    if (answer) tell({ blurt: 'problem', problem: answer.problem, message: answer.message });
    else tell({ blurt: 'problem', problem: 'mic-permission', message: NOT_ALLOWED });
    return;
  }
  phase = 'recording';
  limit = setTimeout(() => void finish(), MAX_RECORDING_MS);
  show();
  if (endWhenOpen) void finish();
}

async function finish(): Promise<void> {
  if (phase !== 'recording') return;
  phase = 'finishing';
  clearTimeout(limit);
  show();
  const answer = await handle({ type: 'stop' }, OWNER, wishes());
  const text = answer.ok ? (answer.text ?? '').trim() : '';
  // The words go out before "idle": until then the page around the frame keeps the text box they
  // belong to.
  if (!answer.ok) tell({ blurt: 'problem', problem: answer.problem, message: answer.message });
  else if (text === '') tell({ blurt: 'problem', problem: 'empty', message: 'Nothing was heard.' });
  else tell({ blurt: 'text', text });
  phase = 'idle';
  show();
}

/** Throws the recording away. */
function cancel(): void {
  if (phase !== 'starting' && phase !== 'recording') return;
  const recording = phase === 'recording';
  phase = 'idle';
  clearTimeout(limit);
  show();
  if (recording) void handle({ type: 'cancel' }, OWNER, wishes());
  // While starting, begin() sees the change and switches the microphone off itself.
}

/** The page around the frame says the user has just allowed it the microphone. */
async function allowed(): Promise<void> {
  if (!(await microphoneAllowed())) tell({ blurt: 'problem', problem: 'mic-not-kept', message: NOT_KEPT });
}

/**
 * True when the browser would open the microphone for this frame without asking. That depends on
 * the add-on around the frame, not on Blurt.
 */
async function microphoneAllowed(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return status.state === 'granted';
  } catch {
    return true; // this browser cannot say; trying will tell
  }
}

function show(): void {
  button.dataset['phase'] = phase;
  button.setAttribute('aria-pressed', String(phase === 'recording'));
  tell({ blurt: 'phase', phase });
}

function tell(message: FromWidget): void {
  // Only the add-ons named in the manifest can have this page in a frame, so only they can hear this.
  if (window.parent !== window) window.parent.postMessage(message, '*');
}
