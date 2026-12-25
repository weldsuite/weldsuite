// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { exifDate, localWallClock, readExif, readMovie, readPhotoMetadata } from './photo-metadata';

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const u16 = (n: number) => [n >> 8, n & 0xff];
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)];

type Value = { type: 2; text: string } | { type: 4; long: number } | { type: 5; ratios: [number, number][] };

/** One TIFF directory at `offset`, big-endian, with its long values behind it. */
function directory(offset: number, entries: [tag: number, value: Value][]): number[] {
  const bytesOf = (value: Value) => {
    if (value.type === 2) return [...ascii(value.text), 0];
    if (value.type === 4) return u32(value.long);
    return value.ratios.flatMap(([top, bottom]) => [...u32(top), ...u32(bottom)]);
  };
  const countOf = (value: Value, size: number) => (value.type === 5 ? value.ratios.length : value.type === 4 ? 1 : size);
  const heads: number[] = [];
  const tail: number[] = [];
  const tailAt = offset + 2 + entries.length * 12 + 4;
  for (const [tag, value] of entries) {
    const bytes = bytesOf(value);
    heads.push(...u16(tag), ...u16(value.type), ...u32(countOf(value, bytes.length)));
    if (bytes.length <= 4) heads.push(...bytes, ...new Array<number>(4 - bytes.length).fill(0));
    else {
      heads.push(...u32(tailAt + tail.length));
      tail.push(...bytes);
    }
  }
  return [...u16(entries.length), ...heads, ...u32(0), ...tail];
}

const text = (value: string): Value => ({ type: 2, text: value });

function jpeg({ make = 'Google', model = 'Pixel 9', taken = '2026:12:24 20:15:00', south = false, zero = false } = {}): Uint8Array<ArrayBuffer> {
  const EXIF = 200;
  const GPS = 300;
  const tiff = new Array<number>(450).fill(0);
  const put = (at: number, bytes: number[]) => tiff.splice(at, bytes.length, ...bytes);
  put(0, [0x4d, 0x4d, ...u16(42), ...u32(8)]);
  put(8, directory(8, [[0x010f, text(make)], [0x0110, text(model)], [0x8769, { type: 4, long: EXIF }], [0x8825, { type: 4, long: GPS }]]));
  put(EXIF, directory(EXIF, [[0x9003, text(taken)]]));
  const ratios = (degrees: number): Value => ({ type: 5, ratios: zero ? [[0, 1], [0, 1], [0, 1]] : [[degrees, 1], [30, 1], [0, 1]] });
  put(GPS, directory(GPS, [[1, text(south ? 'S' : 'N')], [2, ratios(52)], [3, text('E')], [4, ratios(5)]]));
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...u16(tiff.length + 8), ...ascii('Exif'), 0, 0, ...tiff]);
}

function box(name: string, ...content: number[]): number[] {
  return [...u32(content.length + 8), ...ascii(name), ...content];
}

describe('readExif', () => {
  it('reads when, where and with what a photo was taken', () => {
    expect(readExif(jpeg())).toEqual({ takenAt: '2026-12-24T20:15:00.000Z', camera: 'Google Pixel 9', latitude: 52.5, longitude: 5.5 });
  });

  it('puts the south below zero', () => {
    expect(readExif(jpeg({ south: true })).latitude).toBe(-52.5);
  });

  it('names a camera once', () => {
    expect(readExif(jpeg({ make: 'Canon', model: 'Canon EOS R6' })).camera).toBe('Canon EOS R6');
  });

  it('leaves out a place of zeros and a clock that was never set', () => {
    const metadata = readExif(jpeg({ zero: true, taken: '0000:00:00 00:00:00' }));
    expect(metadata.latitude).toBeUndefined();
    expect(metadata.longitude).toBeUndefined();
    expect(metadata.takenAt).toBeUndefined();
  });

  it('says nothing about a file without EXIF, or one that is cut off', () => {
    expect(readExif(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 1, 2, 3]))).toEqual({});
    const whole = jpeg();
    for (let length = 0; length < whole.length; length += 7) expect(() => readExif(whole.subarray(0, length))).not.toThrow();
  });
});

describe('exifDate', () => {
  it('knows a date that does not exist', () => {
    expect(exifDate('2026:02:31 10:00:00')).toBeUndefined();
    expect(exifDate('2026:02:28 10:00:00')).toBe('2026-02-28T10:00:00.000Z');
  });
});

describe('readMovie', () => {
  it('prefers the local time a phone writes', () => {
    const moov = new Uint8Array(box('moov', ...box('mvhd', ...u32(0), ...u32(4_000_000_000)), ...ascii('2026-07-01T09:30:00+0200')));
    expect(readMovie(moov).takenAt).toBe('2026-07-01T09:30:00.000Z');
  });

  it('reads the date of the movie header, and ignores one that is not set', () => {
    const at = Date.UTC(2026, 6, 1, 9, 30);
    const header = (seconds: number) => new Uint8Array(box('moov', ...box('mvhd', ...u32(0), ...u32(seconds), ...new Array<number>(92).fill(0))));
    expect(readMovie(header(at / 1000 + 2_082_844_800)).takenAt).toBe(localWallClock(new Date(at)));
    expect(readMovie(header(0))).toEqual({});
  });
});

describe('readPhotoMetadata', () => {
  it('finds the movie box behind the media', async () => {
    const bytes = new Uint8Array([...box('ftyp', 1, 2, 3, 4), ...box('mdat', ...new Array<number>(500).fill(7)), ...box('moov', ...ascii('2026-07-01T09:30:00+02:00'))]);
    const file = new File([bytes], 'clip.mov', { type: 'video/quicktime', lastModified: 0 });
    expect((await readPhotoMetadata(file)).takenAt).toBe('2026-07-01T09:30:00.000Z');
  });

  it('falls back on the date of the file', async () => {
    const lastModified = Date.UTC(2020, 0, 2);
    const file = new File(['nothing'], 'scan.png', { type: 'image/png', lastModified });
    expect(await readPhotoMetadata(file)).toEqual({ takenAt: localWallClock(new Date(lastModified)) });
  });
});
