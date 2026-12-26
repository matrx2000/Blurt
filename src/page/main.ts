/** The Phase 1 test page: load a model, hold to talk or play WAV files, and read the numbers. */
import { Microphone } from '../audio/capture.ts';
import { resample } from '../audio/resample.ts';
import { trimEnd } from '../audio/silence.ts';
import { readWav } from '../audio/wav.ts';
import { MODELS, modelById } from '../engine/models.ts';
import { SAMPLE_RATE, type ModelId } from '../engine/types.ts';
import { WorkerEngine } from '../worker/client.ts';

/** The target from the brief: release to text for a 5 s phrase. */
const TARGET_MS = 500;
const RELEASE_AFTER_SECONDS = 0.15;
const PIECE_SECONDS = 0.04;
/** If no text has come back by then, something is stuck. */
const GIVE_UP_MS = 20000;

const modelSelect = element<HTMLSelectElement>('model');
const threadSelect = element<HTMLSelectElement>('threads');
const loadButton = element<HTMLButtonElement>('load');
const progress = element<HTMLProgressElement>('progress');
const status = element<HTMLParagraphElement>('status');
const facts = element<HTMLDListElement>('facts');
const holdButton = element<HTMLButtonElement>('hold');
const transcript = element<HTMLDivElement>('transcript');
const wavInput = element<HTMLInputElement>('wav');
const pacedBox = element<HTMLInputElement>('paced');
const trimBox = element<HTMLInputElement>('trim');
const runs = element<HTMLTableElement>('runs').tBodies[0]!;

const microphone = new Microphone();
let engine: WorkerEngine | undefined;
/** idle → opening (waiting for the microphone) → recording → finishing → idle */
let phase: 'idle' | 'opening' | 'recording' | 'finishing' | 'playing' = 'idle';
/** Set when the key is released while the microphone is still opening. */
let releasedEarly = false;

for (const model of MODELS) {
  modelSelect.add(new Option(`${model.label} (${Math.round(model.bytes / 1e6)} MB)`, model.id));
}
const cores = navigator.hardwareConcurrency;
threadSelect.add(new Option(`All (${cores})`, ''));
for (const count of [8, 4, 2, 1]) {
  if (count < cores) threadSelect.add(new Option(String(count), String(count)));
}
showFacts();

loadButton.addEventListener('click', () => void loadModel());
wavInput.addEventListener('change', () => void playFiles());

holdButton.addEventListener('pointerdown', (event) => {
  holdButton.setPointerCapture(event.pointerId);
  void press();
});
holdButton.addEventListener('pointerup', () => void release());
holdButton.addEventListener('pointercancel', () => void release());
holdButton.addEventListener('lostpointercapture', () => void release());
holdButton.addEventListener('keydown', (event) => {
  if (event.code !== 'Space') return;
  event.preventDefault();
  if (!event.repeat) void press(); // a held key repeats; only the first press counts
});
holdButton.addEventListener('keyup', (event) => {
  if (event.code !== 'Space') return;
  event.preventDefault();
  void release();
});
// Recording must never stay on because the release was missed.
window.addEventListener('blur', () => void release());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) void release();
});

// ───────────────────────────── model ─────────────────────────────

async function loadModel(): Promise<void> {
  if (phase !== 'idle') return;
  loadButton.disabled = true;
  holdButton.disabled = true;
  wavInput.disabled = true;
  await engine?.dispose();
  engine = undefined;

  const model = modelById(modelSelect.value);
  const threads = threadSelect.value ? Number(threadSelect.value) : undefined;
  const pacing = Number(new URLSearchParams(location.search).get('interval')) || 0;
  const next = new WorkerEngine(model.id as ModelId, {
    threads,
    // For measurements: ?interval=1.5 in the address changes how often the engine looks while speaking.
    ...(pacing ? { interval: pacing } : {}),
    onPartial: (text) => showText(text, true),
    onError: (message) => say(message, true),
  });
  progress.hidden = false;
  progress.value = 0;
  say(`Loading ${model.label}…`);
  const started = performance.now();
  try {
    await next.load((fraction) => {
      progress.value = fraction;
    });
    engine = next;
    say(`${model.label} is ready.`);
    showFacts(performance.now() - started);
    holdButton.disabled = false;
    wavInput.disabled = false;
    void showBrowserMemory();
  } catch (error) {
    await next.dispose();
    say(`Could not load ${model.label}: ${text(error)}`, true);
    showFacts();
  } finally {
    progress.hidden = true;
    loadButton.disabled = false;
  }
}

