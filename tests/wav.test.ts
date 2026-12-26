import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trimEnd } from '../src/audio/silence.ts';
import { readWav, writeWav } from '../src/audio/wav.ts';

/** Builds a WAV file by hand: header, optional extra chunk, then the samples as given bytes. */
function wav(options: { format: number; channels: number; rate: number; bits: number; data: Uint8Array; extra?: boolean; extensible?: number }): Uint8Array {
  const fmtSize = options.extensible === undefined ? 16 : 40;
  const extra = options.extra ? 8 + 5 + 1 : 0; // an odd-sized chunk plus its padding byte
  const bytes = new Uint8Array(12 + 8 + fmtSize + extra + 8 + options.data.length);
  const view = new DataView(bytes.buffer);
  const put = (at: number, text: string) => [...text].forEach((char, i) => view.setUint8(at + i, char.charCodeAt(0)));
  put(0, 'RIFF');
  view.setUint32(4, bytes.length - 8, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  view.setUint32(16, fmtSize, true);
  view.setUint16(20, options.format, true);
  view.setUint16(22, options.channels, true);
  view.setUint32(24, options.rate, true);
  view.setUint32(28, (options.rate * options.channels * options.bits) / 8, true);
  view.setUint16(32, (options.channels * options.bits) / 8, true);
  view.setUint16(34, options.bits, true);
  if (options.extensible !== undefined) {
    view.setUint16(36, 22, true);
    view.setUint16(38, options.bits, true);
    view.setUint16(44, options.extensible, true);
  }
  let at = 20 + fmtSize;
  if (options.extra) {
    put(at, 'LIST');
    view.setUint32(at + 4, 5, true);
    at += 8 + 6;
  }
  put(at, 'data');
  view.setUint32(at + 4, options.data.length, true);
  bytes.set(options.data, at + 8);
  return bytes;
}

function int16(values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 2);
  const view = new DataView(bytes.buffer);
  values.forEach((value, i) => view.setInt16(i * 2, value, true));
  return bytes;
}

test('16-bit mono', () => {
  const { sampleRate, samples } = readWav(wav({ format: 1, channels: 1, rate: 16000, bits: 16, data: int16([0, 16384, -32768, 32767]) }));
  assert.equal(sampleRate, 16000);
  assert.deepEqual([...samples], [0, 0.5, -1, 32767 / 32768]);
});

test('two channels are averaged to one', () => {
  const { samples } = readWav(wav({ format: 1, channels: 2, rate: 44100, bits: 16, data: int16([16384, 0, -16384, -16384]) }));
  assert.deepEqual([...samples], [0.25, -0.5]);
});

test('chunks before the audio are skipped, including odd-sized ones', () => {
  const { samples } = readWav(wav({ format: 1, channels: 1, rate: 8000, bits: 16, data: int16([16384]), extra: true }));
  assert.deepEqual([...samples], [0.5]);
});

test('8-bit, 24-bit and 32-bit whole numbers', () => {
  assert.deepEqual([...readWav(wav({ format: 1, channels: 1, rate: 8000, bits: 8, data: new Uint8Array([128, 192, 0]) })).samples], [0, 0.5, -1]);
  assert.deepEqual([...readWav(wav({ format: 1, channels: 1, rate: 8000, bits: 24, data: new Uint8Array([0, 0, 0x40, 0, 0, 0x80]) })).samples], [0.5, -1]);
  const data = new Uint8Array(4);
  new DataView(data.buffer).setInt32(0, 1073741824, true);
  assert.deepEqual([...readWav(wav({ format: 1, channels: 1, rate: 8000, bits: 32, data })).samples], [0.5]);
});

test('32-bit floating point, plain and in the extended header form', () => {
  const data = new Uint8Array(8);
  new DataView(data.buffer).setFloat32(0, 0.25, true);
  new DataView(data.buffer).setFloat32(4, -0.75, true);
  assert.deepEqual([...readWav(wav({ format: 3, channels: 1, rate: 48000, bits: 32, data })).samples], [0.25, -0.75]);
  assert.deepEqual([...readWav(wav({ format: 0xfffe, extensible: 3, channels: 1, rate: 48000, bits: 32, data })).samples], [0.25, -0.75]);
});

test('a data length that runs past the end of the file is cut to what is there', () => {
  const bytes = wav({ format: 1, channels: 1, rate: 16000, bits: 16, data: int16([100, 200, 300]) });
  new DataView(bytes.buffer).setUint32(40, 0xffffffff, true);
  assert.equal(readWav(bytes).samples.length, 3);
});

test('what is not a readable WAV file is refused with a reason', () => {
  assert.throws(() => readWav(new Uint8Array([1, 2, 3])), /Not a WAV file/);
  assert.throws(() => readWav(new TextEncoder().encode('RIFF____WAVE')), /no format chunk/);
  assert.throws(() => readWav(wav({ format: 85, channels: 1, rate: 44100, bits: 16, data: new Uint8Array(4) })), /Unsupported WAV encoding/);
});

test('writing and reading back gives the same sound', () => {
  const samples = Float32Array.from([0, 0.5, -0.5, 1, -1]);
  const back = readWav(writeWav(samples, 16000));
  assert.equal(back.sampleRate, 16000);
  back.samples.forEach((value, i) => assert.ok(Math.abs(value - samples[i]!) < 1 / 16384));
});

test('the quiet end of a recording is cut, keeping a short tail', () => {
  const rate = 16000;
  const samples = new Float32Array(rate * 3);
  for (let i = rate * 0.5; i < rate * 1.5; i++) samples[i] = Math.sin(i * 0.3) * 0.5; // sound from 0.5 s to 1.5 s
  for (let i = 0; i < samples.length; i++) samples[i] = samples[i]! + Math.sin(i * 1.7) * 0.001; // faint noise throughout
  const cut = trimEnd(samples, rate, 0.15);
  assert.ok(Math.abs(cut.length / rate - 1.65) < 0.02, `ended at ${cut.length / rate} s`);
  assert.equal(trimEnd(new Float32Array(1000), rate, 0.15).length, 1000); // pure silence is left alone
});
