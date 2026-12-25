/**
 * What a photo or video file says of itself: when and where it was taken, and
 * with which camera. Reads the EXIF block of a JPEG, HEIC, PNG or WebP and the
 * `moov` box of an MP4 or MOV. Anything missing or damaged is left out.
 */

export interface PhotoMetadata {
  /** The wall clock where it was taken, written as UTC. */
  takenAt?: string;
  camera?: string;
  latitude?: number;
  longitude?: number;
}

/** Cameras and phones put the EXIF block near the start; HEIC puts it a little further. */
const EXIF_SEARCH_BYTES = 1024 * 1024;
/** The index of a long video is a few MB. */
const MOOV_MAX_BYTES = 32 * 1024 * 1024;
/** Seconds from 1904, the epoch of a movie's dates, to 1970. */
const MOVIE_EPOCH_SECONDS = 2_082_844_800;

const TAG = {
  make: 0x010f,
  model: 0x0110,
  dateTime: 0x0132,
  exifIfd: 0x8769,
  gpsIfd: 0x8825,
  dateTimeOriginal: 0x9003,
  dateTimeDigitized: 0x9004,
  latitudeRef: 1,
  latitude: 2,
  longitudeRef: 3,
  longitude: 4,
} as const;

/** Bytes per value of each TIFF type; index is the type number. */
const TYPE_BYTES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const ASCII = 2;
const SHORT = 3;
const RATIONAL = 5;

interface Entry {
  type: number;
  count: number;
  /** Where the value is, from the start of the TIFF block. */
  at: number;
}

/** The TIFF block inside an EXIF segment. */
class Tiff {
  private constructor(
    private readonly view: DataView,
    private readonly little: boolean,
  ) {}

  static open(bytes: Uint8Array): Tiff | null {
    if (bytes.length < 8) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const order = view.getUint16(0);
    if (order !== 0x4949 && order !== 0x4d4d) return null;
    const little = order === 0x4949;
    return view.getUint16(2, little) === 42 ? new Tiff(view, little) : null;
  }

  firstDirectory(): Map<number, Entry> {
    return this.directory(this.view.getUint32(4, this.little));
  }

  directory(offset: number): Map<number, Entry> {
    const entries = new Map<number, Entry>();
    if (offset + 2 > this.view.byteLength) return entries;
    const count = this.view.getUint16(offset, this.little);
    for (let i = 0; i < count; i += 1) {
      const at = offset + 2 + i * 12;
      if (at + 12 > this.view.byteLength) break;
      const type = this.view.getUint16(at + 2, this.little);
      const values = this.view.getUint32(at + 4, this.little);
      const size = (TYPE_BYTES[type] ?? 0) * values;
      const valueAt = size > 4 ? this.view.getUint32(at + 8, this.little) : at + 8;
      if (size === 0 || valueAt + size > this.view.byteLength) continue;
      entries.set(this.view.getUint16(at, this.little), { type, count: values, at: valueAt });
    }
    return entries;
  }

  text(entry: Entry | undefined): string | undefined {
    if (entry?.type !== ASCII) return undefined;
    const bytes = new Uint8Array(this.view.buffer, this.view.byteOffset + entry.at, entry.count);
    const end = bytes.indexOf(0);
    const text = new TextDecoder().decode(end >= 0 ? bytes.subarray(0, end) : bytes).trim();
    return text || undefined;
  }

  offset(entry: Entry | undefined): number | undefined {
    if (!entry) return undefined;
    return entry.type === SHORT ? this.view.getUint16(entry.at, this.little) : this.view.getUint32(entry.at, this.little);
  }

  /** Degrees, minutes and seconds as degrees. */
  degrees(entry: Entry | undefined): number | undefined {
    if (entry?.type !== RATIONAL || entry.count < 3) return undefined;
    const part = (i: number) =>
      this.view.getUint32(entry.at + i * 8, this.little) / this.view.getUint32(entry.at + i * 8 + 4, this.little);
    const minutes = part(1) || 0;
    const seconds = part(2) || 0;
    const degrees = part(0) + minutes / 60 + seconds / 3600;
    return Number.isFinite(degrees) ? degrees : undefined;
  }
}

/** `2026:12:24 20:15:00` as an ISO date; undefined for the zeros of a camera whose clock was never set. */
export function exifDate(text: string | undefined): string | undefined {
  const parts = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text ?? '');
  if (!parts) return undefined;
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  // `Date` turns the 31st of February into March.
  const real = year >= 1800 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  return real ? date.toISOString() : undefined;
}

/** `Canon` and `Canon EOS R6` are one name, `Apple` and `iPhone 17` two. */
function cameraName(make: string | undefined, model: string | undefined): string | undefined {
  if (!make || !model) return model ?? make;
  return model.toLowerCase().startsWith(make.toLowerCase().split(' ')[0]) ? model : `${make} ${model}`;
}

function coordinate(degrees: number | undefined, ref: string | undefined, negative: string, max: number): number | undefined {
  if (degrees === undefined || degrees > max) return undefined;
  return ref === negative ? -degrees : degrees;
}

