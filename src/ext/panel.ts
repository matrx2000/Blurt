/**
 * Firefox: the side panel. It is the host (microphone and speech model) for the browser window it
 * sits in, and shows what Blurt is doing. See host.ts for why it has to be a visible panel.
 */
import { modelById } from '../engine/models.ts';
import { api } from './api.ts';
import { handle, onPartial, tabGone, warm } from './host.ts';
import type { Answer, Request, ToHost, ToPage } from './messages.ts';
import { loadSettings } from './settings.ts';

const status = document.getElementById('status') as HTMLParagraphElement;
const text = document.getElementById('text') as HTMLParagraphElement;
const settingsButton = document.getElementById('settings') as HTMLButtonElement;
const diaryButton = document.getElementById('diary') as HTMLButtonElement;
/** The recording in progress is a diary recording. */
let diary = false;

/** The browser window this panel belongs to. Until it is known the panel answers nothing. */
let mine: number | undefined;

api.runtime.onMessage.addListener((message, _sender, respond) => {
  const envelope = message as Partial<ToHost> & { tabGone?: number };
  if (envelope.to !== 'host') return undefined;
  if (typeof envelope.tabGone === 'number') {
    tabGone(envelope.tabGone);
    return undefined;
  }
  if (!envelope.request || typeof envelope.owner !== 'string' || !envelope.wishes) return undefined;
  // A page in another window is served by that window's own panel.
  if (mine === undefined || envelope.window !== mine) return undefined;
  const request = envelope.request;
  before(request);
  void handle(request, envelope.owner, envelope.wishes).then((answer) => {
    after(request, answer);
    respond(answer);
  });
  return true; // the answer comes later
});

settingsButton.addEventListener('click', () => void api.runtime.openOptionsPage());
diaryButton.addEventListener('click', () => void openDiary());

// Diary recordings: the diary page shows the text while it grows.
onPartial((partial) => {
  const message: ToPage = { to: 'page', partial };
  void api.runtime.sendMessage(message).catch(() => {});
});

/** Brings the diary page to the front and starts a recording there; opens it if it is not open. */
async function openDiary(): Promise<void> {
  let heard = false;
  try {
    heard = Boolean(await api.runtime.sendMessage({ to: 'diary', command: 'record' }));
  } catch {
    // No diary page is open.
  }
  if (!heard) await api.tabs?.create?.({ url: api.runtime.getURL('diary.html#record'), active: true });
}

void start();

async function start(): Promise<void> {
  mine = (await api.windows?.getCurrent())?.id;
  const settings = await loadSettings();
  // Load the model now, so the first dictation does not have to wait for it.
  await warm({ model: settings.model, microphone: settings.microphone });
  show(`Ready (${modelById(settings.model).label}).`, '');
}

function before(request: Request): void {
  if (request.type === 'stop') show('Turning speech into text…', '');
}

function after(request: Request, answer: Answer): void {
  switch (request.type) {
    case 'start':
      diary = answer.ok && request.long === true;
      if (answer.ok) {
        text.hidden = true;
        show(diary ? 'Diary: listening… The text appears on the diary page.' : 'Listening…', 'recording');
      } else {
        show(answer.message, 'problem');
      }
      break;
    case 'stop':
      if (!answer.ok) {
        show(answer.message, 'problem');
      } else if (diary) {
        show('Ready. The diary note is on the diary page.', '');
      } else if (answer.text) {
        show('Ready. Last dictation:', '');
        text.textContent = answer.text;
        text.hidden = false;
      } else {
        show('Ready. Nothing was heard that time.', '');
      }
      break;
    case 'cancel':
      show('Ready. The recording was thrown away.', '');
      break;
    default:
      break;
  }
}

function show(message: string, kind: string): void {
  status.textContent = message;
  status.className = kind ? `status ${kind}` : 'status';
}
