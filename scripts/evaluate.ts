/**
 * Scores the speech models on a folder of recordings.
 *
 *   npm run evaluate -- [--dir eval/recordings] [--models base,medium-streaming,small-streaming]
 *                       [--threads 4] [--pace real|fast] [--interval 0.5] [--release-after 0.15]
 *                       [--set name=value …] [--words "Croatia,Zagreb"] [--name my-run]
 *
 * The folder holds WAV files; next to each one a .txt file with the same name holds what was said.
 * A WAV file without a .txt is timed but not scored.
 *
 * For every model it reports the word error rate and how long the text takes to arrive after the key
 * would have been released (median and 95th percentile), and it lists every wrong word.
 *
 * --pace real (default) feeds the audio at speaking speed, as a held key would, so the wait after
 * release is the real one. --pace fast feeds everything at once; quicker, but the timing then says
 * how long the whole recording takes, not how long the user waits.
 *
 * --release-after is how many seconds after the last word the key is released: the quiet end of each
 * recording is cut to that length (default 0.15). Use "file" to play each recording to its end.
 *
 * --set passes a setting to the engine as it is (may be repeated), for example
 * --set decode_incomplete_lines=false.
 *
 * --words gives the engine a list of names and terms to prefer, the way the extension's "My words"
 * does, to see what such a list gains and what it costs on other recordings.
 *
 * --threads limits how many processor threads the engine may use, to get a rough idea of a smaller
 * machine. It is a limit on this machine, not a measurement of another one.
 *
 * Each model runs in its own process, so memory figures do not mix.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { resample } from '../src/audio/resample.ts';
import { trimEnd } from '../src/audio/silence.ts';
import { readWav } from '../src/audio/wav.ts';
import { MODELS, modelById } from '../src/engine/models.ts';
import { SAMPLE_RATE, type ModelInfo } from '../src/engine/types.ts';
import { readWords } from '../src/engine/words.ts';
import { describeError, errorRate, median, percentile, score, type Score } from '../src/eval/wer.ts';

interface Take {
  file: string;
  seconds: number;
  /** Milliseconds from release to text. */
  waitMs: number;
  /** Part of that spent in the engine's last pass. */
  finalPassMs: number;
  longestPassMs: number;
  passes: number;
  text: string;
  reference: string | null;
  score: Score | null;
}

interface ModelRun {
  model: string;
  loadMs: number;
  residentBytes: number;
  engineBytes: number | null;
  takes: Take[];
}

const root = path.resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  options: {
    dir: { type: 'string', default: 'eval/recordings' },
    models: { type: 'string', default: MODELS.map((model) => model.id).join(',') },
    threads: { type: 'string' },
    pace: { type: 'string', default: 'real' },
    interval: { type: 'string', default: '0.5' },
    'release-after': { type: 'string', default: '0.15' },
    set: { type: 'string', multiple: true, default: [] },
    words: { type: 'string', default: '' },
    name: { type: 'string' },
    child: { type: 'string' },
    json: { type: 'string' },
  },
});
const folder = path.resolve(root, values.dir);
const pace = values.pace === 'fast' ? 'fast' : 'real';
const interval = Number(values.interval);
const threads = values.threads ? Number(values.threads) : undefined;
const releaseAfter = values['release-after'] === 'file' ? undefined : Number(values['release-after']);
const realCores = os.cpus().length;
const settings: Record<string, string> = Object.fromEntries(
  values.set.map((pair) => {
    const at = pair.indexOf('=');
    if (at < 1) throw new Error(`--set needs name=value, got "${pair}".`);
    return [pair.slice(0, at), pair.slice(at + 1)];
  }),
);

if (values.child) {
  await runOne(modelById(values.child), values.json!);
} else {
  runAll();
}

// ───────────────────────────── one process per model ─────────────────────────────

function runAll(): void {
  const recordings = listRecordings();
  if (recordings.length === 0) {
    console.error(`No WAV files in ${folder}.`);
    process.exit(1);
  }
  const models = values.models.split(',').map((id) => modelById(id.trim()));
  const outFolder = path.join(root, 'eval', 'results');
  fs.mkdirSync(outFolder, { recursive: true });
  const stamp = values.name ?? new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);

  const runs: ModelRun[] = [];
  for (const model of models) {
    const jsonPath = path.join(outFolder, `${stamp}.${model.id}.json`);
    const args = [import.meta.filename, '--child', model.id, '--json', jsonPath, '--dir', folder, '--pace', pace, '--interval', String(interval), '--release-after', values['release-after']];
    if (threads) args.push('--threads', String(threads));
    for (const pair of values.set) args.push('--set', pair);
    if (values.words) args.push('--words', values.words);
    const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
    if (result.status !== 0) {
      console.error(`${model.label} failed (exit code ${result.status}).`);
      continue;
    }
    runs.push(JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as ModelRun);
  }

  const report = buildReport(runs);
  const reportPath = path.join(outFolder, `${stamp}.md`);
  fs.writeFileSync(reportPath, report);
  console.log(`\n${report}\nSaved to ${reportPath}`);
}

