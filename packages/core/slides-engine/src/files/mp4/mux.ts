/**
 * An MP4 (ISO base media file) writer for one H.264 video track, fed with
 * the chunks WebCodecs' `VideoEncoder` gives (configured with
 * `avc: { format: 'avc' }`, so samples are length-prefixed NAL units and the
 * decoder configuration's `description` is the avcC record).
 *
 * The file is laid out for streaming playback: `ftyp`, then the whole
 * `moov` (sample tables), then one `mdat` with every sample in decode
 * order. Composition offsets (`ctts`) and an edit list are written only
 * when the encoder reorders frames; sync samples (`stss`) only when not
 * every sample is a key frame. Large files switch to 64-bit offsets and
 * sizes. No audio track.
 */

/** One encoded video sample. Times are microseconds, as WebCodecs gives them. */
export interface Mp4Sample {
  data: Uint8Array;
  /** Presentation time. */
  timestamp: number;
  /** Absent: until the next sample's time (the last one keeps the one before's). */
  duration?: number;
  key: boolean;
}

export interface Mp4VideoTrack {
  width: number;
  height: number;
  /** The avcC record: `metadata.decoderConfig.description` of the encoder's first output. */
  description: Uint8Array;
  /** Ticks per second of the track's times (default 90000). */
  timescale?: number;
}

/** What `VideoEncoder`'s output callback passes as its chunk (EncodedVideoChunk). */
export interface EncodedChunkLike {
  type: 'key' | 'delta';
  timestamp: number;
  duration: number | null;
  byteLength: number;
  copyTo(destination: Uint8Array): void;
}

/** What `VideoEncoder`'s output callback passes as its metadata. */
export interface EncodedChunkMetadataLike {
  decoderConfig?: {
    description?: ArrayBufferLike | ArrayBufferView;
    codedWidth?: number;
    codedHeight?: number;
  };
}

const MOVIE_TIMESCALE = 1000;
const U32 = 0xffffffff;
/** A frame at 30 fps, for a last sample with nothing to measure its length by (µs). */
const DEFAULT_DURATION = 33_333;

// ---------------------------------------------------------------- bytes

class Bytes {
  private buf = new Uint8Array(256);
  private view = new DataView(this.buf.buffer);
  length = 0;

