/**
 * The diary page: talk for as long as you like, get the words as notes, download them as markdown.
 *
 * Notes are kept in this tab's memory only. Nothing is stored in the browser and nothing is sent
 * anywhere; what is not downloaded is gone when the tab closes, and the page warns before that.
 */
import { api } from './api.ts';
import { allFileName, allToMarkdown, append, clock, fileName, matches, newNote, stamp, toMarkdown, unsaved, wordCount, type Note } from './diary-notes.ts';
import type { Answer, Request, ToPage } from './messages.ts';

function element<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const warning = element<HTMLParagraphElement>('warning');
const list = element<HTMLUListElement>('list');
const empty = element<HTMLParagraphElement>('empty');
const search = element<HTMLInputElement>('search');
const title = element<HTMLInputElement>('title');
const text = element<HTMLTextAreaElement>('text');
const recordButton = element<HTMLButtonElement>('record');
const timer = element<HTMLSpanElement>('timer');
const state = element<HTMLParagraphElement>('state');
const live = element<HTMLParagraphElement>('live');
const info = element<HTMLParagraphElement>('info');
const downloadButton = element<HTMLButtonElement>('download');
const deleteButton = element<HTMLButtonElement>('delete');
const downloadAllButton = element<HTMLButtonElement>('download-all');

const notes: Note[] = [];
let current: Note | undefined;
/** The recording in progress: which note it belongs to, when it began, and the text so far. */
let recording: { note: Note; started: number; partial: string; ticking: number } | undefined;
/** Between pressing the button and the answer, in either direction. */
let busy = false;
let counter = 0;

// ───────────────────────────── notes ─────────────────────────────

function create(): Note {
  const note = newNote(Date.now(), `n${++counter}`);
  notes.unshift(note);
  select(note);
  return note;
}

function select(note: Note | undefined): void {
  current = note;
  title.value = note?.title ?? '';
  text.value = note?.text ?? '';
  render();
}

function changed(note: Note): void {
  note.updated = Date.now();
  note.saved = false;
  render();
}

function render(): void {
  const shown = notes.filter((note) => matches(note, search.value));
  list.replaceChildren(
    ...shown.map((note) => {
      const item = document.createElement('li');
      if (note === current) item.className = 'current';
      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = note.title.trim() || 'Untitled';
      const meta = document.createElement('div');
      meta.className = 'meta';
      if (recording?.note === note) meta.append(dot('dot rec', 'Recording'));
      else if (!note.saved && note.text.trim().length > 0) meta.append(dot('dot', 'Not downloaded'));
      meta.append(`${stamp(note.created)} · ${wordCount(note.text)} words`);
      item.append(name, meta);
      item.addEventListener('click', () => select(note));
      return item;
    }),
  );
  empty.hidden = notes.length > 0;

  const has = current !== undefined;
  title.disabled = !has;
  text.disabled = !has;
  deleteButton.disabled = !has || recording?.note === current;
  downloadButton.disabled = !has || current!.text.trim().length === 0;
  downloadAllButton.disabled = !notes.some((note) => note.text.trim().length > 0);
  info.textContent = current
    ? `${wordCount(current.text)} words · started ${stamp(current.created)}${current.text.trim().length === 0 ? '' : current.saved ? ' · downloaded' : ' · not downloaded yet'}`
    : '';

  const open = unsaved(notes);
  warning.hidden = open.length === 0;
  warning.textContent =
    open.length === 0
      ? ''
      : `${open.length === 1 ? '1 note is' : `${open.length} notes are`} not downloaded yet. ${open.length === 1 ? 'It is' : 'They are'} gone when this tab closes: use “Download .md” or “Download all”.`;
  document.title = `${open.length > 0 ? `(${open.length}) ` : ''}Blurt Diary`;
}

function dot(className: string, label: string): HTMLSpanElement {
  const mark = document.createElement('span');
  mark.className = className;
  mark.title = label;
  return mark;
}

title.addEventListener('input', () => {
  if (!current) return;
  current.title = title.value;
  changed(current);
});
text.addEventListener('input', () => {
  if (!current) return;
  current.text = text.value;
  changed(current);
});
search.addEventListener('input', render);
element<HTMLButtonElement>('new').addEventListener('click', () => {
  create();
  title.select();
});

deleteButton.addEventListener('click', () => {
  if (!current || recording?.note === current) return;
  const lost = !current.saved && current.text.trim().length > 0;
  if (lost && !confirm('This note was not downloaded. Delete it anyway?')) return;
  notes.splice(notes.indexOf(current), 1);
  select(notes[0]);
});

// ───────────────────────────── downloading ─────────────────────────────

function download(name: string, content: string): void {
  const address = URL.createObjectURL(new Blob([content], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), 30000);
}

