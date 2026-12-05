/**
 * Files in and out, in the browser: a .pptx read into a new deck (its
 * pictures and media stored in WeldDrive first), and the addresses a deck's
 * media come from (`drive:<fileId>` or https).
 */

import {
  PptxImportError,
  compareCodeUnits,
  readOdp,
  readPptx,
  repointSources,
  type PptxImportErrorCode,
  type PptxImportWarning,
  type PptxMedia,
  type PresentationSnapshot,
} from '@weldsuite/slides-engine';
import { apiUrl } from '@/lib/api/public-env';

/** Files that can become a deck. */
export const IMPORT_ACCEPT = '.pptx,.odp,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.oasis.opendocument.presentation';
/** Largest file read in the browser. */
export const IMPORT_MAX_BYTES = 100 * 1024 * 1024;
/** How far a .pptx may expand when unzipped. */
const PPTX_MAX_EXPANDED = 512 * 1024 * 1024;

const IMPORTABLE = /\.(pptx|odp)$/i;

export function canImportName(name: string): boolean {
  return IMPORTABLE.test(name);
}

/** The deck's name for a file name: without the extension. */
export function deckNameOf(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').trim() || fileName;
}

export interface ImportedDeck {
  name: string;
  snapshot: PresentationSnapshot;
  warnings: PptxImportWarning[];
}

/** Stores a picture or clip of an imported file; the source to use for it (`drive:<id>`), or null to leave it out. */
export type StoreMedia = (media: PptxMedia) => Promise<string | null>;

/** Why an import failed, for the message (null for anything unexpected). */
export function importFailure(err: unknown): PptxImportErrorCode | null {
  return err instanceof PptxImportError ? err.code : null;
}

/** Reads a .pptx or .odp into a new deck; its media go through `storeMedia` first (without it they are left out). */
export async function readImport(fileName: string, bytes: Uint8Array, storeMedia?: StoreMedia): Promise<ImportedDeck> {
  if (bytes.byteLength > IMPORT_MAX_BYTES) throw new PptxImportError('The file is too large to open', 'too_large');
  if (!canImportName(fileName)) throw new PptxImportError('This kind of file cannot be opened', 'unsupported');
  const read = await (/\.odp$/i.test(fileName) ? readOdp : readPptx)(bytes, { maxBytes: PPTX_MAX_EXPANDED });
  const srcs = new Map<string, string>();
  for (const media of read.media) {
    const stored = storeMedia ? await storeMedia(media).catch(() => null) : null;
    if (stored) srcs.set(media.src, stored);
  }
  const warnings = new Set(read.warnings);
  if (read.media.length > srcs.size && !storeMedia) warnings.add('missingParts');
  return { name: read.title?.trim() || deckNameOf(fileName), snapshot: repointSources(read.snapshot, srcs), warnings: [...warnings].sort(compareCodeUnits) };
}

/** The deck source of a WeldDrive file. */
export function driveSource(fileId: string): string {
  return `drive:${fileId}`;
}

/** The WeldDrive file a source points at, or null for other kinds of source. */
export function driveFileOf(src: string): string | null {
  return src.startsWith('drive:') ? src.slice(6) : null;
}

/** Fetches a WeldDrive file's bytes with the member's token. */
export function driveBytes(fileId: string, getToken: () => Promise<string | null>): Promise<{ bytes: Uint8Array; mime: string } | null> {
  return apiBytes(`/api/files/${encodeURIComponent(fileId)}/content`, getToken);
}

/** Bytes and type of an API path fetched with the member's token, or null when it fails. */
export async function apiBytes(path: string, getToken: () => Promise<string | null>): Promise<{ bytes: Uint8Array; mime: string } | null> {
  try {
    const token = await getToken();
    const res = await fetch(apiUrl(path), { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) return null;
    return { bytes: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get('content-type')?.split(';')[0]?.trim() ?? '' };
  } catch {
    return null;
  }
}

/** Bytes of a picture for a download: a WeldDrive file with the token, an https address as it is. */
export function mediaFetcher(getToken: () => Promise<string | null>) {
  return async (src: string): Promise<{ bytes: Uint8Array; mime: string } | null> => {
    const id = driveFileOf(src);
    if (id) return driveBytes(id, getToken);
    if (!/^https:/i.test(src)) return null;
    try {
      const res = await fetch(src);
      if (!res.ok) return null;
      return { bytes: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get('content-type')?.split(';')[0]?.trim() ?? '' };
    } catch {
      return null;
    }
  };
}

/**
 * Turns deck sources into URLs for `<img>` and the slide renderer. WeldDrive
 * files need the member's token, so they are fetched once and shown from a
 * blob URL: `resolve` gives null until a file has loaded, and `subscribe`
 * says when one has.
 */
export class SourceResolver {
  private readonly urls = new Map<string, string | null>();
  private readonly pending = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private version = 0;

  /**
   * Files load from WeldDrive with the member's token, or through `fetchFile`
   * when given (a published deck serves its own files).
   */
  constructor(
    private readonly getToken: () => Promise<string | null>,
    private readonly fetchFile?: (fileId: string) => Promise<{ bytes: Uint8Array; mime: string } | null>,
  ) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  resolve = (src: string): string | null => {
    const id = driveFileOf(src);
    if (!id) return /^https?:/i.test(src) || src.startsWith('data:image/') ? src : null;
    if (this.urls.has(id)) return this.urls.get(id) ?? null;
    if (!this.pending.has(id)) {
      this.pending.add(id);
      void this.load(id);
    }
    return null;
  };

  private async load(id: string): Promise<void> {
    const got = await (this.fetchFile ? this.fetchFile(id) : driveBytes(id, this.getToken));
    this.pending.delete(id);
    this.urls.set(id, got ? URL.createObjectURL(new Blob([got.bytes as BlobPart], { type: got.mime || 'application/octet-stream' })) : null);
    this.version++;
    for (const fn of this.listeners) fn();
  }

  /** Remembers the address of a file just uploaded, so it shows without a round trip. */
  prime(fileId: string, blob: Blob): void {
    if (this.urls.has(fileId)) return;
    this.urls.set(fileId, URL.createObjectURL(blob));
    this.version++;
    for (const fn of this.listeners) fn();
  }

  dispose(): void {
    for (const url of this.urls.values()) if (url) URL.revokeObjectURL(url);
    this.urls.clear();
    this.listeners.clear();
  }
}
