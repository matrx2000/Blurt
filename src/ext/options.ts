/** The settings page; it is also what opens after installing, with the three setup steps on top. */
import { MODELS } from '../engine/models.ts';
import type { ModelId, ModelInfo } from '../engine/types.ts';
import { MAX_WORDS, readWords, takesWords } from '../engine/words.ts';
import { api } from './api.ts';
import './content.ts'; // so that the "Try it" box behaves like a text field on any website
import { describe, fromEvent, matches, objection, type Hotkey } from './hotkey.ts';
import type { Answer, Request } from './messages.ts';
import { isStored, remove, store } from './model-store.ts';
import { loadRuns, loadSettings, saveSettings, watchSettings, type PressStyle, type Settings } from './settings.ts';

const TARGET_MS = 500;
type KeyName = 'dictateKey' | 'buttonsKey';

const blocker = element<HTMLParagraphElement>('blocker');
const micState = element<HTMLParagraphElement>('mic-state');
const micAllow = element<HTMLButtonElement>('mic-allow');
const micDevice = element<HTMLSelectElement>('mic-device');
const models = element<HTMLDivElement>('models');
const progress = element<HTMLProgressElement>('progress');
const modelState = element<HTMLParagraphElement>('model-state');
const buttons = element<HTMLInputElement>('buttons');
const press = element<HTMLSelectElement>('press');
const keyState = element<HTMLParagraphElement>('key-state');
const offSites = element<HTMLTextAreaElement>('off-sites');
const words = element<HTMLTextAreaElement>('words');
const wordsState = element<HTMLParagraphElement>('words-state');
const runs = element<HTMLTableElement>('runs').tBodies[0]!;

let settings: Settings = await loadSettings();
/** The hotkey being re-recorded right now, if any. */
let recordingKey: KeyName | null = null;
let downloading = false;

watchSettings((next) => {
  settings = next;
  showSettings();
});
api.storage.onChanged.addListener((changes) => {
  if (changes['runs']) void showRuns();
});

showSettings();
void showModels();
void showRuns();
void showMicrophone(false);
void checkSupport();

// ───────────────────────────── microphone ─────────────────────────────

micAllow.addEventListener('click', () => void showMicrophone(true));
micDevice.addEventListener('change', () => void saveSettings({ microphone: micDevice.value }));

/** True when the browser has the microphone permission on record for this extension (not just for this tab). */
async function microphoneRemembered(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state === 'granted';
  } catch {
    // This browser does not answer the question; only asking for the microphone will tell.
    return false;
  }
}

async function showMicrophone(request: boolean): Promise<void> {
  let allowed = await microphoneRemembered();
  if (!allowed && request) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of stream.getTracks()) track.stop();
      // Recording happens in a hidden page of the extension, not in this tab. Chrome and Edge keep
      // the permission for the whole extension. Firefox, unless told to remember, gives it to this
      // tab only, and the hidden page cannot ask. So: is it on record, or can the hidden page open
      // the microphone?
      allowed = (await microphoneRemembered()) || (await ask({ type: 'check-microphone' })).ok;
      if (!allowed) {
        state(
          micState,
          'The browser allowed the microphone for this tab only, but Blurt records from another part of the add-on. Reload this page (F5), press the button again, and leave "Remember this decision" ticked in the browser\'s question when you allow.',
          'problem',
        );
        return;
      }
    } catch (error) {
      const name = error instanceof DOMException ? error.name : '';
      state(micState, name === 'NotFoundError' ? 'No microphone was found on this computer.' : 'The microphone was not allowed. Use the browser\'s site settings for this page to allow it, then press the button again.', 'problem');
      return;
    }
  }
  micAllow.hidden = allowed;
  if (!allowed) {
    state(micState, 'Blurt may not use the microphone yet.', '');
    return;
  }
  state(micState, 'The microphone is allowed. It is only open while you dictate.', 'good');
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput' && device.deviceId !== 'default' && device.deviceId !== 'communications');
  micDevice.length = 1;
  for (const device of devices) micDevice.add(new Option(device.label || 'Microphone', device.deviceId));
  micDevice.value = devices.some((device) => device.deviceId === settings.microphone) ? settings.microphone : '';
}

// ───────────────────────────── models ─────────────────────────────