async function runOne(model: ModelInfo, jsonPath: string): Promise<void> {
  if (threads) {
    // The engine asks the operating system how many processor threads there are and uses them all;
    // it has no setting for this. Answering with fewer is the only way to hold it back.
    const all = os.cpus();
    os.cpus = () => all.slice(0, threads);
  }
  // Imported only now, so that the limit above is in place before the engine starts.
  const { MoonshineEngine } = await import('../src/engine/moonshine.ts');
  const engine = new MoonshineEngine(
    model,
    async (file) => new Uint8Array(fs.readFileSync(path.join(root, 'models', model.id, file.name))),
    { updateInterval: interval, settings },
  );

  const words = readWords(values.words);
  engine.setWords(words);

  const recordings = listRecordings();
  console.error(`\n${model.label}: loading…${words.length ? ` (preferring ${words.length} words)` : ''}`);
  const loadStarted = performance.now();
  await engine.load(() => {});
  const loadMs = performance.now() - loadStarted;

  // One unscored run first: the targets are for a warm model.
  await dictate(engine, load16k(recordings[0]!), 'fast');

  const takes: Take[] = [];
  for (const file of recordings) {
    const pcm = load16k(file);
    const { text, waitMs } = await dictate(engine, pcm, pace);
    const stats = engine.stats();
    const referencePath = file.replace(/\.wav$/i, '.txt');
    const reference = fs.existsSync(referencePath) ? fs.readFileSync(referencePath, 'utf8').trim() : null;
    takes.push({
      file: path.basename(file),
      seconds: pcm.length / SAMPLE_RATE,
      waitMs,
      finalPassMs: stats.finalPassMs,
      longestPassMs: stats.longestPassMs,
      passes: stats.passes,
      text,
      reference,
      score: reference === null ? null : score(reference, text),
    });
    console.error(`  ${path.basename(file)}  ${(pcm.length / SAMPLE_RATE).toFixed(1)} s  wait ${Math.round(waitMs)} ms  ${JSON.stringify(text.slice(0, 90))}`);
  }

  const run: ModelRun = {
    model: model.id,
    loadMs,
    residentBytes: process.memoryUsage().rss,
    engineBytes: (await engine.engineMemory()) ?? null,
    takes,
  };
  fs.writeFileSync(jsonPath, JSON.stringify(run, null, 2));
  await engine.dispose();
  process.exit(0); // the engine's worker threads would keep the process alive
}

/** Plays one recording into the engine and returns the text and how long the user would wait. */
async function dictate(
  engine: { start(): void; pushAudio(pcm: Float32Array): void; stop(): Promise<string> },
  pcm: Float32Array,
  how: 'real' | 'fast',
): Promise<{ text: string; waitMs: number }> {
  const chunk = Math.round(SAMPLE_RATE * 0.04); // 40 ms pieces, about what a microphone delivers
  engine.start();
  const started = performance.now();
  let fed = 0;
  while (fed < pcm.length) {
    if (how === 'real') {
      // Only audio that "has been spoken" by now may go in. If the engine was busy and fell behind,
      // several pieces are due at once, exactly as they would queue up behind a busy worker.
      const due = Math.min(pcm.length, Math.floor(((performance.now() - started) / 1000) * SAMPLE_RATE));
      if (due - fed < chunk && due < pcm.length) {
        await sleep(10);
        continue;
      }
    }
    const end = Math.min(pcm.length, fed + chunk);
    engine.pushAudio(pcm.subarray(fed, end));
    fed = end;
  }
  // The key is released when the recording ends. In real pace that moment is fixed by the clock, so
  // any backlog counts as waiting time.
  const released = how === 'real' ? started + (pcm.length / SAMPLE_RATE) * 1000 : performance.now();
  const text = await engine.stop();
  return { text, waitMs: Math.max(0, performance.now() - released) };
}

// ───────────────────────────── report ─────────────────────────────

