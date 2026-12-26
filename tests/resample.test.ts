import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Resampler, resample } from '../src/audio/resample.ts';

function tone(hz: number, rate: number, seconds: number, level = 1): Float32Array {
  const out = new Float32Array(Math.round(rate * seconds));
  for (let i = 0; i < out.length; i++) out[i] = level * Math.sin((2 * Math.PI * hz * i) / rate);
  return out;
}

/** Root mean square of the middle of a signal (the edges fade in and out). */
function level(samples: Float32Array): number {
  const from = Math.floor(samples.length * 0.1);
  const to = Math.floor(samples.length * 0.9);
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / (to - from));
}

function decibels(ratio: number): number {
  return 20 * Math.log10(ratio);
}

for (const rate of [48000, 44100, 22050, 8000]) {
  test(`a 1 kHz tone from ${rate} Hz arrives as the same 1 kHz tone at 16 kHz`, () => {
    const out = resample(tone(1000, rate, 1), rate, 16000);
    assert.equal(out.length, 16000);
    const expected = tone(1000, 16000, 1);
    let worst = 0;
    for (let i = 1000; i < 15000; i++) worst = Math.max(worst, Math.abs(out[i]! - expected[i]!));
    assert.ok(worst < 0.002, `largest difference ${worst}`);
  });
}

test('tones the new rate cannot carry are removed, not folded into the speech band', () => {
  for (const hz of [9000, 10000, 12000, 15000, 20000]) {
    const out = resample(tone(hz, 48000, 1), 48000, 16000);
    const loss = decibels(level(out) / Math.SQRT1_2);
    assert.ok(loss < -50, `${hz} Hz is only ${loss.toFixed(1)} dB down`);
  }
});

test('speech frequencies keep their level', () => {
  for (const hz of [100, 300, 1000, 3000, 6000]) {
    const out = resample(tone(hz, 48000, 1), 48000, 16000);
    const change = decibels(level(out) / Math.SQRT1_2);
    assert.ok(Math.abs(change) < 0.1, `${hz} Hz changed by ${change.toFixed(3)} dB`);
  }
});

test('a steady level stays exactly that level', () => {
  const out = resample(new Float32Array(48000).fill(0.5), 48000, 16000);
  for (let i = 200; i < out.length - 200; i++) assert.ok(Math.abs(out[i]! - 0.5) < 1e-5);
});

test('audio arriving in pieces of any size gives the same result as all at once', () => {
  const input = tone(440, 44100, 0.7);
  for (let i = 0; i < input.length; i++) input[i] = input[i]! * 0.5 + 0.3 * Math.sin(i * 0.37) + ((i * 7919) % 100) / 1000;
  const whole = resample(input, 44100, 16000);

  for (const size of [1, 128, 441, 882, 5000]) {
    const converter = new Resampler(44100, 16000);
    const parts: Float32Array[] = [];
    for (let at = 0; at < input.length; at += size) parts.push(converter.process(input.subarray(at, at + size)));
    parts.push(converter.flush());
    const joined = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      joined.set(part, at);
      at += part.length;
    }
    assert.equal(joined.length, whole.length, `pieces of ${size}`);
    for (let i = 0; i < whole.length; i++) assert.equal(joined[i], whole[i], `pieces of ${size}, sample ${i}`);
  }
});

test('the length matches the duration', () => {
  assert.equal(resample(new Float32Array(48000 * 5), 48000, 16000).length, 80000);
  assert.equal(resample(new Float32Array(44100 * 5), 44100, 16000).length, 80000);
  assert.equal(resample(new Float32Array(1), 48000, 16000).length, 1);
  assert.equal(resample(new Float32Array(0), 48000, 16000).length, 0);
});

test('the same rate passes through untouched, and the converter can be used again after a flush', () => {
  const input = tone(500, 16000, 0.1);
  assert.deepEqual(resample(input, 16000, 16000), input);

  const converter = new Resampler(48000, 16000);
  const first = [...converter.process(tone(500, 48000, 0.2)), ...converter.flush()];
  const second = [...converter.process(tone(500, 48000, 0.2)), ...converter.flush()];
  assert.deepEqual(second, first);
});

test('impossible rates are refused', () => {
  assert.throws(() => new Resampler(0, 16000));
  assert.throws(() => new Resampler(48000, Number.NaN));
});
