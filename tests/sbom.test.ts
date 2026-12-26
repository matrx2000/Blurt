import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { inventory, noticesText, outOfDate, sbomJson } from '../scripts/sbom.ts';

const root = path.resolve(import.meta.dirname, '..');

interface Component {
  'bom-ref': string;
  name: string;
  scope?: string;
  licenses?: unknown[];
  components?: Component[];
}

test('the SBOM and the notices in the repository match the lock file, the models and the component list', () => {
  assert.deepEqual(outOfDate(root), [], 'run "npm run sbom" and commit the result');
});

test('every part in the SBOM has a licence, and every dependency it names is listed', () => {
  const bom = JSON.parse(sbomJson(root)) as { metadata: { component: Component }; components: Component[]; dependencies: { ref: string; dependsOn: string[] }[] };
  const refs = new Set([bom.metadata.component['bom-ref']]);
  // A model's files are listed inside the model and come under its licence.
  const walk = (list: Component[], inside: boolean) => {
    for (const component of list) {
      assert.ok(!refs.has(component['bom-ref']), `${component['bom-ref']} is listed twice`);
      refs.add(component['bom-ref']);
      if (!inside) assert.ok((component.licenses ?? []).length > 0, `${component.name} has no licence`);
      walk(component.components ?? [], true);
    }
  };
  walk(bom.components, false);
  for (const entry of bom.dependencies) {
    for (const ref of [entry.ref, ...entry.dependsOn]) assert.ok(refs.has(ref), `${ref} is named but not listed`);
  }
});

test('every npm package in the lock file is in the SBOM, and only the engine counts as shipped among the direct ones', () => {
  const all = inventory(root);
  const bom = JSON.parse(sbomJson(root)) as { components: Component[] };
  for (const p of all.packages) assert.ok(bom.components.some((component) => component['bom-ref'] === p.ref), `${p.name} is missing`);
  const shipped = all.packages.filter((p) => p.dev !== true).map((p) => p.name);
  assert.deepEqual(shipped, ['@moonshine-ai/moonshine-wasm']);
});

test('the notices carry the licence text of everything that goes into the extension', () => {
  const text = noticesText(root);
  const { engine, onnxruntime } = inventory(root).components;
  for (const part of [...engine.components, ...onnxruntime.components]) {
    assert.ok(text.includes(`### ${part.name}\n`), `${part.name} is not described`);
    assert.ok(part.licenseFile !== undefined || part.licenseUrl !== undefined, `${part.name} has neither a licence text nor an address for one`);
    if (part.licenseFile !== undefined) assert.ok(text.includes(`### ${part.licenseFile}\n`), `the text ${part.licenseFile} is not printed`);
  }
  assert.ok(text.includes('Copyright (c) 2025 Useful Sensors, Inc. (dba Moonshine AI)'));
  assert.ok(text.includes('Mozilla Public License Version 2.0'));
  assert.ok(text.includes('Apache License'));
});

test('the creator is named the same way everywhere', () => {
  const { project } = inventory(root).components;
  const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
  assert.ok(read('LICENSE').includes(project.copyright));
  assert.equal((JSON.parse(read('package.json')) as { author: string }).author, project.creator);
  assert.equal((JSON.parse(read('package.json')) as { license: string }).license, project.license);
  const settings = read('src/ext/options.html');
  assert.ok(settings.includes(`>${project.creator}</a>`), 'the settings page does not name the creator');
  assert.ok(settings.includes(`href="${project.repository}"`));
  assert.ok(settings.includes('href="LICENSE.txt"') && settings.includes('href="THIRD-PARTY-NOTICES.txt"'), 'the settings page does not link the licences');
  for (const user of project.usedBy) assert.ok(settings.includes(`href="${user.url}"`), `the settings page does not mention ${user.name}`);
  assert.ok(read('README.md').includes(project.creator));
});
