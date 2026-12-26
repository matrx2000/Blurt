import type { ModelId, PassStats } from '../engine/types.ts';

/**
 * Messages between the parts of the extension. Only short commands and text travel this way; the
 * sound itself never leaves the page that holds the microphone.
 *
 *   page script (content.ts)  →  background (routes)  →  host (microphone and model)
 */

/** What a page asks for. */
export type Request =
  | { type: 'start' }
  | { type: 'stop' }
  | { type: 'cancel' }
  /** Is everything in place for dictation? Used by the settings page. */
  | { type: 'status' }
  /** Forget the loaded model (it was deleted or another one was chosen). */
  | { type: 'reload' }
  | { type: 'open-settings' };

/** The same request on its way to the host, with who asked. */
export interface ToHost {
  to: 'host';
  request: Request;
  /** Tab and frame of the page that asked, so that only it can stop its own recording. */
  owner: string;
  wishes: Wishes;
}

/**
 * The settings the host needs. They travel with every request because Chrome's offscreen page may
 * not read the extension's storage itself.
 */
export interface Wishes {
  model: ModelId;
  /** Device id of the microphone; empty for the system's default. */
  microphone: string;
}

export type Problem =
  /** The model files are not downloaded yet. */
  | 'no-model'
  | 'mic-denied'
  | 'mic-missing'
  | 'mic-busy'
  /** Another tab is recording. */
  | 'busy'
  /** This browser does not give extension pages what the engine needs. */
  | 'unsupported'
  | 'failed';

export type Answer =
  | { ok: true; text?: string; stats?: PassStats; openedMs?: number; status?: Status }
  | { ok: false; problem: Problem; message: string };

export interface Status {
  /** Shared memory between threads is available to this extension. */
  threads: boolean;
  /** Model that is loaded and ready right now, if any. */
  loaded: string | null;
  recording: boolean;
}

export function failure(problem: Problem, message: string): Answer {
  return { ok: false, problem, message };
}