// ───────────────────────────── microphone ─────────────────────────────

async function press(): Promise<void> {
  if (!engine || phase !== 'idle') return;
  phase = 'opening';
  releasedEarly = false;
  const pressed = performance.now();
  const current = engine;
  try {
    const rate = await microphone.prepare();
    if (!connected.has(current)) {
      // One line from the audio thread to this worker, not through the page.
      const channel = new MessageChannel();
      microphone.sendTo(channel.port1);
      current.listenTo(channel.port2, rate);
      connected.add(current);
    }
    current.start();
    await microphone.start();
  } catch (error) {
    microphone.stop();
    current.cancel();
    phase = 'idle';
    say(microphoneProblem(error), true);
    return;
  }
  if (releasedEarly) {
    microphone.stop();
    current.cancel();
    phase = 'idle';
    say('Released before the microphone was open; nothing was recorded.');
    return;
  }
  phase = 'recording';
  holdButton.classList.add('recording');
  holdButton.textContent = 'Recording… release to finish';
  showText('', true);
  say(`Microphone open ${Math.round(performance.now() - pressed)} ms after the press.`);
}
const connected = new WeakSet<WorkerEngine>();

async function release(): Promise<void> {
  if (phase === 'opening') {
    releasedEarly = true;
    return;
  }
  if (phase !== 'recording' || !engine) return;
  phase = 'finishing';
  const released = performance.now();
  const current = engine;
  holdButton.classList.remove('recording');
  holdButton.textContent = 'Hold to talk';
  try {
    const waiting = current.final();
    microphone.stop(); // the audio thread sends its last piece and an end mark; the worker answers
    const result = await withTimeout(waiting, GIVE_UP_MS);
    record('Microphone', current, performance.now() - released, result);
  } catch (error) {
    current.cancel();
    say(text(error), true);
  } finally {
    phase = 'idle';
  }
}

// ───────────────────────────── WAV files ─────────────────────────────

async function playFiles(): Promise<void> {
  const files = [...(wavInput.files ?? [])];
  if (!engine || phase !== 'idle' || files.length === 0) return;
  phase = 'playing';
  holdButton.disabled = true;
  const current = engine;
  try {
    for (const file of files) {
      say(`Playing ${file.name}…`);
      const recording = readWav(new Uint8Array(await file.arrayBuffer()));
      let pcm = resample(recording.samples, recording.sampleRate, SAMPLE_RATE);
      if (trimBox.checked) pcm = trimEnd(pcm, SAMPLE_RATE, RELEASE_AFTER_SECONDS);
      showText('', true);
      const { result, waitMs } = await play(current, pcm, pacedBox.checked);
      record(file.name, current, waitMs, result);
    }
    say(`Played ${files.length} file${files.length === 1 ? '' : 's'}.`);
  } catch (error) {
    current.cancel();
    say(text(error), true);
  } finally {
    wavInput.value = '';
    holdButton.disabled = false;
    phase = 'idle';
  }
}

/** Sends a recording to the engine as a microphone would: piece by piece, in step with the clock. */
async function play(target: WorkerEngine, pcm: Float32Array, paced: boolean): Promise<{ result: string; waitMs: number }> {
  const piece = Math.round(SAMPLE_RATE * PIECE_SECONDS);
  target.start();
  const started = performance.now();
  for (let at = 0; at < pcm.length; at += piece) {
    if (paced) {
      const due = started + (at / SAMPLE_RATE) * 1000 + PIECE_SECONDS * 1000;
      const ahead = due - performance.now();
      if (ahead > 0) await sleep(ahead);
    }
    target.pushAudio(pcm.slice(at, at + piece));
  }
  const released = performance.now();
  const result = await withTimeout(target.stop(), GIVE_UP_MS);
  return { result, waitMs: performance.now() - released };
}

