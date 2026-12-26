/**
 * Writes the list of everything Blurt is made of and built with, and under which licences:
 *
 *   sbom.cdx.json             for programs: a software bill of materials (CycloneDX 1.6)
 *   THIRD-PARTY-NOTICES.md    for people: the same list, with the licence texts
 *
 *   npm run sbom               writes both files
 *   npm run sbom -- --check    changes nothing; fails if the files are out of date
 *
 * Where the facts come from:
 *   package-lock.json             every npm package, its version, licence and checksum
 *   models.json                   the speech models and their files
 *   third-party/components.json   what the lock file cannot know: who made Blurt, what is compiled
 *                                 into the speech engine, the tools on the developer's computer
 *   third-party/licenses/         the licence texts, copied from each project
 *
 * The files hold no date, so the same inputs always give the same files.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
export const SBOM_FILE = 'sbom.cdx.json';
export const NOTICES_FILE = 'THIRD-PARTY-NOTICES.md';

interface Extra {
  shipped?: string;
  copyright?: string;
  source?: string;
  licenseFile?: string;
  licenseNote?: string;
  changed?: string;
}

interface Part {
  id: string;
  type?: 'library' | 'data' | 'machine-learning-model' | 'application';
  parent?: string;
  name: string;
  version: string;
  license: string;
  copyright?: string;
  source: string;
  purl?: string;
  licenseFile?: string;
  licenseUrl?: string;
  licenseNote?: string;
  note?: string;
  evidence?: string;
}

interface Components {
  project: {
    name: string;
    creator: string;
    copyright: string;
    license: string;
    repository: string;
    usedBy: { name: string; url: string; how: string }[];
  };
  npm: Record<string, Extra>;
  engine: { parent: string; about: string; components: Part[] };
  onnxruntime: { parent: string; about: string; components: Part[] };
  models: { about: string; license: string; copyright: string; source: string; licenseFile: string; note: string };
  tools: { about: string; components: Part[] };
  material: { name: string; note: string }[];
}

interface LockPackage {
  version: string;
  resolved?: string;
  integrity?: string;
  license?: string;
  dev?: boolean;
  optional?: boolean;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface NpmPackage extends LockPackage {
  key: string;
  name: string;
  license: string;
  ref: string;
  extra: Extra | undefined;
}

interface Model {
  id: string;
  label: string;
  bytes: number;
  files: { name: string; url: string; size: number; sha256: string }[];
}

interface Inventory {
  version: string;
  description: string;
  components: Components;
  packages: NpmPackage[];
  direct: string[];
  models: Model[];
  engineName: string;
}

function readJson<T>(root: string, file: string): T {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) as T;
}

function unix(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

function licenseText(root: string, file: string): string {
  const full = path.join(root, 'third-party', 'licenses', file);
  if (!fs.existsSync(full)) throw new Error(`third-party/licenses/${file} is named in third-party/components.json but does not exist.`);
  return unix(fs.readFileSync(full, 'utf8')).trimEnd();
}

function npmRef(name: string, version: string): string {
  return `pkg:npm/${name.replace('@', '%40')}@${version}`;
}

/** Reads everything the two files are written from, and stops if something has no licence. */
export function inventory(root: string = ROOT): Inventory {
  const pkg = readJson<{ version: string; description: string }>(root, 'package.json');
  const lock = readJson<{ packages: Record<string, LockPackage> }>(root, 'package-lock.json');
  const components = readJson<Components>(root, path.join('third-party', 'components.json'));
  const models = readJson<{ engine: string; models: Model[] }>(root, 'models.json');

  const packages: NpmPackage[] = [];
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (key === '') continue;
    const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (entry.license === undefined || entry.license === '') throw new Error(`${name} has no licence in package-lock.json; find out what it is before going on.`);
    packages.push({ ...entry, key, name, license: entry.license, ref: npmRef(name, entry.version), extra: components.npm[name] });
  }
  packages.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const name of Object.keys(components.npm)) {
    if (!packages.some((p) => p.name === name)) throw new Error(`third-party/components.json describes the npm package ${name}, which is not in package-lock.json.`);
  }
  for (const p of packages) {
    if (p.dev !== true && p.extra?.licenseFile === undefined) {
      throw new Error(`${p.name} goes into the extension but has no licence text. Add it under "npm" in third-party/components.json and put its licence into third-party/licenses/.`);
    }
  }
  const engine = packages.find((p) => p.name === components.engine.parent);
  if (engine === undefined) throw new Error(`The speech engine ${components.engine.parent} is not in package-lock.json.`);
  if (models.engine !== `${engine.name} ${engine.version}`) {
    throw new Error(`models.json was made for "${models.engine}", package-lock.json has ${engine.name} ${engine.version}. third-party/components.json describes the inside of one engine version; check it against the new one.`);
  }
  if (!components.engine.about.includes(`v${engine.version}`)) {
    throw new Error(`third-party/components.json describes the inside of another engine version than ${engine.version}. Read the new version's source and bring the file up to date.`);
  }

  const root0 = lock.packages[''] ?? { version: pkg.version };
  const direct = [...Object.keys(root0.dependencies ?? {}), ...Object.keys(root0.devDependencies ?? {})];
  return { version: pkg.version, description: pkg.description, components, packages, direct, models: models.models, engineName: `${engine.name} ${engine.version}` };
}

