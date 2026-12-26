import type { ModelId } from '../engine/types.ts';
import { readWords } from '../engine/words.ts';
import { api } from './api.ts';
import { hotkey, type Hotkey } from './hotkey.ts';

/**
 * How pressing the button or the key works:
 *   hold   – record while it is down
 *   toggle – one press starts, the next one stops
 *   both   – a short tap toggles, a longer press records while it is down
 */
export type PressStyle = 'both' | 'hold' | 'toggle';

export interface Settings {
  model: ModelId;
  /** Show the microphone button on the text field that has focus. */
  buttons: boolean;
  press: PressStyle;
  dictateKey: Hotkey | null;
  /** Shows or hides the buttons from the keyboard. */
  buttonsKey: Hotkey | null;
  /** Host names where the extension does nothing, for example "bank.example". */
  offSites: string[];
  /** Device id of the microphone to use; empty for the system's default. */
  microphone: string;
  /** "My words": names and terms the speech model is to prefer, written as they should appear. */
  words: string[];
}

export const DEFAULTS: Settings = {
  model: 'small-streaming',
  buttons: true,
  press: 'both',
  dictateKey: hotkey('F8'),
  buttonsKey: hotkey('F8', { shift: true }),
  offSites: [],
  microphone: '',
  words: [],
};

/** One finished dictation, kept for the "last dictations" table on the settings page. */
export interface Run {
  at: number;
  site: string;
  audioSeconds: number;
  /** Release of the button or key until the text was in the field. */
  releaseToTextMs: number;
  /** Part of that spent in the engine's last step. */
  engineMs: number;
  /** Press until the microphone was open. */
  openedMs: number;
  inserted: boolean;
}

const SETTINGS_KEY = 'settings';
const RUNS_KEY = 'runs';
const KEPT_RUNS = 30;

export async function loadSettings(): Promise<Settings> {
  const stored = (await api.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
  const settings = { ...DEFAULTS, ...(typeof stored === 'object' && stored !== null ? (stored as Partial<Settings>) : {}) };
  return { ...settings, words: readWords(Array.isArray(settings.words) ? settings.words : []) };
}

export async function saveSettings(change: Partial<Settings>): Promise<Settings> {
  const next = { ...(await loadSettings()), ...change };
  await api.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

/** Calls back with the new settings whenever any part of the extension changes them. */
export function watchSettings(listener: (settings: Settings) => void): void {
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[SETTINGS_KEY]) void loadSettings().then(listener);
  });
}

export async function loadRuns(): Promise<Run[]> {
  const stored = (await api.storage.local.get(RUNS_KEY))[RUNS_KEY];
  return Array.isArray(stored) ? (stored as Run[]) : [];
}

export async function addRun(run: Run): Promise<void> {
  const runs = [run, ...(await loadRuns())].slice(0, KEPT_RUNS);
  await api.storage.local.set({ [RUNS_KEY]: runs });
}

/** True when the extension is switched off for this host name (or a parent domain of it). */
export function isOff(hostname: string, offSites: string[]): boolean {
  const host = hostname.toLowerCase();
  return offSites.some((entry) => {
    const site = entry.trim().toLowerCase().replace(/^\*\./, '');
    return site !== '' && (host === site || host.endsWith(`.${site}`));
  });
}