// ───────────────────────────── display ─────────────────────────────

function record(source: string, from: WorkerEngine, waitMs: number, result: string): void {
  showText(result || '(nothing recognised)', false);
  const stats = from.last?.stats;
  const row = runs.insertRow(0);
  cell(row, source);
  cell(row, modelById(from.model).label);
  cell(row, stats ? `${stats.audioSeconds.toFixed(1)} s` : '', 'number');
  cell(row, `${Math.round(waitMs)} ms`, waitMs > TARGET_MS ? 'number slow' : 'number');
  cell(row, stats ? `${Math.round(stats.finalPassMs)} ms` : '', 'number');
  cell(row, stats ? String(Math.max(0, stats.passes - 1)) : '', 'number');
  cell(row, stats ? `${Math.round(stats.longestPassMs)} ms` : '', 'number');
  cell(row, result);
  void showBrowserMemory();
}

function showFacts(loadMs?: number): void {
  const info = engine?.info;
  const rows: [string, string][] = [
    ['Shared memory between threads', crossOriginIsolated ? 'allowed (page is cross-origin isolated)' : 'NOT allowed: the engine cannot start'],
    ['Processor threads', info ? `${info.threads} used by the engine, ${cores} reported by the browser` : `${cores} reported by the browser`],
    ['Graphics card (WebGPU)', 'gpu' in navigator ? 'offered by this browser, not used' : 'not offered by this browser, not used'],
  ];
  if (info && loadMs !== undefined) {
    rows.push(['Load time', `${(loadMs / 1000).toFixed(1)} s (reading the files ${(info.filesMs / 1000).toFixed(1)} s, checking them and starting the engine ${(info.engineMs / 1000).toFixed(1)} s)`]);
    rows.push(['Engine memory', megabytes(engine?.last?.engineBytes ?? info.engineBytes)]);
    rows.push(['Memory by the browser', 'measuring…']);
  }
  facts.replaceChildren();
  for (const [name, value] of rows) {
    const term = document.createElement('dt');
    term.textContent = name;
    const detail = document.createElement('dd');
    detail.textContent = value;
    detail.dataset.fact = name;
    facts.append(term, detail);
  }
}

/** Chromium can report the memory of the page and its workers; it answers after its next clean-up. */
async function showBrowserMemory(): Promise<void> {
  const place = () => facts.querySelector<HTMLElement>('[data-fact="Memory by the browser"]');
  const engineFact = facts.querySelector<HTMLElement>('[data-fact="Engine memory"]');
  if (engineFact && engine) engineFact.textContent = megabytes(engine.last?.engineBytes ?? engine.info?.engineBytes);
  const measure = (performance as Performance & { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }> })
    .measureUserAgentSpecificMemory;
  if (!measure || !crossOriginIsolated) {
    const target = place();
    if (target) target.textContent = 'this browser does not report it';
    return;
  }
  try {
    const { bytes } = await measure.call(performance);
    const target = place();
    if (target) target.textContent = `${megabytes(bytes)} (page and workers)`;
  } catch (error) {
    const target = place();
    if (target) target.textContent = `not available (${text(error)})`;
  }
}

function showText(value: string, partial: boolean): void {
  transcript.textContent = value;
  transcript.classList.toggle('partial', partial);
}

function say(message: string, problem = false): void {
  status.textContent = message;
  status.classList.toggle('problem', problem);
}

function microphoneProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'Microphone access was refused. Allow it for this page and try again.';
  if (name === 'NotFoundError') return 'No microphone was found.';
  if (name === 'NotReadableError') return 'The microphone is in use by another program or cannot be opened.';
  return `Microphone problem: ${text(error)}`;
}

// ───────────────────────────── helpers ─────────────────────────────

function cell(row: HTMLTableRowElement, value: string, className = ''): void {
  const created = row.insertCell();
  created.textContent = value;
  created.className = className;
}

function megabytes(bytes: number | undefined): string {
  return bytes === undefined ? 'unknown' : `${Math.round(bytes / 1e6)} MB`;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No answer from the engine after ${ms / 1000} s.`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function text(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`The page has no element "${id}".`);
  return found as T;
}