function buildReport(runs: ModelRun[]): string {
  const lines: string[] = [];
  const first = runs[0];
  const count = first ? first.takes.length : 0;
  const scored = first ? first.takes.filter((take) => take.score).length : 0;
  const seconds = first ? first.takes.map((take) => take.seconds) : [];
  lines.push(`# Evaluation ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`);
  lines.push('');
  lines.push(`- Recordings: ${count} from \`${path.relative(root, folder).replaceAll('\\', '/')}\` (${scored} with reference text), ${seconds.length ? `${Math.min(...seconds).toFixed(1)}–${Math.max(...seconds).toFixed(1)} s, median ${median(seconds).toFixed(1)} s` : 'none'}`);
  lines.push(`- Machine: ${os.cpus()[0]?.model.trim() ?? 'unknown processor'}, ${realCores} processor threads${threads ? `, engine limited to ${threads}` : ''}; Node ${process.version}; no graphics card used`);
  lines.push(`- Pace: ${pace === 'real' ? 'speaking speed (wait = release to text, engine only, without browser or microphone)' : 'all at once (wait = time for the whole recording)'}; engine looks at new audio every ${interval} s; key released ${releaseAfter === undefined ? 'at the end of each file' : `${releaseAfter} s after the last word`}`);
  if (values.set.length > 0) lines.push(`- Engine settings: ${values.set.join(', ')}`);
  lines.push('');
  lines.push('| Model | Download | Load | Word error rate | Wait median | Wait 95th pct | Wait longest | Longest pass while speaking | Memory |');
  lines.push('|---|---|---|---|---|---|---|---|---|');
  for (const run of runs) {
    const model = modelById(run.model);
    const waits = run.takes.map((take) => take.waitMs);
    const scores = run.takes.flatMap((take) => (take.score ? [take.score] : []));
    const words = scores.reduce((sum, item) => sum + item.words, 0);
    const wrong = scores.reduce((sum, item) => sum + item.replaced + item.dropped + item.added, 0);
    lines.push(
      `| ${model.label} | ${(model.bytes / 1e6).toFixed(0)} MB | ${(run.loadMs / 1000).toFixed(1)} s | ` +
        `${scores.length ? `${(errorRate(scores) * 100).toFixed(1)} % (${wrong} of ${words} words)` : 'not scored'} | ` +
        `${Math.round(median(waits))} ms | ${Math.round(percentile(waits, 95))} ms | ${Math.round(Math.max(...waits))} ms | ` +
        `${Math.round(Math.max(...run.takes.map((take) => take.longestPassMs)))} ms | ${(run.residentBytes / 1e6).toFixed(0)} MB |`,
    );
  }
  lines.push('');
  lines.push('Memory is the whole process (model, engine and Node itself) after the last recording.');

  for (const run of runs) {
    lines.push('');
    lines.push(`## ${modelById(run.model).label}: errors`);
    lines.push('');
    const wrongTakes = run.takes.filter((take) => take.score && take.score.errors.length > 0);
    if (wrongTakes.length === 0) lines.push(run.takes.some((take) => take.score) ? 'No errors.' : 'Nothing was scored.');
    for (const take of wrongTakes) {
      lines.push(`- **${take.file}** (${take.score!.errors.length} of ${take.score!.words} words): ${take.score!.errors.map(describeError).join(', ')}`);
      lines.push(`  - said: ${take.reference}`);
      lines.push(`  - got: ${take.text}`);
    }
  }

  lines.push('');
  lines.push('## Every recording');
  lines.push('');
  lines.push(`| Recording | Length | ${runs.map((run) => `${modelById(run.model).label} wait`).join(' | ')} |`);
  lines.push(`|---|---|${runs.map(() => '---').join('|')}|`);
  for (let index = 0; index < count; index++) {
    const take = first!.takes[index]!;
    lines.push(`| ${take.file} | ${take.seconds.toFixed(1)} s | ${runs.map((run) => `${Math.round(run.takes[index]?.waitMs ?? Number.NaN)} ms`).join(' | ')} |`);
  }
  lines.push('');
  return lines.join('\n');
}

// ───────────────────────────── helpers ─────────────────────────────

function listRecordings(): string[] {
  if (!fs.existsSync(folder)) return [];
  return fs
    .readdirSync(folder)
    .filter((name) => /\.wav$/i.test(name))
    .sort()
    .map((name) => path.join(folder, name));
}

function load16k(file: string): Float32Array {
  const recording = readWav(new Uint8Array(fs.readFileSync(file)));
  const pcm = resample(recording.samples, recording.sampleRate, SAMPLE_RATE);
  return releaseAfter === undefined ? pcm : trimEnd(pcm, SAMPLE_RATE, releaseAfter);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
