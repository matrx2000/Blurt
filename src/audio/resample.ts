/**
 * Streaming sample-rate converter (for example 48 kHz or 44.1 kHz microphone audio to the 16 kHz the
 * speech models expect).
 *
 * Every output sample is a weighted sum of the input samples around it. The weights are a low-pass
 * filter (a windowed sinc) that removes everything above the new rate's limit before samples are
 * dropped; without it, high tones would fold back into the speech band as noise.
 *
 * Audio can arrive in pieces of any size: the result is the same as converting it in one go.
 */

/** Zero crossings of the filter on each side; more means a sharper filter and more work. */
const ZERO_CROSSINGS = 16;
/** Positions between two input samples the filter is prepared for; values in between are blended. */
const PHASES = 256;
/** Pass band as a share of the lower rate's limit, leaving room for the filter to fall off. */
const PASS_BAND = 0.92;

export class Resampler {
  readonly inRate: number;
  readonly outRate: number;
  /** Input samples per output sample. */
  private readonly step: number;
  /** Filter reach in input samples on each side of the centre. */
  private readonly reach: number;
  /** (PHASES + 1) rows of 2 * reach weights. */
  private readonly weights: Float32Array;
  /** Input samples not yet fully used; pending[0] is input sample number `first`. */
  private pending = new Float32Array(0);
  private first = 0;
  /** Number of the next output sample. */
  private next = 0;
  /** Input samples received so far. */
  private received = 0;

  constructor(inRate: number, outRate: number) {
    if (!(inRate > 0) || !(outRate > 0)) throw new Error(`Cannot resample from ${inRate} Hz to ${outRate} Hz.`);
    this.inRate = inRate;
    this.outRate = outRate;
    this.step = inRate / outRate;
    // Cutoff in cycles per input sample: half the lower of the two rates, a little inside.
    const cutoff = 0.5 * Math.min(1, outRate / inRate) * PASS_BAND;
    this.reach = Math.ceil(ZERO_CROSSINGS / (2 * cutoff));
    this.weights = buildWeights(cutoff, this.reach);
  }

  /** Converts the next piece of audio. The returned array is new and owned by the caller. */
  process(input: Float32Array): Float32Array {
    if (this.inRate === this.outRate) {
      this.received += input.length;
      return input.slice();
    }
    const joined = new Float32Array(this.pending.length + input.length);
    joined.set(this.pending);
    joined.set(input, this.pending.length);
    this.received += input.length;

    const { step, reach, weights } = this;
    const end = this.first + joined.length; // one past the last input sample we hold
    const out = new Float32Array(Math.ceil(input.length / step) + 2);
    let made = 0;
    for (;;) {
      const centre = this.next * step;
      const whole = Math.floor(centre);
      if (whole + reach >= end) break; // the filter still needs samples that have not arrived
      const position = (centre - whole) * PHASES;
      const phase = Math.floor(position);
      const blend = position - phase;
      const rowA = phase * 2 * reach;
      const rowB = rowA + 2 * reach;
      let sum = 0;
      for (let tap = 0; tap < 2 * reach; tap++) {
        const index = whole - reach + 1 + tap - this.first;
        if (index < 0) continue; // before the very first sample: silence
        const weight = weights[rowA + tap]! * (1 - blend) + weights[rowB + tap]! * blend;
        sum += joined[index]! * weight;
      }
      out[made++] = sum;
      this.next++;
    }

    // Keep only what the next output sample can still reach back to.
    const keepFrom = Math.max(this.first, Math.floor(this.next * step) - reach + 1);
    this.pending = joined.slice(Math.min(joined.length, keepFrom - this.first));
    this.first = Math.max(keepFrom, this.first);
    if (this.pending.length === 0) this.first = end;
    return out.subarray(0, made).slice();
  }

  /** Returns the samples still held back at the end of a recording and resets the converter. */
  flush(): Float32Array {
    if (this.inRate === this.outRate) {
      this.reset();
      return new Float32Array(0);
    }
    const expected = Math.ceil(this.received / this.step);
    const tail = this.process(new Float32Array(this.reach + 1));
    const missing = Math.max(0, Math.min(tail.length, expected - (this.next - tail.length)));
    this.reset();
    return tail.slice(0, missing);
  }

  reset(): void {
    this.pending = new Float32Array(0);
    this.first = 0;
    this.next = 0;
    this.received = 0;
  }
}

/** Converts a whole recording at once. */
export function resample(input: Float32Array, inRate: number, outRate: number): Float32Array {
  if (inRate === outRate) return input;
  const converter = new Resampler(inRate, outRate);
  const body = converter.process(input);
  const tail = converter.flush();
  const out = new Float32Array(body.length + tail.length);
  out.set(body);
  out.set(tail, body.length);
  return out;
}

function buildWeights(cutoff: number, reach: number): Float32Array {
  const taps = 2 * reach;
  const weights = new Float32Array((PHASES + 1) * taps);
  for (let phase = 0; phase <= PHASES; phase++) {
    const fraction = phase / PHASES;
    let total = 0;
    for (let tap = 0; tap < taps; tap++) {
      // Distance in input samples from this tap to the point being computed.
      const distance = tap - reach + 1 - fraction;
      const weight = sinc(2 * cutoff * distance) * blackman(distance / reach);
      weights[phase * taps + tap] = weight;
      total += weight;
    }
    // A steady signal must keep its level exactly.
    for (let tap = 0; tap < taps; tap++) weights[phase * taps + tap] = weights[phase * taps + tap]! / total;
  }
  return weights;
}

function sinc(x: number): number {
  if (Math.abs(x) < 1e-9) return 1;
  const angle = Math.PI * x;
  return Math.sin(angle) / angle;
}

/** Blackman window over -1 … 1; zero outside. */
function blackman(x: number): number {
  if (Math.abs(x) >= 1) return 0;
  return 0.42 + 0.5 * Math.cos(Math.PI * x) + 0.08 * Math.cos(2 * Math.PI * x);
}
