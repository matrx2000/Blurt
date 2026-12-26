/**
 * Firefox: the side panel. It is the host (microphone and speech model) for the browser window it
 * sits in, and shows what Blurt is doing. See host.ts for why it has to be a visible panel.
 */
import { modelById } from '../engine/models.ts';
import { api } from './api.ts';
import { handle, tabGone, warm } from './host.ts';
import type { Answer, Request, ToHost } from './messages.ts';
import { loadSettings } from './settings.ts';

const status = document.getElementById('status') as HTMLParagraphElement;
const text = document.getElementById('text') as HTMLParagraphElement;
const settingsButton = document.getElementById('settings') as HTMLButtonElement;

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
      if (answer.ok) {
        text.hidden = true;
        show('Listening…', 'recording');
      } else {
        show(answer.message, 'problem');
      }
      break;
    case 'stop':
      if (!answer.ok) {
        show(answer.message, 'problem');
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