// ---------------------------------------------------------------------------------------------
// sbom.cdx.json

type Json = Record<string, unknown>;

function licenses(expression: string, url?: string): Json[] {
  if (/\s/.test(expression)) return [{ expression }];
  return [{ license: url === undefined ? { id: expression } : { id: expression, url } }];
}

function properties(pairs: Record<string, string | undefined>): Json[] {
  return Object.entries(pairs)
    .filter((pair): pair is [string, string] => pair[1] !== undefined)
    .map(([name, value]) => ({ name: `blurt:${name}`, value }));
}

function partRef(part: Part): string {
  return part.purl ?? `blurt:${part.id}`;
}

function partComponent(part: Part, scope: 'required' | 'excluded', group: string): Json {
  return {
    type: part.type ?? 'library',
    'bom-ref': partRef(part),
    name: part.name,
    version: part.version,
    scope,
    ...(part.note === undefined ? {} : { description: part.note }),
    licenses: licenses(part.license, part.licenseUrl),
    ...(part.copyright === undefined ? {} : { copyright: part.copyright }),
    ...(part.purl === undefined ? {} : { purl: part.purl }),
    externalReferences: [{ type: 'vcs', url: part.source }],
    properties: properties({
      use: group,
      evidence: part.evidence,
      'license-file': part.licenseFile === undefined ? undefined : `third-party/licenses/${part.licenseFile}`,
    }),
  };
}

function npmComponent(p: NpmPackage): Json {
  const slash = p.name.startsWith('@') ? p.name.indexOf('/') : -1;
  const shipped = p.dev !== true || p.extra?.shipped !== undefined;
  const hash = p.integrity?.startsWith('sha512-') === true ? Buffer.from(p.integrity.slice('sha512-'.length), 'base64').toString('hex') : undefined;
  return {
    type: 'library',
    'bom-ref': p.ref,
    ...(slash > 0 ? { group: p.name.slice(0, slash) } : {}),
    name: slash > 0 ? p.name.slice(slash + 1) : p.name,
    version: p.version,
    scope: shipped ? 'required' : 'excluded',
    ...(p.extra?.shipped === undefined ? {} : { description: p.extra.shipped }),
    ...(hash === undefined ? {} : { hashes: [{ alg: 'SHA-512', content: hash }] }),
    licenses: licenses(p.license),
    ...(p.extra?.copyright === undefined ? {} : { copyright: p.extra.copyright }),
    purl: p.ref,
    externalReferences: [
      ...(p.resolved === undefined ? [] : [{ type: 'distribution', url: p.resolved }]),
      ...(p.extra?.source === undefined ? [] : [{ type: 'vcs', url: p.extra.source }]),
    ],
    ...(p.extra?.changed === undefined ? {} : { pedigree: { notes: p.extra.changed } }),
    properties: properties({
      use: p.dev !== true ? 'in the extension' : p.extra?.shipped !== undefined ? 'build tool; a little of its helper code is in the extension' : p.optional === true ? 'build tool, for one kind of computer' : 'build tool',
      'license-file': p.extra?.licenseFile === undefined ? undefined : `third-party/licenses/${p.extra.licenseFile}`,
    }),
  };
}

