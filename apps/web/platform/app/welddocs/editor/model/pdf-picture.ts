import { fileToDataUrl } from './image-actions';

/** A picture for a document that becomes a PDF, and the size to show it at in CSS pixels. */
export interface PdfPicture {
  src: string;
  width: number;
  height: number;
}

/** Longest side kept, in pixels: sharp on a printed page, small enough for the file's size limit. */
const MAX_SIDE = 2000;
/** A PNG up to this size goes in as it is. */
const KEEP_BYTES = 1024 * 1024;
/** Drawings are turned into pixels at this scale, so they stay sharp in print. */
const DRAWING_SCALE = 3;
/** What a drawing without a size of its own is shown at. */
const DRAWING_SIZE = 300;

/**
 * Reads a picture as a PDF takes it: PNG or JPEG only, so a WebP, GIF or SVG
 * is redrawn as PNG. A photo is always redrawn, because a PDF ignores the
 * note in the file saying which way up it was taken. Null when the browser
 * cannot read it.
 */
export async function pdfPicture(file: File): Promise<PdfPicture | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const width = img.naturalWidth || DRAWING_SIZE;
    const height = img.naturalHeight || DRAWING_SIZE;
    const longest = Math.max(width, height);
    if (file.type === 'image/png' && file.size <= KEEP_BYTES && longest <= MAX_SIDE) return { src: await fileToDataUrl(file), width, height };

    const scale = Math.min(file.type === 'image/svg+xml' ? DRAWING_SCALE : 1, MAX_SIDE / longest);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.imageSmoothingQuality = 'high';
    context.drawImage(img, 0, 0, canvas.width, canvas.height);
    const src = file.type === 'image/jpeg' ? canvas.toDataURL('image/jpeg', 0.9) : canvas.toDataURL('image/png');
    return { src, width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