  private room(n: number): void {
    if (this.length + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.length + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(v: number): this {
    this.room(1);
    this.view.setUint8(this.length, v);
    this.length += 1;
    return this;
  }

  u16(v: number): this {
    this.room(2);
    this.view.setUint16(this.length, v);
    this.length += 2;
    return this;
  }

  i16(v: number): this {
    this.room(2);
    this.view.setInt16(this.length, v);
    this.length += 2;
    return this;
  }

  u32(v: number): this {
    this.room(4);
    this.view.setUint32(this.length, v >>> 0);
    this.length += 4;
    return this;
  }

  i32(v: number): this {
    this.room(4);
    this.view.setInt32(this.length, v);
    this.length += 4;
    return this;
  }

  u64(v: number): this {
    this.u32(Math.floor(v / 0x100000000));
    return this.u32(v % 0x100000000);
  }

  ascii(s: string): this {
    for (let i = 0; i < s.length; i++) this.u8((s.codePointAt(i) ?? 0) & 0x7f);
    return this;
  }

  bytes(b: Uint8Array): this {
    this.room(b.length);
    this.buf.set(b, this.length);
    this.length += b.length;
    return this;
  }

  zeros(n: number): this {
    this.room(n);
    this.buf.fill(0, this.length, this.length + n);
    this.length += n;
    return this;
  }

  done(): Uint8Array {
    return this.buf.slice(0, this.length);
  }
}

function box(type: string, ...content: Uint8Array[]): Uint8Array {
  const size = 8 + content.reduce((n, c) => n + c.length, 0);
  const b = new Bytes().u32(size).ascii(type);
  for (const c of content) b.bytes(c);
  return b.done();
}

function fullBox(type: string, version: number, flags: number, body: (b: Bytes) => void, ...children: Uint8Array[]): Uint8Array {
  const b = new Bytes()
    .u8(version)
    .u8((flags >> 16) & 0xff)
    .u16(flags & 0xffff);
  body(b);
  return box(type, b.done(), ...children);
}

/** The identity transform, as `mvhd` and `tkhd` write it. */
function matrix(b: Bytes): void {
  for (const v of [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000]) b.u32(v);
}

/** Run-length pairs of equal consecutive values. */
function runs(values: readonly number[]): [count: number, value: number][] {
  const out: [number, number][] = [];
  for (const v of values) {
    const last = out[out.length - 1];
    if (last && last[1] === v) last[0]++;
    else out.push([1, v]);
  }
  return out;
}

// ---------------------------------------------------------------- tables

interface Tables {
  /** Decode-time deltas, ticks. */
  durations: number[];
  /** Composition offsets, ticks (all 0 without reordering). */
  offsets: number[];
  /** Ticks of media to skip at the start (edit list), when frames are reordered. */
  shift: number;
  total: number;
}

/** Decode and composition times of samples given in decode order with presentation times. */
function timing(samples: readonly Mp4Sample[], timescale: number): Tables {
  const ticks = (us: number) => Math.round((us * timescale) / 1_000_000);
  const pts = samples.map((s) => ticks(s.timestamp));
  const sorted = [...pts].sort((a, b) => a - b);
  // A sample's own duration where it has one; else up to the next sample in presentation order.
  const lengths = samples.map((s, i) => {
    if (s.duration !== undefined && s.duration > 0) return Math.max(1, ticks(s.duration));
    const at = sorted.indexOf(pts[i]!);
    const next = sorted[at + 1];
    return next !== undefined && next > pts[i]! ? next - pts[i]! : 0;
  });
  for (let i = 0; i < lengths.length; i++) {
    if (!lengths[i]) lengths[i] = lengths[i - 1] || ticks(DEFAULT_DURATION) || 1;
  }
  const reordered = pts.some((p, i) => i > 0 && p < pts[i - 1]!);
  if (!reordered) {
    // Decode times follow presentation times; each lasts until the next one starts.
    const durations = pts.map((p, i) => (i < pts.length - 1 ? Math.max(1, pts[i + 1]! - p) : lengths[i]!));
    return { durations, offsets: pts.map(() => 0), shift: 0, total: durations.reduce((a, b) => a + b, 0) };
  }
  // Frames reordered (B-frames): decode times are the presentation times in order.
  const start = sorted[0]!;
  const dts = sorted.map((t) => t - start);
  const rel = pts.map((t) => t - start);
  const durations = dts.map((t, i) => (i < dts.length - 1 ? Math.max(1, dts[i + 1]! - t) : lengths[lengths.length - 1]!));
  const shift = Math.max(0, ...dts.map((t, i) => t - rel[i]!));
  const offsets = rel.map((t, i) => t - dts[i]! + shift);
  return { durations, offsets, shift, total: durations.reduce((a, b) => a + b, 0) };
}

// ---------------------------------------------------------------- the file

function ftyp(): Uint8Array {
  return box('ftyp', new Bytes().ascii('isom').u32(512).ascii('isom').ascii('iso2').ascii('avc1').ascii('mp41').done());
}

function moov(track: Required<Mp4VideoTrack>, samples: readonly Mp4Sample[], t: Tables, mdatData: number, large: boolean): Uint8Array {
  const ts = track.timescale;
  const movieDuration = Math.round((t.total * MOVIE_TIMESCALE) / ts);
  const long = Math.max(t.total, movieDuration) > U32;
  const v = long ? 1 : 0;
  const time = (b: Bytes, n: number) => (long ? b.u64(n) : b.u32(n));

  const mvhd = fullBox('mvhd', v, 0, (b) => {
    time(b, 0);
    time(b, 0);
    b.u32(MOVIE_TIMESCALE);
    time(b, movieDuration);
    b.u32(0x00010000).u16(0x0100).zeros(10);
    matrix(b);
    b.zeros(24).u32(2);
  });
  const tkhd = fullBox('tkhd', v, 3, (b) => {
    time(b, 0);
    time(b, 0);
    b.u32(1).u32(0);
    time(b, movieDuration);
    b.zeros(8).i16(0).i16(0).i16(0).u16(0);
    matrix(b);
    b.u32(Math.round(track.width * 65536)).u32(Math.round(track.height * 65536));
  });
  const edts = t.shift
    ? box(
        'edts',
        fullBox('elst', 0, 0, (b) => {
          b.u32(1).u32(Math.min(U32, movieDuration)).i32(t.shift).i16(1).i16(0);
        }),
      )
    : null;
  const mdhd = fullBox('mdhd', v, 0, (b) => {
    time(b, 0);
    time(b, 0);
    b.u32(ts);
    time(b, t.total);
    b.u16(0x55c4).u16(0); // language 'und'
  });
  const hdlr = fullBox('hdlr', 0, 0, (b) => {
    b.u32(0).ascii('vide').zeros(12).ascii('VideoHandler').u8(0);
  });
  const vmhd = fullBox('vmhd', 0, 1, (b) => {
    b.zeros(8);
  });
  const dinf = box(
    'dinf',
    fullBox(
      'dref',
      0,
      0,
      (b) => b.u32(1),
      fullBox('url ', 0, 1, () => {}),
    ),
  );
  const avc1 = box(
    'avc1',
    new Bytes()
      .zeros(6)
      .u16(1) // data reference index
      .zeros(16)
      .u16(track.width)
      .u16(track.height)
      .u32(0x00480000)
      .u32(0x00480000)
      .u32(0)
      .u16(1) // frames per sample
      .zeros(32) // compressor name
      .u16(0x0018)
      .i16(-1)
      .done(),
    box('avcC', track.description),
  );
  const stsd = fullBox('stsd', 0, 0, (b) => b.u32(1), avc1);
  const stts = fullBox('stts', 0, 0, (b) => {
    const r = runs(t.durations);
    b.u32(r.length);
    for (const [count, delta] of r) b.u32(count).u32(delta);
  });
  const ctts = t.offsets.some((o) => o !== 0)
    ? fullBox('ctts', 0, 0, (b) => {
        const r = runs(t.offsets);
        b.u32(r.length);
        for (const [count, offset] of r) b.u32(count).u32(offset);
      })
    : null;
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []));
  const stss =
    keys.length < samples.length
      ? fullBox('stss', 0, 0, (b) => {
          b.u32(keys.length);
          for (const k of keys) b.u32(k);
        })
      : null;
  const stsc = fullBox('stsc', 0, 0, (b) => {
    b.u32(samples.length ? 1 : 0);
    if (samples.length) b.u32(1).u32(samples.length).u32(1);
  });
  const stsz = fullBox('stsz', 0, 0, (b) => {
    b.u32(0).u32(samples.length);
    for (const s of samples) b.u32(s.data.length);
  });
  const stco = large
    ? fullBox('co64', 0, 0, (b) => {
        b.u32(samples.length ? 1 : 0);
        if (samples.length) b.u64(mdatData);
      })
    : fullBox('stco', 0, 0, (b) => {
        b.u32(samples.length ? 1 : 0);
        if (samples.length) b.u32(mdatData);
      });
  const stbl = box('stbl', ...[stsd, stts, ctts, stss, stsc, stsz, stco].filter((x): x is Uint8Array => !!x));
  const minf = box('minf', vmhd, dinf, stbl);
  const mdia = box('mdia', mdhd, hdlr, minf);
  const trak = box('trak', ...[tkhd, edts, mdia].filter((x): x is Uint8Array => !!x));
  return box('moov', mvhd, trak);
}

