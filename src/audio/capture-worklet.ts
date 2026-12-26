/**
 * Runs on the browser's audio thread. While recording it mixes the microphone signal to one channel
 * and hands it, in pieces of about 20 ms, straight to the speech worker. Nothing else happens here:
 * the audio thread must never be kept busy.
 */
import type { FromCapture, ToCapture } from '../worker/protocol.ts';

// The audio thread has its own small set of globals, which TypeScript's page types do not include.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

const PIECE_SECONDS = 0.02;

class CaptureProcessor extends AudioWorkletProcessor {
  private out: MessagePort | undefined;
  private recording = false;
  private piece = new Float32Array(Math.round(sampleRate * PIECE_SECONDS));
  private filled = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<ToCapture>) => {
      const message = event.data;
      if (message.type === 'port') {
        this.out = message.port;
      } else if (message.type === 'start') {
        this.filled = 0;
        this.recording = true;
      } else if (this.recording) {
        this.recording = false;
        this.send();
        this.post({ type: 'end' });
      }
    };
  }

  /** Called by the browser for every 128 samples. */
  process(inputs: Float32Array[][]): boolean {
    const channels = inputs[0];
    const first = channels?.[0];
    if (!this.recording || !channels || !first) return true;
    for (let i = 0; i < first.length; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i]!;
      this.piece[this.filled++] = sum / channels.length;
      if (this.filled === this.piece.length) this.send();
    }
    return true;
  }

  private send(): void {
    if (this.filled === 0) return;
    const pcm = this.piece.slice(0, this.filled);
    this.filled = 0;
    this.post({ type: 'audio', pcm }, [pcm.buffer]);
  }

  private post(message: FromCapture, transfer: Transferable[] = []): void {
    this.out?.postMessage(message, transfer);
  }
}

registerProcessor('capture', CaptureProcessor);
