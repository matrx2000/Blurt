/**
 * Word error rate: how many word changes (replace, drop, add) turn the reference text into what the
 * model wrote, divided by the number of reference words. Case and punctuation are removed first.
 *
 * Numbers and spellings are NOT unified: "5" against "five" or "colour" against "color" count as
 * errors. The error list shows them, so they can be judged by eye.
 */

export type ErrorKind = 'replaced' | 'dropped' | 'added';

export interface WordError {
  kind: ErrorKind;
  /** Reference word (empty for an added word). */
  expected: string;
  /** Word the model wrote (empty for a dropped word). */
  got: string;
}

export interface Score {
  /** Words in the reference. */
  words: number;
  replaced: number;
  dropped: number;
  added: number;
  errors: WordError[];
}

/** Lower case, no punctuation, single spaces. Apostrophes inside words stay ("don't"). */
export function normalise(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, ' ') // everything that is not a letter, digit or apostrophe
    .replace(/(^|\s)'+|'+(?=\s|$)/g, '$1') // apostrophes used as quotes
    .trim();
  return cleaned ? cleaned.split(/\s+/) : [];
}

export function score(reference: string, hypothesis: string): Score {
  const ref = normalise(reference);
  const hyp = normalise(hypothesis);
  const rows = ref.length + 1;
  const cols = hyp.length + 1;
  // cost[i][j]: fewest changes to turn the first i reference words into the first j model words.
  const cost = new Uint32Array(rows * cols);
  for (let i = 0; i < rows; i++) cost[i * cols] = i;
  for (let j = 0; j < cols; j++) cost[j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const same = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      cost[i * cols + j] = Math.min(
        cost[(i - 1) * cols + (j - 1)]! + same,
        cost[(i - 1) * cols + j]! + 1,
        cost[i * cols + (j - 1)]! + 1,
      );
    }
  }

  // Walk back from the end to name each change.
  const errors: WordError[] = [];
  let i = ref.length;
  let j = hyp.length;
  while (i > 0 || j > 0) {
    const here = cost[i * cols + j]!;
    if (i > 0 && j > 0) {
      const same = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      if (cost[(i - 1) * cols + (j - 1)]! + same === here) {
        if (same) errors.push({ kind: 'replaced', expected: ref[i - 1]!, got: hyp[j - 1]! });
        i--;
        j--;
        continue;
      }
    }
    if (i > 0 && cost[(i - 1) * cols + j]! + 1 === here) {
      errors.push({ kind: 'dropped', expected: ref[i - 1]!, got: '' });
      i--;
      continue;
    }
    errors.push({ kind: 'added', expected: '', got: hyp[j - 1]! });
    j--;
  }
  errors.reverse();

  return {
    words: ref.length,
    replaced: errors.filter((error) => error.kind === 'replaced').length,
    dropped: errors.filter((error) => error.kind === 'dropped').length,
    added: errors.filter((error) => error.kind === 'added').length,
    errors,
  };
}

/** Error rate over many recordings: all errors divided by all reference words. */
export function errorRate(scores: Score[]): number {
  const words = scores.reduce((sum, item) => sum + item.words, 0);
  const wrong = scores.reduce((sum, item) => sum + item.replaced + item.dropped + item.added, 0);
  return words === 0 ? 0 : wrong / words;
}

export function describeError(error: WordError): string {
  if (error.kind === 'replaced') return `${error.expected} → ${error.got}`;
  if (error.kind === 'dropped') return `−${error.expected}`;
  return `+${error.got}`;
}

/** Middle value. */
export function median(values: number[]): number {
  return percentile(values, 50);
}

/** Percentile with straight-line blending between the two nearest values. */
export function percentile(values: number[], percent: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const position = ((sorted.length - 1) * percent) / 100;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low);
}
