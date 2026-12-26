import {
  TranscribeFlags,
  Transcriber,
  loadMoonshineModule,
  type LoadModuleOptions,
  type ModelArch,
  type Stream,
  type Transcript,
} from '@moonshine-ai/moonshine-wasm';
import { verifyFile } from './models.ts';
import { SAMPLE_RATE, type FileLoader, type ModelInfo, type PassStats, type SpeechEngine } from './types.ts';

export interface MoonshineOptions {
  /** Called with the text so far each time the engine has looked at new audio. */
  onPartial?: (text: string) => void;
  /** Seconds of new audio to collect before the engine looks again while the key is held. */
  updateInterval?: number;
  /** Settings handed to the engine as they are (see Moonshine's options list), for example vad_threshold. */
  settings?: Record<string, string>;
  /** Where the engine's own files (moonshine.wasm) are found; only needed in a browser. */
  module?: LoadModuleOptions;
}

const DEFAULT_UPDATE_INTERVAL = 0.5;
/** A slow machine may fall behind; never wait for more than this many intervals of audio. */
const MAX_INTERVALS = 10;

/**
 * Moonshine (v1 and v2 streaming models) through the official WebAssembly build. Runs on the CPU.
 *
 * While the key is held the engine is asked to look at the audio again and again, so that at release
 * only the last piece is left to do. One look is called a "pass" here.
 */
export class MoonshineEngine implements SpeechEngine {
  private readonly model: ModelInfo;
  private readonly loadFile: FileLoader;
  private readonly options: MoonshineOptions;
  private transcriber: Transcriber | undefined;
  private stream: Stream | undefined;
  private running = false;
  /** Seconds of audio received since the last pass. */
  private waiting = 0;
  private lastPassSeconds = 0;
  private partial = '';
  private samples = 0;
  private passes = 0;
  private longestPassMs = 0;
  private finalPassMs = 0;

  constructor(model: ModelInfo, loadFile: FileLoader, options: MoonshineOptions = {}) {
    this.model = model;
    this.loadFile = loadFile;
    this.options = options;
  }

  async load(onProgress: (fraction: number) => void): Promise<void> {
    if (this.transcriber) return;
    const arrived = new Map<string, number>();
    const report = () => {
      let sum = 0;
      for (const bytes of arrived.values()) sum += bytes;
      onProgress(Math.min(1, sum / this.model.bytes));
    };
    const files: Record<string, Uint8Array> = {};
    await Promise.all(
      this.model.files.map(async (file) => {
        const bytes = await this.loadFile(file, (loaded) => {
          arrived.set(file.name, loaded);
          report();
        });
        await verifyFile(file, bytes);
        arrived.set(file.name, file.size);
        report();
        files[file.name] = bytes;
      }),
    );
    this.transcriber = await Transcriber.load({
      files,
      modelArch: this.model.arch as ModelArch,
      ...(this.options.settings ? { options: this.options.settings } : {}),
      ...(this.options.module ? { moduleOptions: this.options.module } : {}),
    });
    this.stream = this.newStream();
    onProgress(1);
  }

  start(): void {
    // A fresh stream for every recording. A reused one can carry the last moments of the previous
    // recording into the next (seen as a stray first word such as "you").
    this.requireStream().close();
    this.stream = this.newStream();
    this.stream.start();
    this.running = true;
    this.waiting = 0;
    this.lastPassSeconds = 0;
    this.partial = '';
    this.samples = 0;
    this.passes = 0;
    this.longestPassMs = 0;
    this.finalPassMs = 0;
  }

  pushAudio(pcm: Float32Array): void {
    if (!this.running || pcm.length === 0) return;
    const stream = this.requireStream();
    stream.addAudio(pcm, SAMPLE_RATE);
    this.samples += pcm.length;
    this.waiting += pcm.length / SAMPLE_RATE;

    // Look again once enough new audio is in. If a pass takes longer than the interval, wait for at
    // least that much audio, so the engine is not asked faster than it can answer.
    const interval = this.options.updateInterval ?? DEFAULT_UPDATE_INTERVAL;
    const needed = Math.min(Math.max(interval, this.lastPassSeconds), interval * MAX_INTERVALS);
    if (this.waiting < needed) return;
    const text = this.pass(stream);
    if (text !== this.partial) {
      this.partial = text;
      this.options.onPartial?.(text);
    }
  }

  async stop(): Promise<string> {
    if (!this.running) return '';
    const stream = this.requireStream();
    this.running = false;
    const started = performance.now();
    stream.stop(); // makes the final pass itself
    this.finalPassMs = performance.now() - started;
    this.passes++;
    // Not forced, so this only hands back what stop() just produced (see newStream).
    return textOf(stream.transcribe());
  }

  cancel(): void {
    if (!this.running) return;
    this.running = false;
    // The engine has no "throw away" call (stopping would make it finish the text first), so the
    // stream is dropped and replaced.
    this.stream?.close();
    this.stream = this.transcriber ? this.newStream() : undefined;
  }

  async dispose(): Promise<void> {
    this.running = false;
    this.stream?.close();
    this.stream = undefined;
    this.transcriber?.close();
    this.transcriber = undefined;
  }

  /** Numbers about the recording that was just stopped. */
  stats(): PassStats {
    return {
      passes: this.passes,
      longestPassMs: this.longestPassMs,
      finalPassMs: this.finalPassMs,
      audioSeconds: this.samples / SAMPLE_RATE,
    };
  }

  /** Size of the engine's own memory block in bytes (it only ever grows), or undefined if unknown. */
  async engineMemory(): Promise<number | undefined> {
    const module = (await loadMoonshineModule(this.options.module)) as unknown as { HEAPU8?: Uint8Array };
    return module.HEAPU8?.length;
  }

  private pass(stream: Stream): string {
    const started = performance.now();
    const transcript = stream.transcribe(TranscribeFlags.ForceUpdate);
    const took = performance.now() - started;
    this.waiting = 0;
    this.lastPassSeconds = took / 1000;
    this.passes++;
    this.longestPassMs = Math.max(this.longestPassMs, took);
    return textOf(transcript);
  }

  private newStream(): Stream {
    // The library's own pacing is switched off (an endless interval): this class decides when a pass
    // happens and forces it, and an unforced transcribe() then returns the last result without work.
    return this.requireTranscriber().createStream({ updateInterval: Number.POSITIVE_INFINITY });
  }

  private requireTranscriber(): Transcriber {
    if (!this.transcriber) throw new Error('The model is not loaded.');
    return this.transcriber;
  }

  private requireStream(): Stream {
    if (!this.stream) throw new Error('The model is not loaded.');
    return this.stream;
  }
}

/** The engine cuts speech into lines at pauses; the result is all of them in order. */
function textOf(transcript: Transcript): string {
  return transcript.lines
    .map((line) => line.text.trim())
    .filter((text) => text.length > 0)
    .join(' ');
}
