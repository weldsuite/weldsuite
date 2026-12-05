import { describe, expect, it } from 'vitest';
import { Mp4Muxer, muxMp4, muxMp4Parts, type Mp4Sample } from './mux';

interface Box {
  type: string;
  start: number;
  size: number;
  /** Where the payload starts (after the header). */
  body: number;
  children: Box[];
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl', 'edts']);

/** Parses boxes between `from` and `to`, descending into containers (and the sample entry list). */
function parseBoxes(bytes: Uint8Array, from: number, to: number): Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Box[] = [];
  let p = from;
  while (p < to) {
    let size = view.getUint32(p);
    const type = String.fromCharCode(...bytes.subarray(p + 4, p + 8));
    let header = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(p + 8));
      header = 16;
    }
    expect(size, `${type} size`).toBeGreaterThanOrEqual(header);
    expect(p + size, `${type} fits its parent`).toBeLessThanOrEqual(to);
    const b: Box = { type, start: p, size, body: p + header, children: [] };
    if (CONTAINERS.has(type)) b.children = parseBoxes(bytes, b.body, p + size);
    // Full box header and entry count, then sample entries.
    else if (type === 'stsd') b.children = parseBoxes(bytes, b.body + 8, p + size);
    else if (type === 'dref') b.children = parseBoxes(bytes, b.body + 8, p + size);
    // A visual sample entry's fixed part is 78 bytes, then its boxes.
    else if (type === 'avc1') b.children = parseBoxes(bytes, b.body + 78, p + size);
    out.push(b);
    p += size;
  }
  expect(p).toBe(to);
  return out;
}

function find(boxes: Box[], path: string): Box {
  const [head, ...rest] = path.split('/');
  const b = boxes.find((x) => x.type === head);
  if (!b) throw new Error(`no ${head}`);
  return rest.length ? find(b.children, rest.join('/')) : b;
}

function has(boxes: Box[], path: string): boolean {
  try {
    find(boxes, path);
    return true;
  } catch {
    return false;
  }
}

/** The u32 entries of a table box after its full-box header and entry count. */
function table(bytes: Uint8Array, b: Box, width: number): number[][] {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const count = view.getUint32(b.body + 4);
  const rows: number[][] = [];
  for (let i = 0; i < count; i++) rows.push(Array.from({ length: width }, (_, k) => view.getUint32(b.body + 8 + (i * width + k) * 4)));
  return rows;
}

const AVCC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x64, 0, 0x28, 1, 0, 2, 0x68, 0xee]);

function samples(n: number, keyEvery = 30): Mp4Sample[] {
  return Array.from({ length: n }, (_, i) => ({
    data: new Uint8Array([0, 0, 0, 3, i % 256, (i * 7) % 256, i % 2 ? 0x41 : 0x65].slice(0, 4 + (i % 3) + 1)),
    timestamp: Math.round((i * 1_000_000) / 30),
    duration: Math.round(1_000_000 / 30),
    key: i % keyEvery === 0,
  }));
}

