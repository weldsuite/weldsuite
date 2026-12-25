/**
 * The small pictures of a photo or video, made in the browser: `thumb` for the
 * timeline and `preview` for the viewer. A format this browser can't decode (a
 * HEIC outside Safari, a camera's raw file) has none.
 */

import { isShownByBrowsers } from './photo-files';

const THUMB_PIXELS = 480;
const PREVIEW_PIXELS = 2048;
/** An original this light is its own preview. */
const LIGHT_BYTES = 1024 * 1024;
const VIDEO_TIMEOUT_MS = 15_000;

export interface PhotoPictures {
  width?: number;
  height?: number;
  durationMs?: number;
  thumb?: Blob;
  preview?: Blob;
}

interface Source {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/** The size with its longest side at most `longest`. */
export function fitWithin(width: number, height: number, longest: number): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function draw({ image, width, height }: Source, longest: number): HTMLCanvasElement {
  const size = fitWithin(width, height, longest);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, size.width, size.height);
  return canvas;
}

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, quality);
  });

/** WebP, or JPEG where the browser can't write it (it gives a PNG instead). */
async function toPicture(canvas: HTMLCanvasElement, quality: number): Promise<Blob | undefined> {
  const webp = await encode(canvas, 'image/webp', quality);
  if (webp?.type === 'image/webp') return webp;
  // JPEG has no transparency: what is see-through turns white, not black.
  const context = canvas.getContext('2d');
  if (context) {
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  return (await encode(canvas, 'image/jpeg', quality)) ?? undefined;
}

async function picturesOf(source: Source, withPreview: boolean): Promise<PhotoPictures> {
  const large = draw(source, PREVIEW_PIXELS);
  // From the large one: halving in steps keeps a small picture sharp.
  const small = draw({ image: large, width: large.width, height: large.height }, THUMB_PIXELS);
  const thumb = await toPicture(small, 0.8);
  const preview = withPreview ? await toPicture(large, 0.85) : undefined;
  return { width: source.width, height: source.height, thumb, preview };
}

async function imagePictures(file: File): Promise<PhotoPictures> {
  // Turned upright as its EXIF says, so the size is that of what people see.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { width, height } = bitmap;
    const light = file.size <= LIGHT_BYTES && isShownByBrowsers(file.type);
    return await picturesOf({ image: bitmap, width, height }, !light);
  } finally {
    bitmap.close();
  }
}

/** Resolves on `event`, rejects on an error or after the timeout. */
function once(video: HTMLVideoElement, event: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), VIDEO_TIMEOUT_MS);
    const settle = (done: () => void) => () => {
      clearTimeout(timer);
      done();
    };
    video.addEventListener(event, settle(resolve), { once: true });
    video.addEventListener('error', settle(() => reject(new Error('Not a video this browser plays'))), { once: true });
  });
}

/** The size, length and a frame of a video. */
async function videoPictures(file: File): Promise<PhotoPictures> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    const loaded = once(video, 'loadeddata');
    video.src = url;
    await loaded;
    const seconds = Number.isFinite(video.duration) ? video.duration : 0;
    // Not the very first frame, which is often black.
    const seeked = once(video, 'seeked');
    video.currentTime = Math.min(1, seconds / 2);
    await seeked;
    const { videoWidth: width, videoHeight: height } = video;
    const durationMs = Math.round(seconds * 1000) || undefined;
    if (!width || !height) return { durationMs };
    return { ...(await picturesOf({ image: video, width, height }, true)), durationMs };
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

// One at a time: a decoded photo of 48 megapixels takes 200 MB.
let last: Promise<unknown> = Promise.resolve();

export function makePictures(file: File): Promise<PhotoPictures> {
  const next = last.then(() => (file.type.startsWith('video/') ? videoPictures(file) : imagePictures(file))).catch(() => ({}));
  last = next;
  return next;
}
