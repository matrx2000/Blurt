import type { ModelId, SpeechEngine } from '../engine/types.ts';
import type { FromWorker, LoadInfo, ModelSource, Result, ToWorker } from './protocol.ts';

export interface WorkerEngineOptions {
  /** Limit on processor threads; undefined lets the engine use all of them. */
  threads?: number | undefined;
  /** Seconds of new audio between two looks while the key is held. */
  interval?: number;
  /** Where the model files are read from; the development server unless said otherwise. */
  source?: ModelSource;
  onPartial?: (text: string) => void;
  /** Called for every problem the worker reports, also when nothing is waiting for an answer. */
  onError?: (message: string) => void;
}

interface Waiting<T> {
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

/**
 * The page's handle on the speech worker. It is a SpeechEngine like any other; the work happens on
 * the other side.
 */
export class WorkerEngine implements SpeechEngine {
  readonly model: ModelId;
  /** Filled in once the model is loaded. */
  info: LoadInfo | undefined;
  /** Details of the last finished recording. */
  last: Result | undefined;
  private readonly options: WorkerEngineOptions;
  private readonly worker: Worker;
  private onProgress: ((fraction: number) => void) | undefined;
  private loading: Waiting<void> | undefined;
  private finishing: Waiting<string> | undefined;
  /** The list of words last sent to the worker, joined. */
  private wordsSent = '';

  constructor(model: ModelId, options: WorkerEngineOptions = {}) {
    this.model = model;
    this.options = options;
    this.worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<FromWorker>) => this.receive(event.data);
    this.worker.onerror = (event) => this.fail(new Error(event.message || 'The speech worker stopped unexpectedly.'));
  }

  load(onProgress: (fraction: number) => void): Promise<void> {
    this.onProgress = onProgress;
    return new Promise<void>((resolve, reject) => {
      this.loading = { resolve, reject };
      this.send({ type: 'load', model: this.model, threads: this.options.threads, interval: this.options.interval ?? 0.5, source: this.options.source ?? { kind: 'server' } });
    });
  }

  start(long = false): void {
    this.send({ type: 'start', long });
  }

  /** The array is handed over to the worker and is empty afterwards. */
  pushAudio(pcm: Float32Array): void {
    this.send({ type: 'audio', pcm }, [pcm.buffer]);
  }

  stop(): Promise<string> {
    const final = this.final();
    this.send({ type: 'stop' });
    return final;
  }

  /** Names and terms the model is to prefer, from the next recording on. Sent only when the list changed. */
  setWords(words: readonly string[]): void {
    const list = words.join(',');
    if (list === this.wordsSent) return;
    this.wordsSent = list;
    this.send({ type: 'words', words: [...words] });
  }

  cancel(): void {
    this.send({ type: 'cancel' });
    this.finishing?.resolve('');
    this.finishing = undefined;
  }

  async dispose(): Promise<void> {
    this.worker.terminate();
    this.fail(new Error('The model was unloaded.'));
  }

  /**
   * Microphone path: audio goes from the audio thread to the worker over this port, without passing
   * through the page. The recording ends when the audio thread sends its end mark; wait for the text
   * with final().
   */
  listenTo(port: MessagePort, sampleRate: number): void {
    this.send({ type: 'source', port, sampleRate }, [port]);
  }

  /** The text of the recording now in progress, once it has ended. */
  final(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      this.finishing = { resolve, reject };
    });
  }

  private receive(message: FromWorker): void {
    switch (message.type) {
      case 'progress':
        this.onProgress?.(message.fraction);
        break;
      case 'loaded':
        this.info = message.info;
        this.loading?.resolve();
        this.loading = undefined;
        break;
      case 'partial':
        this.options.onPartial?.(message.text);
        break;
      case 'final':
        this.last = message.result;
        this.finishing?.resolve(message.result.text);
        this.finishing = undefined;
        break;
      case 'error':
        this.options.onError?.(message.message);
        this.fail(new Error(message.message));
        break;
    }
  }

  private fail(error: Error): void {
    this.loading?.reject(error);
    this.loading = undefined;
    this.finishing?.reject(error);
    this.finishing = undefined;
  }

  private send(message: ToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }
}
