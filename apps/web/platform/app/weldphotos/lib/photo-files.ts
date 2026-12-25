/**
 * The files WeldPhotos takes: their type when the browser doesn't know it, a
 * fingerprint to skip one that is already there, and which ones a browser
 * can show.
 */

/** Photo and video types by extension: browsers give '' for most of these. */
const TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heic: 'image/heic',
  heif: 'image/heif',
  dng: 'image/x-adobe-dng',
  cr2: 'image/x-canon-cr2',
  cr3: 'image/x-canon-cr3',
  nef: 'image/x-nikon-nef',
  arw: 'image/x-sony-arw',
  raf: 'image/x-fuji-raf',
  orf: 'image/x-olympus-orf',
  rw2: 'image/x-panasonic-rw2',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  '3gp': 'video/3gpp',
};

/** For a file input. Extensions too: a picker greys out what has no known type. */
export const PHOTO_ACCEPT = ['image/*', 'video/*', ...Object.keys(TYPES).map((extension) => `.${extension}`)].join(',');

/** The types every current browser draws in an `<img>`. */
const SHOWN_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/bmp']);

export const isShownByBrowsers = (mimeType: string) => SHOWN_TYPES.has(mimeType);

/** The file with its type filled in, or null when it is no photo or video. */
export function asPhotoFile(file: File): File | null {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const type = file.type || TYPES[extension] || '';
  // An SVG is a document, not a photo.
  if (!/^(image|video)\//.test(type) || type === 'image/svg+xml') return null;
  return type === file.type ? file : new File([file], file.name, { type, lastModified: file.lastModified });
}

const SAMPLE_BYTES = 1024 * 1024;

/** SHA-256 of the size, the start and the end of a file: enough to tell photos apart, quick for a long video. */
export async function fingerprintOf(file: Blob): Promise<string> {
  const start = file.slice(0, SAMPLE_BYTES);
  const end = file.slice(Math.max(SAMPLE_BYTES, file.size - SAMPLE_BYTES));
  const bytes = await new Blob([String(file.size), start, end]).arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
