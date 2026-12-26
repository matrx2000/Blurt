import {
  TranscribeFlags,
  Transcriber,
  loadMoonshineModule,
  type LoadModuleOptions,
  type ModelArch,
  type Stream,
  type Transcript,
} from '@moonshine-ai/moonshine-wasm';
import { paragraphs, pauseSoFar, plain } from './lines.ts';
import { verifyFile } from './models.ts';
import { SAMPLE_RATE, type FileLoader, type ModelInfo, type PassStats, type SpeechEngine } from './types.ts';
import { takesWords } from './words.ts';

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
/**
 * Long recordings: after this many seconds the engine is given a fresh stream at the next pause.
 * One stream kept for ten minutes was measured to make the engine's memory grow (636 to 763 MB);
 * starting over now and then lets it reuse what it has.
 */
const FRESH_STREAM_AFTER_SECONDS = 120;
/** The pause must have lasted this long, so that no word is cut. */
const FRESH_STREAM_PAUSE_SECONDS = 1;
/** The last moments of sound are given to the fresh stream too, in case a word was just beginning. */
const CARRY_OVER_SECONDS = 0.5;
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
  /** A long recording (diary): paragraphs at pauses, and a fresh stream now and then. */
  private long = false;
  /** Text of the streams already closed in this long recording. */
  private readonly earlier: string[] = [];
  /** Samples given to the current stream. */
  private streamSamples = 0;
  /** The most recent audio, at most CARRY_OVER_SECONDS of it. */
  private recent: Float32Array[] = [];
  /** Words the model is to prefer (see words.ts). */
  private words: string[] = [];
  /** The list the engine has now, joined; empty when it has none. */
  private wordsGiven = '';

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
    this.giveWords();
    onProgress(1);
  }

  /**
   * Names and terms to prefer, as the user wants them written. Holds from the next recording on, and
   * may be set before the model is loaded. A model that cannot do this (Base) goes on without.
   */
  setWords(words: readonly string[]): void {
    this.words = [...words];
    this.giveWords();
  }

  start(long = false): void {
    // A fresh stream for every recording. A reused one can carry the last moments of the previous
    // recording into the next (seen as a stray first word such as "you").
    this.requireStream().close();
    this.stream = this.newStream();
    this.stream.start();
    this.running = true;
    this.long = long;
    this.earlier.length = 0;
    this.streamSamples = 0;
    this.recent = [];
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
    this.streamSamples += pcm.length;
    this.waiting += pcm.length / SAMPLE_RATE;
    if (this.long) this.remember(pcm);

    // Look again once enough new audio is in. If a pass takes longer than the interval, wait for at
    // least that much audio, so the engine is not asked faster than it can answer.
    const interval = this.options.updateInterval ?? DEFAULT_UPDATE_INTERVAL;
    const needed = Math.min(Math.max(interval, this.lastPassSeconds), interval * MAX_INTERVALS);
    if (this.waiting < needed) return;
    const transcript = this.pass(stream);
    const text = this.textWith(transcript);
    if (text !== this.partial) {
      this.partial = text;
      this.options.onPartial?.(text);
    }
    if (
      this.long &&
      this.streamSamples >= FRESH_STREAM_AFTER_SECONDS * SAMPLE_RATE &&
      pauseSoFar(transcript.lines, this.streamSamples / SAMPLE_RATE) >= FRESH_STREAM_PAUSE_SECONDS
    ) {
      this.startOver(stream, transcript);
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
    return this.textWith(stream.transcribe());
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

  /** The whole recording as text: what closed streams gave, then the current one. */
  private textWith(transcript: Transcript): string {
    if (!this.long) return plain(transcript.lines);
    return [...this.earlier, paragraphs(transcript.lines)].filter((part) => part.length > 0).join('\n\n');
  }

  private remember(pcm: Float32Array): void {
    this.recent.push(pcm.slice());
    let kept = 0;
    for (let i = this.recent.length - 1; i >= 0; i--) {
      kept += this.recent[i]!.length;
      if (kept >= CARRY_OVER_SECONDS * SAMPLE_RATE) {
        this.recent.splice(0, i);
        break;
      }
    }
  }

  /** Long recordings, during a pause: keep the text so far, and go on with a fresh stream. */
  private startOver(stream: Stream, transcript: Transcript): void {
    const text = paragraphs(transcript.lines);
    if (text.length > 0) this.earlier.push(text);
    stream.close();
    const fresh = this.newStream();
    fresh.start();
    this.stream = fresh;
    this.streamSamples = 0;
    for (const pcm of this.recent) {
      fresh.addAudio(pcm, SAMPLE_RATE);
      this.streamSamples += pcm.length;
    }
  }

  private giveWords(): void {
    const list = this.words.join(',');
    if (!this.transcriber || list === this.wordsGiven || !takesWords(this.model.id)) return;
    // An empty list switches the preference off again.
    this.transcriber.setKeyterms(this.words);
    this.wordsGiven = list;
  }

  private pass(stream: Stream): Transcript {
    const started = performance.now();
    const transcript = stream.transcribe(TranscribeFlags.ForceUpdate);
    const took = performance.now() - started;
    this.waiting = 0;
    this.lastPassSeconds = took / 1000;
    this.passes++;
    this.longestPassMs = Math.max(this.longestPassMs, took);
    return transcript;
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