function readTiff(tiff: Tiff): PhotoMetadata {
  const main = tiff.firstDirectory();
  const at = (tag: number) => tiff.offset(main.get(tag));
  const directory = (offset: number | undefined) => (offset ? tiff.directory(offset) : new Map<number, Entry>());
  const exif = directory(at(TAG.exifIfd));
  const gps = directory(at(TAG.gpsIfd));
  const metadata: PhotoMetadata = {
    takenAt:
      exifDate(tiff.text(exif.get(TAG.dateTimeOriginal))) ??
      exifDate(tiff.text(exif.get(TAG.dateTimeDigitized))) ??
      exifDate(tiff.text(main.get(TAG.dateTime))),
    camera: cameraName(tiff.text(main.get(TAG.make)), tiff.text(main.get(TAG.model)))?.slice(0, 200),
  };
  const latitude = coordinate(tiff.degrees(gps.get(TAG.latitude)), tiff.text(gps.get(TAG.latitudeRef)), 'S', 90);
  const longitude = coordinate(tiff.degrees(gps.get(TAG.longitude)), tiff.text(gps.get(TAG.longitudeRef)), 'W', 180);
  // Cameras without a fix write zeros.
  if (latitude !== undefined && longitude !== undefined && (latitude !== 0 || longitude !== 0)) {
    metadata.latitude = latitude;
    metadata.longitude = longitude;
  }
  return metadata;
}

const EXIF_MARKER = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
const PNG_EXIF_CHUNK = [0x65, 0x58, 0x49, 0x66]; // "eXIf"
const WEBP_EXIF_CHUNK = [0x45, 0x58, 0x49, 0x46]; // "EXIF"

/** Every place where `marker` is followed by a TIFF block. */
function* tiffBlocks(bytes: Uint8Array, marker: readonly number[], skip: number): Generator<Tiff> {
  for (let i = bytes.indexOf(marker[0]); i >= 0; i = bytes.indexOf(marker[0], i + 1)) {
    if (!marker.every((byte, n) => bytes[i + n] === byte)) continue;
    const tiff = Tiff.open(bytes.subarray(i + marker.length + skip));
    if (tiff) yield tiff;
  }
}

/** The EXIF data in the first part of an image file. */
export function readExif(bytes: Uint8Array): PhotoMetadata {
  // A WebP chunk has its length between its name and its data.
  const markers: [readonly number[], number][] = [[EXIF_MARKER, 0], [PNG_EXIF_CHUNK, 0], [WEBP_EXIF_CHUNK, 4]];
  for (const [marker, skip] of markers) {
    for (const tiff of tiffBlocks(bytes, marker, skip)) {
      try {
        return readTiff(tiff);
      } catch {
        // Damaged: the bytes were something else, or the file is cut off.
      }
    }
  }
  return {};
}

/** A moment as the wall clock of this device, written as UTC. */
export function localWallClock(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString();
}

const nameOf = (view: DataView, at: number) => String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + at, 4));

/** Finds the box `name` at the top level of a movie file, wherever it is. */
async function readBox(file: Blob, name: string): Promise<Uint8Array | null> {
  let at = 0;
  while (at + 8 <= file.size) {
    const head = new DataView(await file.slice(at, at + 16).arrayBuffer());
    let size = head.getUint32(0);
    if (size === 1 && head.byteLength >= 16) size = Number(head.getBigUint64(8));
    if (size === 0) size = file.size - at;
    if (size < 8) return null;
    if (nameOf(head, 4) === name) {
      return size > MOOV_MAX_BYTES ? null : new Uint8Array(await file.slice(at, at + size).arrayBuffer());
    }
    at += size;
  }
  return null;
}

/** When a movie was made, from its `moov` box. */
export function readMovie(moov: Uint8Array): PhotoMetadata {
  // iPhones write the local time with its zone: that is the wall clock.
  const text = new TextDecoder('latin1').decode(moov);
  const stamp = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:?\d{2}/.exec(text);
  const local = exifDate(stamp?.[0]);
  if (local) return { takenAt: local };
  const at = text.indexOf('mvhd');
  if (at < 0 || at + 16 > moov.length) return {};
  const view = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
  const seconds = view.getUint8(at + 4) === 1 ? Number(view.getBigUint64(at + 8)) : view.getUint32(at + 8);
  const unix = seconds - MOVIE_EPOCH_SECONDS;
  // Zero, or 1970, from an encoder that doesn't know.
  return unix > 0 ? { takenAt: localWallClock(new Date(unix * 1000)) } : {};
}

/** What `file` says of itself; its date is the file's own when it says none. */
export async function readPhotoMetadata(file: File): Promise<PhotoMetadata & { takenAt: string }> {
  const fallback = localWallClock(new Date(file.lastModified));
  try {
    if (file.type.startsWith('video/')) {
      const moov = await readBox(file, 'moov');
      return { takenAt: fallback, ...(moov ? readMovie(moov) : {}) };
    }
    const metadata = readExif(new Uint8Array(await file.slice(0, EXIF_SEARCH_BYTES).arrayBuffer()));
    return { ...metadata, takenAt: metadata.takenAt ?? fallback };
  } catch {
    return { takenAt: fallback };
  }
}