describe('mp4', () => {
  it('writes ftyp, moov and mdat with sample tables that point at the samples', () => {
    const list = samples(95);
    const bytes = muxMp4({ width: 1920, height: 1080, description: AVCC }, list);
    const boxes = parseBoxes(bytes, 0, bytes.length);
    expect(boxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('isom');

    const view = new DataView(bytes.buffer);
    const mvhd = find(boxes, 'moov/mvhd');
    expect(view.getUint32(mvhd.body + 12)).toBe(1000);
    // 95 frames at 30 fps, in milliseconds.
    expect(view.getUint32(mvhd.body + 16)).toBe(3167);

    const tkhd = find(boxes, 'moov/trak/tkhd');
    expect(view.getUint32(tkhd.start + tkhd.size - 8)).toBe(1920 * 65536);
    expect(view.getUint32(tkhd.start + tkhd.size - 4)).toBe(1080 * 65536);
    expect(String.fromCharCode(...bytes.subarray(find(boxes, 'moov/trak/mdia/hdlr').body + 8, find(boxes, 'moov/trak/mdia/hdlr').body + 12))).toBe('vide');

    const avc1 = find(boxes, 'moov/trak/mdia/minf/stbl/stsd/avc1');
    expect(view.getUint16(avc1.body + 24)).toBe(1920);
    expect(view.getUint16(avc1.body + 26)).toBe(1080);
    const avcC = find(avc1.children, 'avcC');
    expect([...bytes.subarray(avcC.body, avcC.start + avcC.size)]).toEqual([...AVCC]);

    const stbl = 'moov/trak/mdia/minf/stbl';
    const stts = table(bytes, find(boxes, `${stbl}/stts`), 2);
    expect(stts.reduce((n, [count]) => n + count!, 0)).toBe(95);
    // 1/30 s in 90 kHz ticks, every frame.
    expect(stts.every(([, delta]) => delta === 3000)).toBe(true);
    expect(table(bytes, find(boxes, `${stbl}/stss`), 1).map(([k]) => k)).toEqual([1, 31, 61, 91]);
    expect(has(boxes, `${stbl}/ctts`)).toBe(false);
    expect(has(boxes, 'moov/trak/edts')).toBe(false);

    const stsz = find(boxes, `${stbl}/stsz`);
    expect(view.getUint32(stsz.body + 8)).toBe(95);
    const sizes = Array.from({ length: 95 }, (_, i) => view.getUint32(stsz.body + 12 + i * 4));
    expect(sizes).toEqual(list.map((s) => s.data.length));
    expect(table(bytes, find(boxes, `${stbl}/stsc`), 3)).toEqual([[1, 95, 1]]);

    // The chunk offset is the first sample's first byte, and the samples follow one another.
    const [[offset]] = table(bytes, find(boxes, `${stbl}/stco`), 1) as [[number]];
    const mdat = find(boxes, 'mdat');
    expect(offset).toBe(mdat.body);
    let p = offset;
    for (const s of list) {
      expect([...bytes.subarray(p, p + s.data.length)]).toEqual([...s.data]);
      p += s.data.length;
    }
    expect(p).toBe(bytes.length);
  });

  it('collects VideoEncoder output: chunks, the avcC from the metadata, durations from the timestamps', () => {
    const muxer = new Mp4Muxer({ width: 640, height: 360 });
    const list = samples(10, 5);
    list.forEach((s, i) => {
      muxer.addChunk(
        { type: s.key ? 'key' : 'delta', timestamp: s.timestamp, duration: null, byteLength: s.data.length, copyTo: (dest) => dest.set(s.data) },
        i === 0 ? { decoderConfig: { description: AVCC.buffer.slice(0), codedWidth: 1280, codedHeight: 720 } } : undefined,
      );
    });
    expect(muxer.sampleCount).toBe(10);
    const parts = muxer.finishParts();
    const bytes = muxMp4(
      { width: 1280, height: 720, description: AVCC },
      list.map(({ duration: _d, ...rest }) => rest),
    );
    const joined = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
    let o = 0;
    for (const x of parts) {
      joined.set(x, o);
      o += x.length;
    }
    expect([...joined]).toEqual([...bytes]);
    const boxes = parseBoxes(bytes, 0, bytes.length);
    const stts = table(bytes, find(boxes, 'moov/trak/mdia/minf/stbl/stts'), 2);
    // The last sample, with nothing after it, keeps the length of the one before.
    expect(stts.reduce((n, [count, delta]) => n + count! * delta!, 0)).toBe(10 * 3000);
    const avc1 = find(boxes, 'moov/trak/mdia/minf/stbl/stsd/avc1');
    expect(new DataView(bytes.buffer).getUint16(avc1.body + 24)).toBe(1280);
  });

  it('writes composition offsets and an edit list when frames are reordered', () => {
    // Decode order I P B B with presentation order I B B P.
    const t = (f: number) => Math.round((f * 1_000_000) / 25);
    const list: Mp4Sample[] = [0, 3, 1, 2].map((f, i) => ({ data: new Uint8Array([0, 0, 0, 1, f]), timestamp: t(f), key: i === 0 }));
    const bytes = muxMp4({ width: 320, height: 240, description: AVCC, timescale: 25 }, list);
    const boxes = parseBoxes(bytes, 0, bytes.length);
    const stbl = 'moov/trak/mdia/minf/stbl';
    expect(table(bytes, find(boxes, `${stbl}/stts`), 2)).toEqual([[4, 1]]);
    const ctts = table(bytes, find(boxes, `${stbl}/ctts`), 2).flatMap(([count, off]) => Array<number>(count!).fill(off!));
    // Presentation = decode + offset − shift: 0, 3, 1, 2.
    const shift = new DataView(bytes.buffer).getInt32(find(boxes, 'moov/trak/edts/elst').body + 12);
    expect([0, 1, 2, 3].map((dts, i) => dts + ctts[i]! - shift)).toEqual([0, 3, 1, 2]);
  });

  it('refuses to finish without a decoder configuration', () => {
    const muxer = new Mp4Muxer({ width: 2, height: 2 });
    muxer.addSample({ data: new Uint8Array([1]), timestamp: 0, key: true });
    expect(() => muxer.finish()).toThrow();
    expect(muxMp4Parts({ width: 2, height: 2, description: AVCC }, [])).toHaveLength(3);
  });
});
