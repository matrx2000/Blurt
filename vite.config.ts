import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import { noTextCode } from './scripts/no-text-code.ts';

/**
 * The engine runs on several processor threads that share memory. Browsers only allow that on pages
 * that shut themselves off from other sites with these two headers ("cross-origin isolation").
 */
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

const modelsFolder = path.resolve(import.meta.dirname, 'models');

/** Serves the downloaded model files at /models/…, without copying 600 MB into the build. */
function serveModels(): Plugin {
  const handle = (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const url = (request.url ?? '').split('?')[0] ?? '';
    if (!url.startsWith('/models/')) return next();
    const file = path.resolve(modelsFolder, decodeURIComponent(url.slice('/models/'.length)));
    if (!file.startsWith(modelsFolder + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      response.statusCode = 404;
      response.end('Not found');
      return;
    }
    response.setHeader('Content-Type', 'application/octet-stream');
    response.setHeader('Content-Length', fs.statSync(file).size);
    response.setHeader('Cache-Control', 'no-store');
    for (const [name, value] of Object.entries(isolation)) response.setHeader(name, value);
    fs.createReadStream(file).pipe(response);
  };
  return {
    name: 'serve-models',
    configureServer: (server) => void server.middlewares.use(handle),
    configurePreviewServer: (server) => void server.middlewares.use(handle),
  };
}

export default defineConfig({
  // The test page runs the engine exactly as the extension does; see scripts/no-text-code.ts.
  plugins: [serveModels(), noTextCode()],
  server: { headers: isolation, port: 5173, strictPort: true },
  preview: { headers: isolation, port: 4173, strictPort: true },
  // The engine finds its .wasm file and its thread script next to itself; it must stay as it is.
  optimizeDeps: { exclude: ['@moonshine-ai/moonshine-wasm'] },
  worker: { format: 'es', plugins: () => [noTextCode()] },
  build: { target: 'es2023', outDir: 'dist/page' },
});
