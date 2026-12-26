import type { ModelId, PassStats } from '../engine/types.ts';

/**
 * Where the worker reads the model files from: the development server (test page), or the browser's
 * own storage under this cache name (extension, after the files were downloaded once).
 */
export type ModelSource = { kind: 'server' } | { kind: 'cache'; name: string };

/** Messages from the page to the speech worker. */
export type ToWorker =
  | { type: 'load'; model: ModelId; threads: number | undefined; interval: number; source: ModelSource }
  /** `long`: a long recording (diary), with paragraphs at pauses. */
  | { type: 'start'; long?: boolean }
  /** 16 kHz mono, already converted (the WAV file path). */
  | { type: 'audio'; pcm: Float32Array }
  /** Microphone audio will arrive on this port, straight from the audio thread, at this rate. */
  | { type: 'source'; port: MessagePort; sampleRate: number }
  | { type: 'stop' }
  | { type: 'cancel' }
  /** Names and terms the model is to prefer, from the next recording on. */
  | { type: 'words'; words: string[] };

/** Messages on the port between the audio thread and the speech worker. */
export type FromCapture = { type: 'audio'; pcm: Float32Array } | { type: 'end' };

/** Messages from the page to the audio thread. */
export type ToCapture = { type: 'port'; port: MessagePort } | { type: 'start' } | { type: 'stop' };

export interface LoadInfo {
  /** Download (or read from the browser's cache) and SHA-256 check of the model files. */
  filesMs: number;
  /** Starting the engine with those files. */
  engineMs: number;
  /** Shared memory between threads is allowed; without it the engine cannot start. */
  isolated: boolean;
  /** Processor threads the engine was told about. */
  threads: number;
  engineBytes: number | undefined;
}

export interface Result {
  text: string;
  stats: PassStats;
  engineBytes: number | undefined;
}

/** Messages from the speech worker to the page. */
export type FromWorker =
  | { type: 'progress'; fraction: number }
  | { type: 'loaded'; info: LoadInfo }
  | { type: 'partial'; text: string }
  | { type: 'final'; result: Result }
  | { type: 'error'; message: string };