function downloadCurrent(): void {
  if (!current || current.text.trim().length === 0) return;
  download(fileName(current), toMarkdown(current));
  // The browser does not tell a page whether the file was really written (a save box can be
  // cancelled), so this is "handed to the browser", which is as much as a page can know.
  current.saved = true;
  render();
}

downloadButton.addEventListener('click', downloadCurrent);
downloadAllButton.addEventListener('click', () => {
  const filled = notes.filter((note) => note.text.trim().length > 0);
  if (filled.length === 0) return;
  download(allFileName(Date.now()), allToMarkdown(filled));
  for (const note of filled) note.saved = true;
  render();
});
window.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyS') {
    event.preventDefault();
    downloadCurrent();
  }
});

// The browser shows its own "leave this page?" box; a page may not word it itself. Browsers only
// show it for a page that was clicked or typed in at least once.
window.addEventListener('beforeunload', (event) => {
  if (unsaved(notes).length === 0 && !recording) return;
  event.preventDefault();
  event.returnValue = '';
});
window.addEventListener('pagehide', () => {
  if (recording) void ask({ type: 'cancel' });
});

// ───────────────────────────── recording ─────────────────────────────

recordButton.addEventListener('click', () => void (recording ? stopRecording() : startRecording()));

async function startRecording(): Promise<void> {
  if (recording || busy) return;
  busy = true;
  say('Opening the microphone…');
  const answer = await ask({ type: 'start', long: true });
  busy = false;
  if (!answer.ok) {
    say(answer.message, true, ['no-model', 'mic-denied', 'mic-missing'].includes(answer.problem));
    return;
  }
  const note = current ?? create();
  recording = {
    note,
    started: Date.now(),
    partial: '',
    ticking: window.setInterval(() => {
      if (recording) timer.textContent = clock(Date.now() - recording.started);
    }, 500),
  };
  recordButton.textContent = 'Stop recording';
  recordButton.className = 'recording';
  timer.textContent = clock(0);
  live.textContent = '';
  live.hidden = false;
  say('Recording. Talk; pauses become paragraphs. The text is added to the note when you stop.');
  render();
}

async function stopRecording(): Promise<void> {
  if (!recording || busy) return;
  busy = true;
  const finished = recording;
  window.clearInterval(finished.ticking);
  recordButton.disabled = true;
  say('Finishing the text…');
  const answer = await ask({ type: 'stop' });
  busy = false;
  recording = undefined;
  recordButton.disabled = false;
  recordButton.textContent = 'Start recording';
  recordButton.className = 'primary';
  timer.textContent = '';
  live.hidden = true;
  // If the last step failed, what was heard up to then is still kept.
  const spoken = answer.ok ? (answer.text ?? '') : finished.partial;
  if (spoken.trim().length > 0) {
    finished.note.text = append(finished.note.text, spoken);
    changed(finished.note);
    if (current === finished.note) {
      text.value = finished.note.text;
      text.scrollTop = text.scrollHeight;
    }
  }
  if (!answer.ok) say(`${answer.message} What was heard up to then was kept.`, true);
  else if (spoken.trim().length === 0) say('Nothing was heard.');
  else say(`Added ${wordCount(spoken)} words. Download the note to keep it.`);
  render();
}

api.runtime.onMessage.addListener((message, _sender, respond) => {
  const envelope = message as Partial<ToPage> & { command?: string };
  if (envelope.to === 'page' && typeof envelope.partial === 'string' && recording) {
    recording.partial = envelope.partial;
    const follow = live.scrollTop + live.clientHeight >= live.scrollHeight - 30;
    live.textContent = envelope.partial;
    if (follow) live.scrollTop = live.scrollHeight;
  } else if ((envelope as { to?: string }).to === 'diary' && envelope.command === 'record') {
    // The side panel's Diary button: come to the front and start.
    respond({ ok: true });
    void comeForward();
    void startRecording();
  }
  return undefined;
});

async function comeForward(): Promise<void> {
  try {
    const tab = await api.tabs?.getCurrent?.();
    if (tab?.id !== undefined) await api.tabs?.update?.(tab.id, { active: true });
  } catch {
    // Staying in the background is no harm.
  }
}

// ───────────────────────────── helpers ─────────────────────────────

async function ask(request: Request): Promise<Answer> {
  try {
    return ((await api.runtime.sendMessage({ to: 'background', request })) as Answer | undefined) ?? { ok: false, problem: 'failed', message: 'The extension did not answer.' };
  } catch (error) {
    return { ok: false, problem: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}

function say(message: string, problem = false, settings = false): void {
  state.textContent = message;
  state.className = problem ? 'state problem' : 'state';
  if (settings) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Open settings';
    button.addEventListener('click', () => void api.runtime.openOptionsPage());
    state.append(button);
  }
}

render();
// Opened by the side panel's Diary button: start right away.
if (location.hash === '#record') {
  history.replaceState(null, '', location.pathname);
  void startRecording();
}
