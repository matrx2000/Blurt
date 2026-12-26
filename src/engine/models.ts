import catalog from '../../models.json' with { type: 'json' };
import type { ModelFile, ModelInfo } from './types.ts';

/**
 * The models this project knows, in the order they are tried. models.json holds, for every file, the
 * exact address it came from, its size and its SHA-256; a file that does not match is refused.
 */
export const MODELS = catalog.models as ModelInfo[];

export function modelById(id: string): ModelInfo {
  const model = MODELS.find((item) => item.id === id);
  if (!model) throw new Error(`Unknown model "${id}". Known: ${MODELS.map((item) => item.id).join(', ')}.`);
  return model;
}

/** Throws unless the bytes are exactly the pinned file. */
export async function verifyFile(file: ModelFile, bytes: Uint8Array): Promise<void> {
  if (bytes.length !== file.size) {
    throw new Error(`${file.name}: ${bytes.length} bytes, expected ${file.size}. The download is incomplete or changed.`);
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== file.sha256) {
    throw new Error(`${file.name}: SHA-256 does not match the pinned value. The file is not the one this project was tested with.`);
  }
}