/** The file as parts in order (for a Blob, without copying the samples into one buffer). */
export function muxMp4Parts(track: Mp4VideoTrack, samples: readonly Mp4Sample[]): Uint8Array[] {
  const full: Required<Mp4VideoTrack> = { timescale: 90_000, ...track };
  if (!Number.isFinite(full.timescale) || full.timescale <= 0) full.timescale = 90_000;
  const t = timing(samples, full.timescale);
  const dataSize = samples.reduce((n, s) => n + s.data.length, 0);
  const head = ftyp();
  // The moov's size does not depend on the offset it holds: measure, then write it for real.
  const probe = moov(full, samples, t, 0, false).length;
  const large = head.length + probe + 16 + dataSize > U32;
  const moovSize = large ? moov(full, samples, t, 0, true).length : probe;
  const mdatHeader = large
    ? new Bytes()
        .u32(1)
        .ascii('mdat')
        .u64(16 + dataSize)
        .done()
    : new Bytes()
        .u32(8 + dataSize)
        .ascii('mdat')
        .done();
  const offset = head.length + moovSize + mdatHeader.length;
  return [head, moov(full, samples, t, offset, large), mdatHeader, ...samples.map((s) => s.data)];
}

/** The file in one buffer. */
export function muxMp4(track: Mp4VideoTrack, samples: readonly Mp4Sample[]): Uint8Array {
  const parts = muxMp4Parts(track, samples);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function toBytes(src: ArrayBufferLike | ArrayBufferView): Uint8Array {
  if (ArrayBuffer.isView(src)) return new Uint8Array(src.buffer, src.byteOffset, src.byteLength).slice();
  return new Uint8Array(src).slice();
}

/**
 * Collects a `VideoEncoder`'s output and writes the file at the end:
 *
 *     const muxer = new Mp4Muxer({ width, height });
 *     const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addChunk(chunk, meta), error });
 *     encoder.configure({ codec: 'avc1.640028', width, height, avc: { format: 'avc' } });
 *     … encode frames, await encoder.flush() …
 *     const blob = new Blob(muxer.finishParts(), { type: 'video/mp4' });
 */
export class Mp4Muxer {
  private readonly samples: Mp4Sample[] = [];
  private description: Uint8Array | null = null;
  private width: number;
  private height: number;

  constructor(private readonly track: { width: number; height: number; description?: Uint8Array; timescale?: number }) {
    this.width = track.width;
    this.height = track.height;
    this.description = track.description ?? null;
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  addChunk(chunk: EncodedChunkLike, metadata?: EncodedChunkMetadataLike): void {
    const config = metadata?.decoderConfig;
    if (config?.description) this.description = toBytes(config.description);
    if (config?.codedWidth) this.width = config.codedWidth;
    if (config?.codedHeight) this.height = config.codedHeight;
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.addSample({ data, timestamp: chunk.timestamp, ...(chunk.duration ? { duration: chunk.duration } : {}), key: chunk.type === 'key' });
  }

  addSample(sample: Mp4Sample): void {
    this.samples.push(sample);
  }

  private config(): Mp4VideoTrack {
    if (!this.description) throw new Error('No decoder configuration (avcC) was given');
    return { width: this.width, height: this.height, description: this.description, ...(this.track.timescale ? { timescale: this.track.timescale } : {}) };
  }

  finishParts(): Uint8Array[] {
    return muxMp4Parts(this.config(), this.samples);
  }

  finish(): Uint8Array {
    return muxMp4(this.config(), this.samples);
  }
}