async function showModels(): Promise<void> {
  const rows: HTMLElement[] = [];
  for (const model of MODELS) {
    const stored = await isStored(model);
    const row = document.createElement('div');
    row.className = 'model';

    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'model';
    radio.checked = settings.model === model.id;
    radio.addEventListener('change', () => void choose(model));
    const name = document.createElement('span');
    name.textContent = model.label;
    const detail = document.createElement('small');
    detail.textContent = `${Math.round(model.bytes / 1e6)} MB · ${NOTES[model.id]} · ${stored ? 'on this computer' : 'not downloaded'}`;
    label.append(radio, name, detail);

    const action = document.createElement('button');
    action.type = 'button';
    action.disabled = downloading;
    if (stored) {
      action.textContent = 'Delete';
      action.addEventListener('click', () => void erase(model));
    } else {
      action.textContent = 'Download';
      action.className = 'main';
      action.addEventListener('click', () => void download(model));
    }
    row.append(label, action);
    rows.push(row);
  }
  models.replaceChildren(...rows);
}

const NOTES: Record<ModelId, string> = {
  'small-streaming': 'quick on most computers',
  'medium-streaming': 'most accurate, needs a fast processor',
  base: 'older model, for comparison',
};

async function choose(model: ModelInfo): Promise<void> {
  await saveSettings({ model: model.id });
  await ask({ type: 'reload' });
  if (await isStored(model)) {
    state(modelState, `${model.label} is selected.`, 'good');
    void ask({ type: 'status' }); // wakes the host, which loads the model ahead of the first press
  } else {
    state(modelState, `${model.label} is selected but not downloaded yet.`, 'problem');
  }
}

async function download(model: ModelInfo): Promise<void> {
  downloading = true;
  progress.hidden = false;
  progress.value = 0;
  state(modelState, `Downloading ${model.label}…`, '');
  await showModels();
  try {
    await store(model, (fraction) => {
      progress.value = fraction;
    });
    state(modelState, `${model.label} is downloaded and verified.`, 'good');
    if (settings.model === model.id) {
      await ask({ type: 'reload' });
      void ask({ type: 'status' });
    }
  } catch (error) {
    state(modelState, `${error instanceof Error ? error.message : String(error)} Press Download to continue where it stopped.`, 'problem');
  } finally {
    downloading = false;
    progress.hidden = true;
    await showModels();
  }
}

async function erase(model: ModelInfo): Promise<void> {
  if (settings.model === model.id) await ask({ type: 'reload' });
  await remove(model);
  state(modelState, `${model.label} was deleted from this computer.`, '');
  await showModels();
}

/** Tells what is special about this browser (Firefox), and whether its side panel is open. */
async function checkSupport(): Promise<void> {
  const answer = await ask({ type: 'status' });
  if (!answer.ok && answer.problem === 'no-panel') {
    blocker.hidden = false;
    blocker.className = 'problem';
    blocker.textContent = "Blurt's side panel is closed in this window. In Firefox it must be open while you dictate, because Firefox lets an add-on use the microphone only from a panel you can see. Click the Blurt icon in the toolbar to open it.";
    // Look again shortly: the notice should go once the panel is open.
    setTimeout(() => void checkSupport(), 2000);
  } else if (answer.ok && answer.status && !answer.status.threads) {
    blocker.hidden = false;
    blocker.className = 'note';
    blocker.textContent = "Two things are different in Firefox. Blurt's side panel must stay open in the window you dictate in (the Blurt icon in the toolbar shows and hides it). And the speech engine can use only one processor thread here, so the text takes longer to appear after you stop speaking; the Base model is the quickest one in this browser.";
  }
}

// ───────────────────────────── buttons, keys, sites ─────────────────────────────

buttons.addEventListener('change', () => void saveSettings({ buttons: buttons.checked }));
press.addEventListener('change', () => void saveSettings({ press: press.value as PressStyle }));
offSites.addEventListener('change', () => {
  const sites = offSites.value.split(/\s+/).map((site) => site.trim()).filter((site) => site !== '');
  void saveSettings({ offSites: sites });
});

for (const control of document.querySelectorAll<HTMLButtonElement>('button[data-key]')) {
  control.addEventListener('click', () => {
    recordingKey = control.dataset['key'] as KeyName;
    pauseHotkeys(true);
    state(keyState, 'Press the key or combination you want. Esc keeps the old one.', '');
  });
}
for (const control of document.querySelectorAll<HTMLButtonElement>('button[data-clear]')) {
  control.addEventListener('click', () => {
    void saveSettings({ [control.dataset['clear'] as KeyName]: null });
    state(keyState, 'Removed.', '');
  });
}

