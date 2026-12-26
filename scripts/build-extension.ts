/**
 * Builds the browser extension into dist/chrome and dist/firefox.
 *
 *   npm run build:ext
 *   npm run build:ext -- --bundle-models=small-streaming     puts the model files inside the
 *                                                            extension, so nothing is downloaded
 *
 * Everything the extension runs is inside these folders (scripts, the speech engine's .wasm file);
 * nothing is loaded from the internet. Only model files may be downloaded, as data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import { modelById } from '../src/engine/models.ts';
import { EMBEDDERS } from '../src/ext/embed-protocol.ts';
import { noTextCode, textCodeIn, withoutTextCode } from './no-text-code.ts';
import { inventory, noticesText } from './sbom.ts';

type Browser = 'chrome' | 'firefox';

const root = path.resolve(import.meta.dirname, '..');
/** Who made Blurt and where it lives; kept in third-party/components.json. */
const project = inventory(root).components.project;
const source = path.join(root, 'src', 'ext');
const version = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version;
const bundled = (process.argv.find((arg) => arg.startsWith('--bundle-models='))?.split('=')[1] ?? '')
  .split(',')
  .filter((id) => id !== '')
  .map(modelById);

for (const browser of ['chrome', 'firefox'] as const) {
  const out = path.join(root, 'dist', browser);
  fs.rmSync(out, { recursive: true, force: true });

  // The pages: settings, and the page that holds microphone and model (Chrome: hidden "offscreen"
  // page; Firefox: the side panel).
  await build({
    configFile: false,
    root: source,
    base: './',
    logLevel: 'warn',
    // Extensions may not build code from text; see scripts/no-text-code.ts.
    plugins: [noTextCode()],
    worker: { format: 'es', plugins: () => [noTextCode()] },
    build: {
      outDir: out,
      emptyOutDir: true,
      target: 'es2023',
      rollupOptions: {
        // embed.html: the microphone button other add-ons show in their own pages (Firefox only).
        input: ['options.html', 'diary.html', ...(browser === 'chrome' ? ['host.html'] : ['panel.html', 'embed.html'])].map((page) => path.join(source, page)),
        onwarn(warning, warn) {
          // The engine also carries code for Node; the browser build leaves it out, which is right.
          if (/externalized for browser compatibility/.test(warning.message)) return;
          warn(warning);
        },
      },
    },
  });

  // Scripts the browser wants as one plain file each.
  const single = [['content', 'content.ts'], ['background', `background-${browser}.ts`]];
  for (const [name, entry] of single) {
    await build({
      configFile: false,
      root: source,
      publicDir: false,
      logLevel: 'warn',
      build: {
        outDir: out,
        emptyOutDir: false,
        target: 'es2023',
        lib: { entry: path.join(source, entry!), formats: ['iife'], name: 'blurt', fileName: () => `${name}.js` },
      },
    });
  }

  checkScripts(out);

  fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest(browser), null, 2)}\n`);
  // Blurt's licence and the licences of everything inside the extension go with it; the settings
  // page links to both. The mark at the start tells the browser that the text is UTF-8.
  fs.writeFileSync(path.join(out, 'LICENSE.txt'), `\uFEFF${fs.readFileSync(path.join(root, 'LICENSE'), 'utf8')}`);
  fs.writeFileSync(path.join(out, 'THIRD-PARTY-NOTICES.txt'), `\uFEFF${noticesText(root)}`);
  for (const model of bundled) {
    fs.cpSync(path.join(root, 'models', model.id), path.join(out, 'models', model.id), { recursive: true });
  }
  console.log(`dist/${browser}: ${megabytes(folderSize(out))}${bundled.length > 0 ? ` (with ${bundled.map((model) => model.id).join(', ')})` : ''}`);
}

function manifest(browser: Browser): Record<string, unknown> {
  const common = {
    manifest_version: 3,
    name: 'Blurt',
    version,
    description: 'Hold, speak, release: your words are typed into the text field. Speech is turned into text on your computer; nothing is sent anywhere.',
    homepage_url: project.repository,
    icons: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 128: 'icons/icon-128.png' },
    action: { default_title: browser === 'chrome' ? 'Blurt settings' : 'Show or hide the Blurt panel', default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' } },
    options_ui: { page: 'options.html', open_in_tab: true },
    // The button and the hotkeys must be there on whatever page has a text field.
    content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'], all_frames: true, match_about_blank: true, run_at: 'document_idle' }],
    // Only for downloading the model files.
    host_permissions: ['https://download.moonshine.ai/*'],
    // The speech engine is WebAssembly; without this the browser refuses to start it.
    content_security_policy: { extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'" },
  };
  if (browser === 'chrome') {
    return {
      ...common,
      minimum_chrome_version: '116',
      background: { service_worker: 'background.js' },
      // storage: settings. offscreen: the hidden page that holds microphone and model.
      permissions: ['storage', 'offscreen'],
      // Lets the engine's threads share memory.
      cross_origin_embedder_policy: { value: 'require-corp' },
      cross_origin_opener_policy: { value: 'same-origin' },
    };
  }
  return {
    ...common,
    // Shown by Firefox as the add-on's maker. Chrome has no such entry for a person's name.
    author: project.creator,
    developer: { name: project.creator, url: project.repository },
    background: { scripts: ['background.js'] },
    permissions: ['storage'],
    // Holds microphone and model. Firefox gives an add-on the microphone only in a visible panel.
    sidebar_action: {
      default_panel: 'panel.html',
      default_title: 'Blurt',
      default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' },
      open_at_install: true,
    },
    // The microphone button that the add-ons named here may show inside their own pages.
    web_accessible_resources: [{ resources: ['embed.html'], extension_ids: EMBEDDERS }],
    // Lets you give the panel a key of your own under "Manage Extension Shortcuts"; none is set here.
    commands: { _execute_sidebar_action: { description: 'Show or hide the Blurt panel' } },
    browser_specific_settings: {
      gecko: { id: 'blurt@local-dictation', strict_min_version: '128.0', data_collection_permissions: { required: ['none'] } },
    },
  };
}

/**
 * The browser would refuse the extension's scripts if any of them built code from text. A copy of
 * the engine's loader that went into the build unchanged is fixed here; anything else stops the build.
 */
function checkScripts(folder: string): void {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) {
      checkScripts(full);
      continue;
    }
    if (!/\.m?js$/.test(entry.name)) continue;
    let code = fs.readFileSync(full, 'utf8');
    if (/^moonshine-.*\.mjs$/.test(entry.name) && code.includes('new Function(')) {
      code = withoutTextCode(code);
      fs.writeFileSync(full, code);
    }
    const found = textCodeIn(code);
    if (found !== '') throw new Error(`${path.relative(root, full)} builds code from text (${found}…); an extension may not do that.`);
  }
}

function folderSize(folder: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    total += entry.isDirectory() ? folderSize(full) : fs.statSync(full).size;
  }
  return total;
}

function megabytes(bytes: number): string {
  return `${(bytes / 1e6).toFixed(1)} MB`;
}
