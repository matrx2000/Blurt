/** The one interface every speech model sits behind. */
export interface SpeechEngine {
  load(onProgress: (fraction: number) => void): Promise<void>;
  start(): void;
  /** 16 kHz mono. */
  pushAudio(pcm: Float32Array): void;
  /** Final text. */
  stop(): Promise<string>;
  cancel(): void;
  dispose(): Promise<void>;
}

export const SAMPLE_RATE = 16000;

export type ModelId = 'base' | 'medium-streaming' | 'small-streaming';

export interface ModelFile {
  name: string;
  /** Exact address the file was taken from; the revision is part of the path. */
  url: string;
  size: number;
  sha256: string;
}

export interface ModelInfo {
  id: ModelId;
  label: string;
  /** Architecture number the engine expects (its ModelArch). */
  arch: number;
  bytes: number;
  files: ModelFile[];
}

/** Reads one model file, reporting how many of its bytes have arrived so far. */
export type FileLoader = (file: ModelFile, onBytes: (loaded: number) => void) => Promise<Uint8Array>;

/** What one finished recording cost; reported next to the text. */
export interface PassStats {
  /** Passes over the engine while the key was held, and the final one after release. */
  passes: number;
  /** Longest single pass in milliseconds. */
  longestPassMs: number;
  /** Time the engine itself needed after the key was released. */
  finalPassMs: number;
  audioSeconds: number;
}
