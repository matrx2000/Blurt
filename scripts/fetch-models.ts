/**
 * Downloads the speech models into models/ and checks every file against models.json (size and
 * SHA-256). Files that are already there and correct are left alone.
 *
 *   npm run models                       all models
 *   npm run models -- medium-streaming   only the named ones
 */
import fs from 'node:fs';
import path from 'node:path';
import { MODELS, modelById, verifyFile } from '../src/engine/models.ts';
import type { ModelFile } from '../src/engine/types.ts';

const ATTEMPTS = 3;
const root = path.resolve(import.meta.dirname, '..', 'models');
const wanted = process.argv.slice(2);
const models = wanted.length > 0 ? wanted.map(modelById) : MODELS;

for (const model of models) {
  const folder = path.join(root, model.id);
  fs.mkdirSync(folder, { recursive: true });
  console.log(`${model.label} (${megabytes(model.bytes)})`);
  for (const file of model.files) {
    const target = path.join(folder, file.name);
    if (fs.existsSync(target) && (await matches(file, fs.readFileSync(target)))) {
      console.log(`  ${file.name}: already here`);
      continue;
    }
    const bytes = await download(file);
    fs.writeFileSync(target, bytes);
    console.log(`  ${file.name}: downloaded and verified (${megabytes(file.size)})`);
  }
}

async function download(file: ModelFile): Promise<Uint8Array> {
  let problem: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const response = await fetch(file.url);
      if (!response.ok) throw new Error(`${file.url} answered ${response.status} ${response.statusText}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      await verifyFile(file, bytes);
      return bytes;
    } catch (error) {
      problem = error;
      console.log(`  ${file.name}: attempt ${attempt} of ${ATTEMPTS} failed (${message(error)})`);
    }
  }
  throw new Error(`Could not download ${file.name}: ${message(problem)}`);
}

async function matches(file: ModelFile, bytes: Uint8Array): Promise<boolean> {
  try {
    await verifyFile(file, bytes);
    return true;
  } catch {
    return false;
  }
}

function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
