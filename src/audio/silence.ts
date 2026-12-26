/**
 * Cuts the quiet end off a recording, so that it stops shortly after the last word, as it does when
 * a key is released right after speaking. Recordings made with a recorder usually run on for a
 * moment; with that silence left in, the engine has already finished before "release" and the
 * measured wait looks better than it is.
 */

const WINDOW_SECONDS = 0.01;
/** A window counts as sound when it is louder than this share of the loudest window. */
const RELATIVE_LEVEL = 0.03;

export function trimEnd(samples: Float32Array, sampleRate: number, keepSeconds: number): Float32Array {
  const window = Math.max(1, Math.round(sampleRate * WINDOW_SECONDS));
  const count = Math.floor(samples.length / window);
  if (count === 0) return samples;
  const levels = new Float32Array(count);
  let loudest = 0;
  for (let index = 0; index < count; index++) {
    let sum = 0;
    for (let i = index * window; i < (index + 1) * window; i++) sum += samples[i]! * samples[i]!;
    levels[index] = Math.sqrt(sum / window);
    if (levels[index]! > loudest) loudest = levels[index]!;
  }
  if (loudest === 0) return samples;
  let last = count - 1;
  while (last > 0 && levels[last]! < loudest * RELATIVE_LEVEL) last--;
  const end = Math.min(samples.length, (last + 1) * window + Math.round(keepSeconds * sampleRate));
  return samples.subarray(0, end);
}