/** The software bill of materials, as the text of sbom.cdx.json. */
export function sbomJson(root: string = ROOT): string {
  const all = inventory(root);
  const { project, engine, onnxruntime, tools } = all.components;
  const slug = project.repository.replace('https://github.com/', '').toLowerCase();
  const rootRef = `pkg:github/${slug}@${all.version}`;
  const byName = new Map(all.packages.map((p) => [p.name, p]));
  const ortRef = partRef(engine.components.find((part) => part.id === onnxruntime.parent)!);

  const modelComponents: Json[] = all.models.map((model) => ({
    type: 'machine-learning-model',
    'bom-ref': `blurt:model:${model.id}`,
    name: model.label,
    scope: 'optional',
    description: all.components.models.about,
    licenses: licenses(all.components.models.license),
    copyright: all.components.models.copyright,
    externalReferences: [{ type: 'license', url: all.components.models.source }],
    properties: properties({ use: 'speech model, downloaded by the person using Blurt', bytes: String(model.bytes), 'license-file': `third-party/licenses/${all.components.models.licenseFile}` }),
    components: model.files.map((file) => ({
      type: 'file',
      'bom-ref': `blurt:model:${model.id}:${file.name}`,
      name: file.name,
      hashes: [{ alg: 'SHA-256', content: file.sha256 }],
      externalReferences: [{ type: 'distribution', url: file.url }],
    })),
  }));

  const components: Json[] = [
    ...all.packages.map(npmComponent),
    ...engine.components.map((part) => partComponent(part, 'required', 'compiled into the speech engine')),
    ...onnxruntime.components.map((part) => partComponent(part, 'required', 'part of ONNX Runtime, which is compiled into the speech engine')),
    ...modelComponents,
    ...tools.components.map((part) => partComponent(part, 'excluded', "tool on the developer's computer")),
  ];

  const children = (parentId: string | undefined) => engine.components.filter((part) => part.parent === parentId);
  const dependencies: Json[] = [
    { ref: rootRef, dependsOn: [...all.direct.map((name) => byName.get(name)!.ref), ...all.models.map((model) => `blurt:model:${model.id}`), ...tools.components.map(partRef)].sort() },
    ...all.packages.map((p) => {
      const inside = p.name === engine.parent ? children(undefined).map(partRef) : [];
      const named = [...Object.keys(p.dependencies ?? {}), ...Object.keys(p.optionalDependencies ?? {})];
      return { ref: p.ref, dependsOn: [...named.flatMap((name) => byName.get(name)?.ref ?? []), ...inside].sort() };
    }),
    ...engine.components.map((part) => ({
      ref: partRef(part),
      dependsOn: [...children(part.id).map(partRef), ...(partRef(part) === ortRef ? onnxruntime.components.map(partRef) : [])].sort(),
    })),
  ].filter((entry) => (entry.dependsOn as string[]).length > 0);

  const refs = new Set<string>([rootRef]);
  const collect = (list: Json[]) => {
    for (const component of list) {
      const ref = component['bom-ref'] as string;
      if (refs.has(ref)) throw new Error(`Two parts share the name ${ref} in the SBOM.`);
      refs.add(ref);
      if (Array.isArray(component.components)) collect(component.components as Json[]);
    }
  };
  collect(components);
  for (const entry of dependencies) {
    for (const ref of [entry.ref as string, ...(entry.dependsOn as string[])]) {
      if (!refs.has(ref)) throw new Error(`The SBOM names ${ref} as a dependency but does not list it.`);
    }
  }

  const body: Json = {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    version: 1,
    metadata: {
      authors: [{ name: project.creator }],
      component: {
        type: 'application',
        'bom-ref': rootRef,
        name: project.name,
        version: all.version,
        description: all.description,
        authors: [{ name: project.creator }],
        licenses: licenses(project.license),
        copyright: project.copyright,
        purl: rootRef,
        externalReferences: [{ type: 'vcs', url: project.repository }],
      },
      properties: [
        ...properties({ 'written-by': 'scripts/sbom.ts (npm run sbom)', 'notices-for-people': NOTICES_FILE }),
        ...project.usedBy.map((user) => ({ name: 'blurt:used-by', value: `${user.name} (${user.url}): ${user.how}` })),
      ],
    },
    components,
    dependencies,
  };

  // No date and a number made from the contents: the same inputs give the same file.
  const digest = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const serialNumber = `urn:uuid:${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
  const { bomFormat, specVersion, ...rest } = body;
  return `${JSON.stringify({ bomFormat, specVersion, serialNumber, ...rest }, null, 2)}\n`;
}

// ---------------------------------------------------------------------------------------------
// THIRD-PARTY-NOTICES.md

function table(head: string[], rows: string[][]): string {
  const cell = (text: string) => text.replace(/\|/g, '\\|');
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`)].join('\n');
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`;
}

/** Packages that exist once per kind of computer are shown as one line. */
function platformFamily(p: NpmPackage): string | undefined {
  if (p.optional !== true) return undefined;
  const cut = p.name.search(/-(aix|android|darwin|freebsd|linux|netbsd|openbsd|openharmony|sunos|wasm32|win32)-/);
  return cut < 0 ? undefined : `${p.name.slice(0, cut)}-*`;
}

/** The notices for people, as the text of THIRD-PARTY-NOTICES.md. */
export function noticesText(root: string = ROOT): string {
  const all = inventory(root);
  const { project, engine, onnxruntime, models, tools, material } = all.components;

  // Licence texts are printed once each, at the end, in the order they are first needed.
  const texts = new Map<string, { users: string[]; notes: Set<string> }>();
  const cite = (file: string | undefined, user: string, note?: string): string => {
    if (file === undefined) return '';
    const entry = texts.get(file) ?? { users: [], notes: new Set<string>() };
    if (!entry.users.includes(user)) entry.users.push(user);
    if (note !== undefined) entry.notes.add(note);
    texts.set(file, entry);
    return `Licence text: section 5, "${file}".`;
  };

  const lines: string[] = [];
  const add = (...text: string[]) => void lines.push(...text);
  const describe = (part: Part) => {
    add(`### ${part.name}`, '');
    add(`- Version: ${part.version}`);
    add(`- Licence: ${part.license}${part.licenseUrl === undefined ? '' : ` (${part.licenseUrl})`}`);
    if (part.copyright !== undefined) add(`- Copyright: ${part.copyright}`);
    add(`- Source: ${part.source}`);
    if (part.note !== undefined) add(`- What it is: ${part.note}`);
    if (part.evidence !== undefined) add(`- How it is known to be there: ${part.evidence}`);
    const cited = cite(part.licenseFile, part.name, part.licenseNote);
    if (cited !== '') add(`- ${cited}`);
    add('');
  };

  const shippedNpm = all.packages.filter((p) => p.dev !== true);
  const helperNpm = all.packages.filter((p) => p.dev === true && p.extra?.shipped !== undefined);
  const buildNpm = all.packages.filter((p) => p.dev === true);

  add(`# Third-party notices for ${project.name}`, '');
  add(`${project.name} ${all.version}. Created by ${project.creator}. ${project.copyright}.`);
  add(`${project.name}'s own code is under the ${project.license} licence; see the file LICENSE.`);
  add(project.repository, '');
  add(`This file lists the software and data made by other people that ${project.name} contains or is built with, and their licences.`);
  add(`It is written by \`npm run sbom\` (scripts/sbom.ts) from package-lock.json, models.json and third-party/components.json. Do not change it by hand.`);
  add(`The same list for programs is ${SBOM_FILE} (CycloneDX 1.6).`, '');
  add('1. In the extension', '2. Speech models (downloaded, not in the extension)', '3. Used to build and test (not in the extension)', '4. Other material', '5. Licence texts', '');

  // 1 -----------------------------------------------------------------------------------------
  add('## 1. In the extension', '');
  add(`Besides ${project.name}'s own code, the extension contains the speech engine, what is compiled into it, and a few lines of helper code from two build tools.`, '');
  add(
    table(
      ['Part', 'Version', 'Licence'],
      [
        ...shippedNpm.map((p) => [p.name, p.version, p.license]),
        ...engine.components.map((part) => [`in the engine: ${part.name}`, part.version, part.license]),
        ...onnxruntime.components.map((part) => [`in ONNX Runtime: ${part.name}`, part.version, part.license]),
        ...helperNpm.map((p) => [`helper code: ${p.name}`, p.version, p.license]),
      ],
    ),
    '',
  );

  add('## 1.1 The speech engine', '');
  for (const p of shippedNpm) {
    add(`### ${p.name}`, '');
    add(`- Version: ${p.version}`);
    add(`- Licence: ${p.license}`);
    if (p.extra?.copyright !== undefined) add(`- Copyright: ${p.extra.copyright}`);
    if (p.extra?.source !== undefined) add(`- Source: ${p.extra.source}`);
    if (p.resolved !== undefined) add(`- Package: ${p.resolved}`);
    if (p.extra?.shipped !== undefined) add(`- What it is: ${p.extra.shipped}`);
    if (p.extra?.changed !== undefined) add(`- Changed by ${project.name}: ${p.extra.changed}`);
    add(`- ${cite(p.extra?.licenseFile, p.name, p.extra?.licenseNote)}`, '');
  }

  add('## 1.2 Compiled into the speech engine', '', engine.about, '');
  for (const part of engine.components) describe(part);

  add('## 1.3 What ONNX Runtime is built from', '', onnxruntime.about, '');
  for (const part of onnxruntime.components) describe(part);

  add('## 1.4 Helper code from the build tools', '');
  for (const p of helperNpm) {
    add(`### ${p.name}`, '');
    add(`- Version: ${p.version}`);
    add(`- Licence: ${p.license}`);
    if (p.extra?.copyright !== undefined) add(`- Copyright: ${p.extra.copyright}`);
    add(`- What it is: ${p.extra?.shipped ?? ''}`);
    add(`- ${cite(p.extra?.licenseFile, p.name, p.extra?.licenseNote)}`, '');
  }

  // 2 -----------------------------------------------------------------------------------------
  add('## 2. Speech models (downloaded, not in the extension)', '', models.about, '');
  add(table(['Model', 'Size', 'Licence'], all.models.map((model) => [model.label, megabytes(model.bytes), models.license])), '');
  add(`- Copyright: ${models.copyright}`);
  add(`- Stated in: ${models.source}`);
  add(`- ${models.note}`);
  add(`- ${cite(models.licenseFile, 'the speech models')}`, '');

  // 3 -----------------------------------------------------------------------------------------
  add('## 3. Used to build and test (not in the extension)', '');
  add('npm packages, as fixed in package-lock.json. A name ending in `-*` stands for one package per kind of computer; npm installs the one that fits.', '');
  const rows: string[][] = [];
  const families = new Map<string, NpmPackage[]>();
  for (const p of buildNpm) {
    const family = platformFamily(p);
    if (family === undefined) {
      rows.push([p.name, p.version, p.license]);
    } else if (families.has(family)) {
      families.get(family)!.push(p);
    } else {
      const members = [p];
      families.set(family, members);
      rows.push([family, p.version, p.license]);
    }
  }
  for (const row of rows) {
    const members = families.get(row[0] ?? '');
    if (members === undefined) continue;
    for (const key of ['version', 'license'] as const) {
      if (new Set(members.map((p) => p[key])).size > 1) throw new Error(`The packages ${row[0]} differ in ${key}; list them one by one.`);
    }
    row[0] = `${row[0]} (${members.length} packages)`;
  }
  add(table(['Package', 'Version', 'Licence'], rows), '');
  add(tools.about, '');
  add(table(['Tool', 'Version', 'Licence', 'What for'], tools.components.map((part) => [part.name, part.version, part.license, part.note ?? ''])), '');

  // 4 -----------------------------------------------------------------------------------------
  add('## 4. Other material', '');
  for (const item of material) add(`- ${item.name}: ${item.note}`);
  add('');

  // 5 -----------------------------------------------------------------------------------------
  add('## 5. Licence texts', '');
  add('Each text is copied from the project it belongs to, at the version named above.', '');
  for (const [file, entry] of texts) {
    add(`### ${file}`, '', `Applies to: ${entry.users.join('; ')}.`);
    for (const note of entry.notes) add('', note);
    add('', '```text', licenseText(root, file), '```', '');
  }

  const used = new Set(texts.keys());
  for (const file of fs.readdirSync(path.join(root, 'third-party', 'licenses'))) {
    if (!used.has(file)) throw new Error(`third-party/licenses/${file} belongs to nothing in third-party/components.json. Remove it or name it there.`);
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

// ---------------------------------------------------------------------------------------------

/** The files as they should be, by name. */
export function written(root: string = ROOT): Record<string, string> {
  return { [SBOM_FILE]: sbomJson(root), [NOTICES_FILE]: noticesText(root) };
}

/** Names of the files on disk that differ from what would be written now. */
export function outOfDate(root: string = ROOT): string[] {
  return Object.entries(written(root))
    .filter(([file, text]) => !fs.existsSync(path.join(root, file)) || unix(fs.readFileSync(path.join(root, file), 'utf8')) !== text)
    .map(([file]) => file);
}

if (path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const stale = outOfDate();
    if (stale.length > 0) {
      console.error(`Out of date: ${stale.join(', ')}. Run "npm run sbom".`);
      process.exit(1);
    }
    console.log(`${SBOM_FILE} and ${NOTICES_FILE} are up to date.`);
  } else {
    for (const [file, text] of Object.entries(written())) {
      fs.writeFileSync(path.join(ROOT, file), text);
      console.log(`${file}: ${(text.length / 1000).toFixed(0)} kB`);
    }
  }
}
