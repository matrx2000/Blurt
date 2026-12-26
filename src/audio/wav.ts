/** Reads WAV files (uncompressed) into mono samples between -1 and 1. */

export interface Recording {
  sampleRate: number;
  /** Mono; several channels are averaged. */
  samples: Float32Array;
}

const PCM = 1;
const FLOAT = 3;
const EXTENSIBLE = 0xfffe;

export function readWav(bytes: Uint8Array): Recording {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || tag(view, 0) !== 'RIFF' || tag(view, 8) !== 'WAVE') {
    throw new Error('Not a WAV file.');
  }

  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let dataAt = -1;
  let dataBytes = 0;

  // A WAV file is a list of labelled chunks; only "fmt " and "data" matter here.
  let at = 12;
  while (at + 8 <= bytes.length) {
    const name = tag(view, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (name === 'fmt ') {
      if (size < 16) throw new Error('WAV format chunk is too short.');
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      // The extended form keeps the real format a little further in.
      if (format === EXTENSIBLE && size >= 26) format = view.getUint16(body + 24, true);
    } else if (name === 'data') {
      dataAt = body;
      // Some recorders write a wrong length (for example 0xFFFFFFFF while streaming).
      dataBytes = Math.min(size, bytes.length - body);
      break;
    }
    at = body + size + (size % 2); // chunks are padded to an even length
  }

  if (!channels || !sampleRate) throw new Error('WAV file has no format chunk.');
  if (dataAt < 0) throw new Error('WAV file has no audio data.');
  const read = reader(view, format, bits);
  const width = bits / 8;
  const frames = Math.floor(dataBytes / (width * channels));
  const samples = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) {
      sum += read(dataAt + (frame * channels + channel) * width);
    }
    samples[frame] = sum / channels;
  }
  return { sampleRate, samples };
}

/** Writes mono samples as a 16-bit WAV file. */
export function writeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const put = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  put(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, PCM, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  put(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }
  return bytes;
}

function reader(view: DataView, format: number, bits: number): (offset: number) => number {
  if (format === PCM) {
    if (bits === 8) return (offset) => (view.getUint8(offset) - 128) / 128;
    if (bits === 16) return (offset) => view.getInt16(offset, true) / 32768;
    if (bits === 24) {
      return (offset) =>
        ((view.getInt8(offset + 2) << 16) | (view.getUint8(offset + 1) << 8) | view.getUint8(offset)) / 8388608;
    }
    if (bits === 32) return (offset) => view.getInt32(offset, true) / 2147483648;
  }
  if (format === FLOAT) {
    if (bits === 32) return (offset) => view.getFloat32(offset, true);
    if (bits === 64) return (offset) => view.getFloat64(offset, true);
  }
  throw new Error(`Unsupported WAV encoding (format ${format}, ${bits} bits). Use uncompressed PCM.`);
}

function tag(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}
