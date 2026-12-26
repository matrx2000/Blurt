import { verifyFile } from '../engine/models.ts';
import type { ModelFile, ModelInfo } from '../engine/types.ts';
import { api } from './api.ts';

/**
 * The downloaded speech models. They are kept in the browser's cache storage for this extension,
 * keyed by the exact address they came from, and stay there until removed, so dictation works
 * without a network after the first download.
 *
 * Every file is checked against its pinned size and SHA-256 before it is stored.
 */

export const MODEL_CACHE = 'models-v1';
const ATTEMPTS = 3;
/** Free space wanted beyond the download itself. */
const HEADROOM_BYTES = 50e6;

export async function isStored(model: ModelInfo): Promise<boolean> {
  const cache = await caches.open(MODEL_CACHE);
  for (const file of model.files) {
    if (!(await cache.match(file.url))) return false;
  }
  return true;
}

/**
 * Fetches the files that are missing. `onProgress` gets a fraction of the whole model. A failed file
 * is retried; files already stored are not downloaded again, so calling this again continues.
 */
export async function store(model: ModelInfo, onProgress: (fraction: number) => void): Promise<void> {
  const cache = await caches.open(MODEL_CACHE);
  const missing: ModelFile[] = [];
  let done = 0;
  for (const file of model.files) {
    if (await cache.match(file.url)) done += file.size;
    else missing.push(file);
  }
  onProgress(done / model.bytes);
  if (missing.length === 0) return;

  const needed = missing.reduce((sum, file) => sum + file.size, 0);
  const estimate = await navigator.storage?.estimate?.();
  if (estimate?.quota !== undefined && estimate.usage !== undefined && estimate.quota - estimate.usage < needed + HEADROOM_BYTES) {
    throw new Error(`Not enough free storage: ${megabytes(needed)} are needed, the browser offers ${megabytes(Math.max(0, estimate.quota - estimate.usage))}.`);
  }
  // Ask the browser not to clear this storage when space runs low. It may say no; that is fine.
  void navigator.storage?.persist?.();

  for (const file of missing) {
    const bytes = await fetchFile(model, file, (loaded) => onProgress((done + loaded) / model.bytes));
    await cache.put(
      file.url,
      new Response(bytes as Uint8Array<ArrayBuffer>, {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.length) },
      }),
    );
    done += file.size;
    onProgress(done / model.bytes);
  }
}

export async function remove(model: ModelInfo): Promise<void> {
  const cache = await caches.open(MODEL_CACHE);
  for (const file of model.files) await cache.delete(file.url);
}

async function fetchFile(model: ModelInfo, file: ModelFile, onBytes: (loaded: number) => void): Promise<Uint8Array> {
  let problem: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      // A build may carry the model inside the extension; then nothing is downloaded at all.
      const bytes = (await packed(model, file, onBytes)) ?? (await read(file.url, file, onBytes, false));
      if (!bytes) throw new Error('no data');
      await verifyFile(file, bytes);
      return bytes;
    } catch (error) {
      problem = error;
      onBytes(0);
    }
  }
  throw new Error(`Could not download ${file.name} after ${ATTEMPTS} attempts: ${problem instanceof Error ? problem.message : String(problem)}`);
}

/**
 * The copy of a file packed inside the extension, or null when there is none. Browsers say "there is
 * none" in different ways: Chrome refuses the request; Firefox, for an add-on loaded from a folder,
 * answers as if the file were there and then fails while handing over its contents. Whatever goes
 * wrong here only means "not packed", and the file is downloaded instead.
 */
async function packed(model: ModelInfo, file: ModelFile, onBytes: (loaded: number) => void): Promise<Uint8Array | null> {
  try {
    const bytes = await read(api.runtime.getURL(`models/${model.id}/${file.name}`), file, onBytes, true);
    if (bytes && bytes.length === file.size) return bytes;
  } catch {
    // not packed
  }
  onBytes(0);
  return null;
}

/** Reads one address into memory. With `optional`, a missing file gives null instead of an error. */
async function read(url: string, file: ModelFile, onBytes: (loaded: number) => void, optional: boolean): Promise<Uint8Array | null> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store' });
  } catch (error) {
    if (optional) return null;
    throw new Error(`no connection to ${new URL(url).host} (${error instanceof Error ? error.message : String(error)})`);
  }
  if (!response.ok || !response.body) {
    if (optional) return null;
    throw new Error(`${new URL(url).host} answered ${response.status}`);
  }
  const bytes = new Uint8Array(file.size);
  const reader = response.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes.length) throw new Error('the file is larger than expected');
    bytes.set(value, at);
    at += value.length;
    onBytes(at);
  }
  return bytes.subarray(0, at);
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`;
}
