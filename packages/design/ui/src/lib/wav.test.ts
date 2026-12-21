import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WAV_SAMPLE_RATE,
  WavError,
  encodeWav,
  floatToInt16,
  mixToMono,
  normalizeToWav,
  wavBytesFor,
} from './wav';

afterEach(() => {
  vi.unstubAllGlobals();
});

const ascii = (view: DataView, offset: number, length: number) =>
  String.fromCharCode(...Array.from({ length }, (_, i) => view.getUint8(offset + i)));

describe('floatToInt16', () => {
  it('maps the ends of the range to the ends of a signed 16-bit integer', () => {
    expect(floatToInt16(1)).toBe(32767);
    expect(floatToInt16(-1)).toBe(-32768);
    expect(floatToInt16(0)).toBe(0);
  });

  it('clamps what is out of range and treats NaN as silence', () => {
    expect(floatToInt16(3.5)).toBe(32767);
    expect(floatToInt16(-7)).toBe(-32768);
    expect(floatToInt16(Number.NaN)).toBe(0);
  });

  it('rounds to the nearest integer', () => {
    expect(floatToInt16(0.5)).toBe(16384);
    expect(floatToInt16(-0.5)).toBe(-16384);
  });
});

describe('mixToMono', () => {
  it('averages the channels', () => {
    const mono = mixToMono([new Float32Array([1, 0.5, -1]), new Float32Array([0, 0.5, -1])]);
    expect(Array.from(mono)).toEqual([0.5, 0.5, -1]);
  });

  it('returns a mono clip as it is, and nothing for no channels', () => {
    const only = new Float32Array([0.25]);
    expect(mixToMono([only])).toBe(only);
    expect(mixToMono([])).toHaveLength(0);
  });
});

describe('encodeWav', () => {
  it('writes the 44-byte header the server checks: RIFF/WAVE, PCM, 1 channel, 16 kHz, 16 bit', () => {
    const buffer = encodeWav(new Float32Array([0, 1, -1]));
    const view = new DataView(buffer);

    expect(buffer.byteLength).toBe(44 + 6);
    expect(ascii(view, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 6);
    expect(ascii(view, 8, 4)).toBe('WAVE');
    expect(ascii(view, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint32(28, true)).toBe(32_000);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(view, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(6);
  });

  it('writes the samples little-endian after the header', () => {
    const view = new DataView(encodeWav(new Float32Array([0, 1, -1])));
    expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([0, 32767, -32768]);
    // 32767 = 0x7fff, low byte first.
    expect([view.getUint8(46), view.getUint8(47)]).toEqual([0xff, 0x7f]);
  });

  it('is a valid empty file for no samples', () => {
    const view = new DataView(encodeWav(new Float32Array(0)));
    expect(view.byteLength).toBe(44);
    expect(view.getUint32(40, true)).toBe(0);
  });

  it('sizes a 60 second clip under the 2.0 MB the server takes', () => {
    expect(wavBytesFor(60)).toBe(44 + 60 * WAV_SAMPLE_RATE * 2);
    expect(wavBytesFor(60)).toBeLessThanOrEqual(2_000_000);
  });
});

/** Stand-ins for the browser's Web Audio classes: a decoded clip of `seconds`, rendered to a ramp of 16 kHz samples. */
function stubWebAudio(options: { seconds?: number; decodeFails?: boolean } = {}) {
  const seconds = options.seconds ?? 1;
  const decoded = { length: Math.round(seconds * 44_100), duration: seconds };
  const offlineArgs: number[][] = [];
  // Like the browser, rendering stops at the offline context's length.
  const render = vi.fn(async () => {
    const frames = offlineArgs.at(-1)?.[1] ?? Math.ceil(seconds * 16_000);
    const channel = new Float32Array(frames).fill(0.5);
    return { numberOfChannels: 1, getChannelData: () => channel };
  });
  class FakeContext {
    decodeAudioData = vi.fn(async () => {
      if (options.decodeFails) throw new DOMException('bad', 'EncodingError');
      return decoded;
    });
    close = vi.fn(async () => undefined);
  }
  class FakeOffline {
    destination = {};
    constructor(...args: number[]) {
      offlineArgs.push(args);
    }
    createBufferSource() {
      return { buffer: null, connect: vi.fn(), start: vi.fn() };
    }
    startRendering = render;
  }
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('OfflineAudioContext', FakeOffline);
  return { offlineArgs };
}

describe('normalizeToWav', () => {
  it('renders in a mono 16 kHz offline context and returns the WAV with its length', async () => {
    const { offlineArgs } = stubWebAudio({ seconds: 2 });
    const result = await normalizeToWav(new Blob([new Uint8Array([1, 2, 3])]), 60_000);

    expect(offlineArgs).toEqual([[1, 32_000, 16_000]]);
    expect(result.durationMs).toBe(2000);
    expect(result.wav.type).toBe('audio/wav');
    expect(result.wav.size).toBe(wavBytesFor(2));
  });

  it('refuses a clip past the limit before resampling it', async () => {
    const { offlineArgs } = stubWebAudio({ seconds: 61 });
    await expect(normalizeToWav(new ArrayBuffer(8), 60_000)).rejects.toMatchObject({ code: 'too_long' });
    expect(offlineArgs).toHaveLength(0);
  });

  it('cuts a recording that ran past the limit to the limit when asked to trim', async () => {
    // A recorder stopped at 60 s flushes a little later.
    const { offlineArgs } = stubWebAudio({ seconds: 60.18 });
    const result = await normalizeToWav(new ArrayBuffer(8), 60_000, { trim: true });

    expect(offlineArgs).toEqual([[1, 960_000, 16_000]]);
    expect(result.durationMs).toBe(60_000);
    expect(result.wav.size).toBe(wavBytesFor(60));
  });

  it('says so when the browser cannot decode the file', async () => {
    stubWebAudio({ decodeFails: true });
    await expect(normalizeToWav(new ArrayBuffer(8), 60_000)).rejects.toMatchObject({ code: 'decode_failed' });
  });

  it('says so when the browser has no Web Audio', async () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    await expect(normalizeToWav(new ArrayBuffer(8), 60_000)).rejects.toBeInstanceOf(WavError);
    await expect(normalizeToWav(new ArrayBuffer(8), 60_000)).rejects.toMatchObject({ code: 'unsupported' });
  });
});
