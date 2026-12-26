/**
 * The speech worker: holds the model and does all recognition, off the page's own thread, so the page
 * never freezes while the engine works.
 */
import { Resampler } from '../audio/resample.ts';
import { modelById } from '../engine/models.ts';
import { loadMoonshineModule } from '@moonshine-ai/moonshine-wasm';
import { MoonshineEngine } from '../engine/moonshine.ts';
import { SAMPLE_RATE, type ModelFile, type ModelInfo } from '../engine/types.ts';
import type { FromCapture, FromWorker, ModelSource, ToWorker } from './protocol.ts';

interface WorkerScope {
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
  postMessage(message: FromWorker): void;
  readonly navigator: { hardwareConcurrency: number };
  readonly crossOriginIsolated: boolean;
}
const scope = self as unknown as WorkerScope;

/** Seconds between looks for the Base model when the engine has one thread only. */
const ALONE_BASE_INTERVAL = 5;

let engine: MoonshineEngine | undefined;
let resampler: Resampler | undefined;
/** A recording that began before the model was loaded: its audio is kept here until then. */
let early: { audio: Float32Array[]; ended: boolean; long: boolean } | undefined;
/** The user's words, kept here so that a model loaded later gets them too. */
let words: string[] = [];

scope.onmessage = (event) => {
  const message = event.data;
  try {
    switch (message.type) {
      case 'load':
        load(modelById(message.model), message.threads, message.interval, message.source).catch(fail);
        break;
      case 'start':
        resampler?.reset();
        if (engine) engine.start(message.long === true);
        else early = { audio: [], ended: false, long: message.long === true };
        break;
      case 'audio':
        ready().pushAudio(message.pcm);
        break;
      case 'source':
        listen(message.port, message.sampleRate);
        break;
      case 'stop':
        finish().catch(fail);
        break;
      case 'cancel':
        early = undefined;
        engine?.cancel();
        break;
      case 'words':
        words = message.words;
        engine?.setWords(words);
        break;
    }
  } catch (error) {
    fail(error);
  }
};

async function load(model: ModelInfo, threads: number | undefined, interval: number, source: ModelSource): Promise<void> {
  await engine?.dispose();
  engine = undefined;
  // The engine starts as many threads as the browser says the processor has, and has no setting
  // for it. Changing the number it sees (in this worker only) is the way to hold it back.
  const cores = (count: number) => Object.defineProperty(scope.navigator, 'hardwareConcurrency', { value: count, configurable: true });
  // Helper threads need memory shared between workers. Where the browser does not allow that
  // (Firefox extension pages), the engine has to do everything in this one thread.
  const alone = !scope.crossOriginIsolated;
  if (alone) {
    // The engine reads the number twice: when it starts (how many helper threads to prepare: none)
    // and when it opens the model (how many to use: just this one).
    cores(0);
    await loadMoonshineModule();
    cores(1);
  } else if (threads) {
    cores(threads);
  }
  // On one thread, looking at the audio while the key is held costs the older Base model more than
  // it saves (measured: it gains nothing from earlier looks), so it looks rarely: short phrases are
  // done in one go at release, long ones still get their finished parts done on the way.
  const pace = alone && model.id === 'base' ? Math.max(interval, ALONE_BASE_INTERVAL) : interval;
  let filesDone = 0;
  const started = performance.now();
  const next = new MoonshineEngine(
    model,
    async (file, onBytes) => {
      const bytes = source.kind === 'cache' ? await stored(source.name, file, onBytes) : await download(model, file, onBytes);
      filesDone = performance.now();
      return bytes;
    },
    { updateInterval: pace, onPartial: (text) => scope.postMessage({ type: 'partial', text }) },
  );
  next.setWords(words);
  await next.load((fraction) => scope.postMessage({ type: 'progress', fraction }));
  engine = next;
  scope.postMessage({
    type: 'loaded',
    info: {
      filesMs: filesDone - started,
      engineMs: performance.now() - filesDone,
      isolated: scope.crossOriginIsolated,
      threads: scope.navigator.hardwareConcurrency,
      engineBytes: await next.engineMemory(),
    },
  });
  if (early) {
    const kept = early;
    early = undefined;
    next.start(kept.long);
    for (const pcm of kept.audio) next.pushAudio(pcm);
    if (kept.ended) await finish();
  }
}

/** Phase 1 reads the model from the development server; the extension will keep its own copy. */
async function download(model: ModelInfo, file: ModelFile, onBytes: (loaded: number) => void): Promise<Uint8Array> {
  const response = await fetch(`/models/${model.id}/${file.name}`);
  if (!response.ok || !response.body) {
    throw new Error(`Could not read ${model.id}/${file.name} (${response.status}). Run "npm run models" first.`);
  }
  const bytes = new Uint8Array(file.size);
  const reader = response.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes.length) throw new Error(`${file.name} is larger than expected.`);
    bytes.set(value, at);
    at += value.length;
    onBytes(at);
  }
  return bytes.subarray(0, at);
}

/** The extension keeps the downloaded files in the browser's cache storage, keyed by their address. */
async function stored(cacheName: string, file: ModelFile, onBytes: (loaded: number) => void): Promise<Uint8Array> {
  const cache = await caches.open(cacheName);
  const response = await cache.match(file.url);
  if (!response) throw new Error(`${file.name} has not been downloaded yet.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  onBytes(bytes.length);
  return bytes;
}

/** Microphone audio arrives here at the sound card's rate and is converted before the engine sees it. */
function listen(port: MessagePort, sampleRate: number): void {
  resampler = new Resampler(sampleRate, SAMPLE_RATE);
  port.onmessage = (event: MessageEvent<FromCapture>) => {
    try {
      if (event.data.type === 'audio') {
        const pcm = resampler!.process(event.data.pcm);
        if (engine) engine.pushAudio(pcm);
        else early?.audio.push(pcm);
      } else if (engine) {
        finish().catch(fail);
      } else if (early) {
        early.audio.push(resampler!.flush());
        early.ended = true;
      }
    } catch (error) {
      fail(error);
    }
  };
}

async function finish(): Promise<void> {
  const current = ready();
  if (resampler) current.pushAudio(resampler.flush());
  const text = await current.stop();
  scope.postMessage({
    type: 'final',
    result: { text, stats: current.stats(), engineBytes: await current.engineMemory() },
  });
}

function ready(): MoonshineEngine {
  if (!engine) throw new Error('The model is not loaded yet.');
  return engine;
}

function fail(error: unknown): void {
  scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
}