window.addEventListener('keydown', (event) => {
  if (recordingKey === null) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.code === 'Escape') {
    stopRecordingKey('Kept as it was.', '');
    return;
  }
  const key = fromEvent(event);
  if (key === null) return; // only modifiers so far
  const other: Hotkey | null = recordingKey === 'dictateKey' ? settings.buttonsKey : settings.dictateKey;
  const reason = objection(key) ?? (matches(event, other) ? 'The other hotkey already uses this combination.' : null);
  if (reason !== null) {
    state(keyState, `${describe(key)}: ${reason} Press another one, or Esc.`, 'problem');
    return;
  }
  void saveSettings({ [recordingKey]: key });
  stopRecordingKey(`Set to ${describe(key)}.`, 'good');
}, true);

function stopRecordingKey(message: string, kind: string): void {
  recordingKey = null;
  state(keyState, message, kind);
  // A moment later, so that releasing the keys just pressed does not count as a dictation.
  setTimeout(() => pauseHotkeys(false), 300);
}

words.addEventListener('change', () => {
  // Tidied on the way in: nothing twice, no empty lines; the box then shows what was kept.
  const list = readWords(words.value);
  words.value = list.join('\n');
  void saveSettings({ words: list });
});

/** Says how many words are kept, and when the chosen model cannot use them. */
function showWords(): void {
  if (document.activeElement !== words) words.value = settings.words.join('\n');
  const count = settings.words.length;
  if (count > 0 && !takesWords(settings.model)) {
    state(wordsState, 'The Base model cannot use this list. Choose a Streaming model above to have these words preferred.', 'problem');
  } else if (count === 0) {
    state(wordsState, '', '');
  } else {
    state(wordsState, `${count} ${count === 1 ? 'word is' : 'words are'} preferred from your next dictation on${count === MAX_WORDS ? ' (the list is full)' : ''}.`, 'good');
  }
}

/** Tells the page script on this page to ignore keys while a hotkey is being chosen. */
function pauseHotkeys(paused: boolean): void {
  (window as unknown as { blurtPaused?: boolean }).blurtPaused = paused;
}

function showSettings(): void {
  buttons.checked = settings.buttons;
  press.value = settings.press;
  if (document.activeElement !== offSites) offSites.value = settings.offSites.join('\n');
  showWords();
  element('key-dictate').textContent = describe(settings.dictateKey);
  element('key-buttons').textContent = describe(settings.buttonsKey);
  element('try-key').textContent = describe(settings.dictateKey);
  void showModels();
}

// ───────────────────────────── last dictations ─────────────────────────────

async function showRuns(): Promise<void> {
  const list = await loadRuns();
  runs.replaceChildren();
  for (const run of list) {
    const row = runs.insertRow();
    cell(row, new Date(run.at).toLocaleTimeString());
    cell(row, run.site || 'this page');
    cell(row, `${run.audioSeconds.toFixed(1)} s`);
    cell(row, `${Math.round(run.releaseToTextMs)} ms`, run.releaseToTextMs > TARGET_MS ? 'slow' : '');
    cell(row, `${Math.round(run.engineMs)} ms`);
    cell(row, `${Math.round(run.openedMs)} ms`);
    cell(row, run.inserted ? 'yes' : 'no, offered for copying');
  }
  if (list.length === 0) cell(runs.insertRow(), 'Nothing dictated yet.').colSpan = 7;
}

// ───────────────────────────── helpers ─────────────────────────────

async function ask(request: Request): Promise<Answer> {
  try {
    return ((await api.runtime.sendMessage({ to: 'background', request })) as Answer | undefined) ?? { ok: false, problem: 'failed', message: 'The extension did not answer.' };
  } catch (error) {
    return { ok: false, problem: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}

function state(target: HTMLElement, message: string, kind: string): void {
  target.textContent = message;
  target.className = `state ${kind}`;
}

function cell(row: HTMLTableRowElement, value: string, className = ''): HTMLTableCellElement {
  const created = row.insertCell();
  created.textContent = value;
  created.className = className;
  return created;
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no element "${id}".`);
  return found as T;
}
