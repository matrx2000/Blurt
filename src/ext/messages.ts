import type { ModelId, PassStats } from '../engine/types.ts';

/**
 * Messages between the parts of the extension. Only short commands and text travel this way; the
 * sound itself never leaves the page that holds the microphone.
 *
 *   page script (content.ts)  →  background (routes)  →  host (microphone and model)
 */

/** What a page asks for. */
export type Request =
  /** `long`: a diary recording. No time limit, paragraphs at pauses, and the text so far is sent to the page while it grows. */
  | { type: 'start'; long?: boolean }
  | { type: 'stop' }
  | { type: 'cancel' }
  /** Is everything in place for dictation? Used by the settings page. */
  | { type: 'status' }
  /**
   * Can the host itself open the microphone? Asked by the settings page after the microphone was
   * allowed there, because the host is a different, hidden page and cannot ask the user anything.
   */
  | { type: 'check-microphone' }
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
  /**
   * Browser window of the page that asked. In Firefox every window has its own host (the side
   * panel), and only the one in the same window may answer.
   */
  window?: number;
}

/**
 * Firefox: a host that the background's messages do not reach (the button shown inside another
 * add-on's panel: Firefox 162 delivers nothing to it) connects to the background by a port with this
 * name instead. It first says which browser window it serves (PortHello), then gets PortCalls and
 * answers each with a PortAnswer.
 */
export const HOST_PORT = 'window-host';

/**
 * Storage key the background writes when it needs such a host and has none. The browser stops the
 * background when it is idle, which cuts the ports; the hosts see this change and connect again.
 */
export const AWAKE_KEY = 'awake';

export interface PortHello {
  window: number;
}

export type PortCall =
  | { id: number; request: Request; owner: string; wishes: Wishes }
  /** A tab was closed; a recording it owned must end. */
  | { tabGone: number };

export interface PortAnswer {
  id: number;
  answer: Answer;
}

/**
 * The settings the host needs. They travel with every request because Chrome's offscreen page may
 * not read the extension's storage itself.
 */
export interface Wishes {
  model: ModelId;
  /** Device id of the microphone; empty for the system's default. */
  microphone: string;
  /** Names and terms the model is to prefer ("My words" in the settings). */
  words?: string[];
}

/** Host to pages, during a diary recording: the text so far. */
export interface ToPage {
  to: 'page';
  partial: string;
}

export type Problem =
  /** The model files are not downloaded yet. */
  | 'no-model'
  | 'mic-denied'
  | 'mic-missing'
  | 'mic-busy'
  /** Another tab is recording. */
  | 'busy'
  /** Firefox: the side panel, which holds microphone and model, is not open in this window. */
  | 'no-panel'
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
