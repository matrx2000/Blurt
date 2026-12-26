/**
 * The host: the one place that holds the microphone, the audio pipeline and the speech model. In
 * Chrome it lives in a hidden "offscreen" page. Firefox has no such page and lets an add-on open the
 * microphone only from something visible, so there it lives in the side panel (panel.ts). The model
 * stays loaded between dictations.
 *
 * It keeps the only state that matters (who is recording); the background script keeps none.
 */
import { Microphone } from '../audio/capture.ts';
import { modelById } from '../engine/models.ts';
import { WorkerEngine } from '../worker/client.ts';
import { failure, type Answer, type Request, type Wishes } from './messages.ts';
import { MODEL_CACHE, isStored } from './model-store.ts';

/** If the engine has not answered by then, give up rather than leave the page waiting. */
const GIVE_UP_MS = 30000;

const microphone = new Microphone();
let engine: WorkerEngine | undefined;
/** Settles when the current engine's model is loaded (true) or could not be loaded (false). */
let loaded: Promise<boolean> = Promise.resolve(false);
let loadProblem = '';
/** Engines that already have their line from the audio thread. */
const wired = new WeakSet<WorkerEngine>();
/** Tab and frame that is recording now, or null. */
let owner: string | null = null;
let opening = false;
/** The recording in progress is a diary recording. */
let long = false;
let partialListener: ((text: string) => void) | undefined;

/** Diary recordings: called with the text so far, each time it grows. */
export function onPartial(listener: (text: string) => void): void {
  partialListener = listener;
}

export async function handle(request: Request, from: string, wishes: Wishes): Promise<Answer> {
  try {
    switch (request.type) {
      case 'start':
        return await start(from, wishes, request.long === true);
      case 'stop':
        return await stop(from);
      case 'cancel':
        if (owner === from) abandon();
        return { ok: true };
      case 'reload':
        abandon();
        await engine?.dispose();
        engine = undefined;
        return { ok: true };
      case 'check-microphone':
        return owner !== null ? { ok: true } : await checkMicrophone();
      case 'status':
        void warm(wishes);
        return { ok: true, status: { threads: crossOriginIsolated, loaded: engine?.info ? engine.model : null, recording: owner !== null } };
      default:
        return failure('failed', 'Unknown request.');
    }
  } catch (error) {
    if (owner === from) abandon();
    return failure('failed', error instanceof Error ? error.message : String(error));
  }
}

/** Loads the chosen model ahead of the first press, if it is downloaded and can run here. */
export async function warm(wishes: Wishes): Promise<void> {
  if (owner !== null || opening) return;
  if (await isStored(modelById(wishes.model))) engineFor(wishes.model).setWords(wishes.words ?? []);
}

/** Called when a tab closes: a recording it owned must not stay on. */
export function tabGone(tabId: number): void {
  if (owner?.startsWith(`${tabId}:`)) abandon();
}

async function start(from: string, wishes: Wishes, diary: boolean): Promise<Answer> {
  if (owner !== null || opening) {
    if (owner === from) return { ok: true, openedMs: 0 };
    return failure('busy', 'Another tab is dictating right now.');
  }
  opening = true;
  const pressed = performance.now();
  try {
    const model = modelById(wishes.model);
    if (!(await isStored(model))) {
      return failure('no-model', `The speech model (${model.label}) has not been downloaded yet.`);
    }
    // Normally the model is loaded already. If not (first press after the browser started), it
    // loads now while the microphone is already open; the worker keeps the speech until it is ready.
    const current = engineFor(wishes.model);
    const rate = await microphone.prepare();
    if (!wired.has(current)) {
      const channel = new MessageChannel();
      microphone.sendTo(channel.port1);
      current.listenTo(channel.port2, rate);
      wired.add(current);
    }
    // Before the recording begins: the list holds from the next recording on.
    current.setWords(wishes.words ?? []);
    current.start(diary);
    try {
      await microphone.start(wishes.microphone);
    } catch (error) {
      current.cancel();
      return microphoneProblem(error);
    }
    owner = from;
    long = diary;
    return { ok: true, openedMs: performance.now() - pressed };
  } finally {
    opening = false;
  }
}

async function stop(from: string): Promise<Answer> {
  if (owner !== from || !engine) return failure('failed', 'Nothing is being recorded for this page.');
  const current = engine;
  const waiting = current.final();
  microphone.stop(); // the audio thread sends its last piece and an end mark; the worker answers
  owner = null;
  if (!(await loaded)) return failure('failed', `The speech model could not be loaded: ${loadProblem}`);
  const text = await withTimeout(waiting, GIVE_UP_MS);
  return current.last ? { ok: true, text, stats: current.last.stats } : { ok: true, text };
}

function abandon(): void {
  microphone.stop();
  engine?.cancel();
  owner = null;
}

/** The engine for this model. A new one starts loading at once; `loaded` tells when it is ready. */
function engineFor(model: WorkerEngine['model']): WorkerEngine {
  if (engine?.model === model) return engine;
  void engine?.dispose();
  const next = new WorkerEngine(model, {
    source: { kind: 'cache', name: MODEL_CACHE },
    onPartial: (text) => {
      if (owner !== null && long) partialListener?.(text);
    },
  });
  engine = next;
  loaded = next.load(() => {}).then(
    () => true,
    (error: unknown) => {
      loadProblem = error instanceof Error ? error.message : String(error);
      if (engine === next) engine = undefined;
      void next.dispose();
      return false;
    },
  );
  return next;
}

/** Opens the microphone for a moment, from this page, to see whether the browser lets it. */
async function checkMicrophone(): Promise<Answer> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    for (const track of stream.getTracks()) track.stop();
    return { ok: true };
  } catch (error) {
    return microphoneProblem(error);
  }
}

function microphoneProblem(error: unknown): Answer {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return failure('mic-denied', 'The microphone is not allowed for this extension yet. Open the settings and allow it.');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return failure('mic-missing', 'No microphone was found (or the chosen one is not connected).');
  }
  if (name === 'NotReadableError' || name === 'AbortError') {
    return failure('mic-busy', 'The microphone cannot be opened; another program may be using it.');
  }
  return failure('failed', `Microphone problem: ${error instanceof Error ? error.message : String(error)}`);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The speech engine did not answer within ${ms / 1000} s.`)), ms);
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
