/**
 * A deck's exports, made in the browser: a PDF (the engine's writer), pictures
 * (one slide, or every slide in a .zip) and an MP4 video (each slide's own
 * timing or a default, transitions drawn on a canvas, H.264 from WebCodecs in
 * the engine's MP4 muxer). Pictures in WeldDrive come with the member's token.
 */

import {
  Mp4Muxer,
  buildSlideDisplay,
  compileTransition,
  pieceRects,
  writePdf,
  writeZip,
  type HandoutsPerPage,
  type PdfMode,
  type Presentation,
  type SlideNode,
  type TransitionPlan,
  type ZipFile,
} from '@weldsuite/slides-engine';
import { displayImageSources, paintSlideToCanvas, slideMeasurer, type PaintContext } from '@weldsuite/slides-renderer';

/** Bytes of a deck picture (`drive:<id>` or https), as `mediaFetcher` gives them. */
export type MediaFetch = (src: string) => Promise<{ bytes: Uint8Array; mime: string } | null>;

export type ExportErrorCode = 'cancelled' | 'noSlides' | 'noVideoCodec';

export class ExportError extends Error {
  constructor(readonly code: ExportErrorCode) {
    super(code);
    this.name = 'ExportError';
  }
}

export interface ExportRun {
  signal: AbortSignal;
  /** Share of the work done, 0 to 1. */
  onProgress?: (fraction: number) => void;
}

function checkAbort(signal: AbortSignal): void {
  if (signal.aborted) throw new ExportError('cancelled');
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Gives the main thread a turn (`scheduler.yield` where there is one). */
function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return scheduler?.yield ? scheduler.yield() : sleep(0);
}

/** Yields once a stretch of work has run for 50 ms, so the page stays responsive. */
class Ticker {
  private deadline = performance.now() + 50;

  async tick(): Promise<void> {
    if (performance.now() < this.deadline) return;
    await yieldToMain();
    this.deadline = performance.now() + 50;
  }
}

// ---------------------------------------------------------------- files

const UNSAFE_NAME = /[\\/:*?"<>|]+/g;

/** A file name for a deck title, without the extension. */
export function fileBaseName(title: string): string {
  return title.replace(UNSAFE_NAME, '-').trim().slice(0, 120) || 'presentation';
}

/** Saves a file through the browser's downloads. */
export function saveFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function canvasBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made'))), type, quality));
}

// ---------------------------------------------------------------- pictures in the deck

interface Fetched {
  bytes: Uint8Array;
  mime: string;
}

interface Decoded {
  image: CanvasImageSource;
  width: number;
  height: number;
  vector: boolean;
}

/** The type of a picture by its first bytes, which a stored file's content type may not say. */
function sniff(bytes: Uint8Array, mime: string): string {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  const lower = mime.toLowerCase();
  if (lower === 'image/svg+xml' || /<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 1024)))) return 'image/svg+xml';
  return lower || 'application/octet-stream';
}

function dataUrlBytes(src: string): Fetched | null {
  const comma = src.indexOf(',');
  if (!/^data:image\//i.test(src) || comma < 0) return null;
  const meta = src.slice(5, comma);
  const body = src.slice(comma + 1);
  try {
    const bytes = /;base64$/i.test(meta) ? Uint8Array.from(atob(body), (c) => c.codePointAt(0) ?? 0) : new TextEncoder().encode(decodeURIComponent(body));
    return { bytes, mime: sniff(bytes, meta.split(';')[0] ?? '') };
  } catch {
    return null;
  }
}

/** Largest side of a picture redrawn as PNG for the PDF. */
const PDF_PICTURE_MAX = 4096;
/** Side a drawing without a size of its own is redrawn at. */
const VECTOR_SIDE = 2048;

/**
 * The deck's pictures for one export: fetched once (WeldDrive files with the
 * member's token), decoded for the canvas, and as PNG or JPEG for the PDF.
 */
export class DeckImages {
  private readonly raw = new Map<string, Promise<Fetched | null>>();
  private readonly decoded = new Map<string, Promise<Decoded | null>>();
  private readonly ready = new Map<string, CanvasImageSource | null>();
  private readonly bitmaps: ImageBitmap[] = [];
  private readonly urls: string[] = [];

  constructor(private readonly fetchMedia: MediaFetch) {}

  /** The decoded picture for the canvas painter, once `preload` has loaded it. */
  image = (src: string): CanvasImageSource | null => this.ready.get(src) ?? null;

  preload(sources: readonly string[]): Promise<unknown> {
    return Promise.all(sources.map((src) => this.decode(src)));
  }

  /** Bytes for the PDF writer: PNG and JPEG as they are, anything else redrawn as PNG. */
  pdfImage = async (src: string): Promise<{ bytes: Uint8Array; mime: string } | null> => {
    const got = await this.bytes(src);
    if (!got) return null;
    if (got.mime === 'image/png' || got.mime === 'image/jpeg') return got;
    const decoded = await this.decode(src);
    if (!decoded) return null;
    let [w, h] = [decoded.width || VECTOR_SIDE, decoded.height || VECTOR_SIDE];
    const target = decoded.vector ? Math.max(VECTOR_SIDE, w, h) : Math.max(w, h);
    const k = Math.min(PDF_PICTURE_MAX, target) / Math.max(w, h);
    [w, h] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(decoded.image, 0, 0, w, h);
    try {
      const blob = await canvasBlob(canvas, 'image/png');
      return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: 'image/png' };
    } catch {
      return null;
    }
  };

  close(): void {
    for (const b of this.bitmaps) b.close();
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.bitmaps.length = 0;
    this.urls.length = 0;
  }

  private bytes(src: string): Promise<Fetched | null> {
    let p = this.raw.get(src);
    if (!p) {
      p = (async () => {
        if (src.startsWith('data:')) return dataUrlBytes(src);
        const got = await this.fetchMedia(src);
        return got ? { bytes: got.bytes, mime: sniff(got.bytes, got.mime) } : null;
      })().catch(() => null);
      this.raw.set(src, p);
    }
    return p;
  }

  private decode(src: string): Promise<Decoded | null> {
    let p = this.decoded.get(src);
    if (!p) {
      p = this.decodeNow(src)
        .catch(() => null)
        .then((d) => {
          this.ready.set(src, d?.image ?? null);
          return d;
        });
      this.decoded.set(src, p);
    }
    return p;
  }

  private async decodeNow(src: string): Promise<Decoded | null> {
    const got = await this.bytes(src);
    if (!got) return null;
    const blob = new Blob([got.bytes as BlobPart], { type: got.mime });
    const vector = got.mime === 'image/svg+xml';
    // Bitmaps decode off the main thread; SVG needs an image element.
    if (!vector && typeof createImageBitmap === 'function') {
      try {
        const bitmap = await createImageBitmap(blob);
        this.bitmaps.push(bitmap);
        return { image: bitmap, width: bitmap.width, height: bitmap.height, vector };
      } catch {
        // An image element may still read it.
      }
    }
    const url = URL.createObjectURL(blob);
    this.urls.push(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    try {
      await img.decode();
    } catch {
      return null;
    }
    return { image: img, width: img.naturalWidth, height: img.naturalHeight, vector };
  }
}

// ---------------------------------------------------------------- slides on a canvas

/** The slides an export holds: every slide, or the shown ones. */
export function exportSlides(p: Presentation, hidden: boolean): SlideNode[] {
  return p.slides().filter((s) => hidden || !s.hidden);
}

function dateText(locale: string): string {
  const now = new Date();
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'long' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Pixel size of an export whose longer side (pictures) or shorter side (video) is `side`. */
export function exportSize(p: Presentation, side: number, by: 'long' | 'short', even = false): { width: number; height: number } {
  const { width: w, height: h } = p.props;
  const landscape = w >= h;
  const round = (n: number) => (even ? Math.max(2, Math.round(n / 2) * 2) : Math.max(1, Math.round(n)));
  const widthLeads = by === 'long' ? landscape : !landscape;
  return widthLeads ? { width: round(side), height: round((side * h) / w) } : { width: round((side * w) / h), height: round(side) };
}

interface PaintTarget {
  width: number;
  height: number;
  locale: string;
  background?: string;
  canvas?: HTMLCanvasElement;
}

/** Paints a slide on a canvas of the given size, its pictures loaded first. */
async function paintSlide(p: Presentation, slideId: string, images: DeckImages, target: PaintTarget): Promise<HTMLCanvasElement> {
  const display = buildSlideDisplay(p, slideId, { measurer: slideMeasurer(), mode: 'export', slideNumber: p.slideNumber(slideId), date: dateText(target.locale) });
  await images.preload(displayImageSources(display));
  const canvas = target.canvas ?? document.createElement('canvas');
  canvas.width = target.width;
  canvas.height = target.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No canvas');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, target.width, target.height);
  paintSlideToCanvas(ctx as unknown as PaintContext, display, { scale: target.width / display.width, image: images.image, ...(target.background ? { background: target.background } : {}) });
  return canvas;
}

// ---------------------------------------------------------------- PDF

export interface PdfChoice {
  mode: PdfMode;
  perPage: HandoutsPerPage;
  hidden: boolean;
  paper: 'a4' | 'letter';
}

export async function deckPdf(p: Presentation, choice: PdfChoice, meta: { title: string; locale: string }, images: DeckImages): Promise<Blob> {
  if (!exportSlides(p, choice.hidden).length) throw new ExportError('noSlides');
  const bytes = await writePdf(p, { mode: choice.mode, perPage: choice.perPage, hidden: choice.hidden, paper: choice.paper, title: meta.title, locale: meta.locale, images: images.pdfImage });
  return new Blob([bytes as BlobPart], { type: 'application/pdf' });
}

// ---------------------------------------------------------------- pictures

export type PictureFormat = 'png' | 'jpeg';

const PICTURE_MIME: Record<PictureFormat, string> = { png: 'image/png', jpeg: 'image/jpeg' };
const JPEG_QUALITY = 0.92;

export interface PictureChoice {
  format: PictureFormat;
  /** Pixels of the longer side. */
  side: number;
  locale: string;
}

/** One slide as a picture. JPEG has no transparency, so it gets a white ground. */
export async function slidePicture(p: Presentation, slideId: string, choice: PictureChoice, images: DeckImages): Promise<Blob> {
  const { width, height } = exportSize(p, choice.side, 'long');
  const canvas = await paintSlide(p, slideId, images, { width, height, locale: choice.locale, ...(choice.format === 'jpeg' ? { background: '#ffffff' } : {}) });
  return canvasBlob(canvas, PICTURE_MIME[choice.format], JPEG_QUALITY);
}

/** Every slide as a picture, in one .zip; files are named by slide number. */
export async function deckPictures(p: Presentation, choice: PictureChoice & { hidden: boolean; baseName: string }, images: DeckImages, run: ExportRun): Promise<Blob> {
  const slides = exportSlides(p, choice.hidden);
  if (!slides.length) throw new ExportError('noSlides');
  const digits = Math.max(2, String(p.slides().length).length);
  const ext = choice.format === 'jpeg' ? 'jpg' : 'png';
  const files: ZipFile[] = [];
  for (const [i, slide] of slides.entries()) {
    checkAbort(run.signal);
    const blob = await slidePicture(p, slide.id, choice, images);
    files.push({ name: `${choice.baseName}-${String(p.slideNumber(slide.id)).padStart(digits, '0')}.${ext}`, data: new Uint8Array(await blob.arrayBuffer()) });
    run.onProgress?.((i + 1) / (slides.length + 1));
    await yieldToMain();
  }
  checkAbort(run.signal);
  const zip = await writeZip(files);
  run.onProgress?.(1);
  return new Blob([zip as BlobPart], { type: 'application/zip' });
}

// ---------------------------------------------------------------- video

export type VideoQuality = '720p' | '1080p' | '2160p';
export const VIDEO_QUALITIES: readonly VideoQuality[] = ['720p', '1080p', '2160p'];

const VIDEO_SIDE: Record<VideoQuality, number> = { '720p': 720, '1080p': 1080, '2160p': 2160 };
const VIDEO_BITRATE: Record<VideoQuality, number> = { '720p': 5_000_000, '1080p': 8_000_000, '2160p': 30_000_000 };
const FPS = 30;
/** A still slide is encoded as one frame per half second: the encoder makes the repeats almost free. */
const HOLD_STEP_US = 500_000;
/** A key frame at least this often, for seeking. */
const KEY_EVERY_US = 2_000_000;
/** Frames waiting in the encoder before the next is held back. */
const MAX_QUEUE = 8;
/** The longest a transition plays. */
const MAX_TRANSITION_MS = 10_000;

/** Whether this browser has WebCodecs' video encoder. */
export function canMakeVideo(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

/** H.264 levels and the most macroblocks a frame may have at each. */
const AVC_LEVELS: readonly [string, number][] = [
  ['1f', 3600],
  ['28', 8192],
  ['2a', 8704],
  ['33', 36864],
  ['34', 36864],
];
/** High, Main and Constrained Baseline. */
const AVC_PROFILES = ['6400', '4d00', '42e0'];

async function videoConfig(width: number, height: number, bitrate: number): Promise<VideoEncoderConfig | null> {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  const levels = AVC_LEVELS.filter(([, max]) => mbs <= max).map(([level]) => level);
  for (const profile of AVC_PROFILES) {
    for (const level of levels) {
      const config: VideoEncoderConfig = { codec: `avc1.${profile}${level}`, width, height, bitrate, framerate: FPS, avc: { format: 'avc' } };
      try {
        if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
      } catch {
        // Try the next.
      }
    }
  }
  return null;
}

export interface VideoStep {
  slide: SlideNode;
  /** The transition into this slide; null for a cut. */
  into: TransitionPlan | null;
  /** How long the slide stays, in microseconds. */
  holdUs: number;
}

/** Each slide's time on screen (its own, or `defaultMs`) and the transition into it. */
export function videoTimeline(slides: readonly SlideNode[], defaultMs: number): VideoStep[] {
  const frameUs = Math.round(1_000_000 / FPS);
  return slides.map((slide) => {
    const plan = compileTransition(slide.transition);
    const into = plan.mode === 'cut' || plan.duration <= 0 ? null : { ...plan, duration: Math.min(plan.duration, MAX_TRANSITION_MS) };
    return { slide, into, holdUs: Math.max(frameUs, Math.round((slide.advanceAfter ?? defaultMs) * 1000)) };
  });
}

const VECTORS: Record<string, [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
  leftUp: [-1, -1],
  rightUp: [1, -1],
  leftDown: [-1, 1],
  rightDown: [1, 1],
};

function eased(easing: string, t: number): number {
  if (easing === 'linear') return t;
  if (easing === 'ease-in') return t * t;
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

/**
 * One frame of a transition, `progress` 0 to 1. Push, cover, uncover, reveal,
 * wipe, the through-black fades and the piece transitions are drawn as the
 * player draws them; the others (zoom, shape, clock, split, morph) cross-fade.
 * The first slide comes in from black.
 */
export function drawTransition(ctx: CanvasRenderingContext2D, from: CanvasImageSource | null, to: CanvasImageSource, plan: TransitionPlan, progress: number, w: number, h: number): void {
  const t = eased(plan.easing, Math.min(1, Math.max(0, progress)));
  const [vx, vy] = VECTORS[plan.option ?? ''] ?? VECTORS.left!;
  const old = (x = 0, y = 0, alpha = 1) => {
    if (!from || alpha <= 0) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(from, x, y, w, h);
  };
  const next = (x = 0, y = 0, alpha = 1) => {
    if (alpha <= 0) return;
    ctx.globalAlpha = alpha;
    ctx.drawImage(to, x, y, w, h);
  };
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, w, h);
  if (plan.stage) {
    if (t < 0.5) old(0, 0, 1 - t * 2);
    else next(0, 0, (t - 0.5) * 2);
  } else if (plan.mode === 'pieces' && plan.pieces) {
    old();
    const rects = pieceRects(plan.pieces.kind, plan.pieces.option, t, w, h);
    if (rects.length) {
      ctx.beginPath();
      for (const r of rects) ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip();
      next();
    }
  } else {
    switch (plan.type) {
      case 'push':
        old(vx * t * w, vy * t * h);
        next(-vx * (1 - t) * w, -vy * (1 - t) * h);
        break;
      case 'cover':
        old();
        next(-vx * (1 - t) * w, -vy * (1 - t) * h);
        break;
      case 'uncover':
      case 'reveal':
        next();
        old(vx * t * w, vy * t * h);
        break;
      case 'wipe': {
        old();
        const [x, y, cw, ch] = plan.option === 'right' ? [0, 0, w * t, h] : plan.option === 'down' ? [0, 0, w, h * t] : plan.option === 'up' ? [0, h * (1 - t), w, h * t] : [w * (1 - t), 0, w * t, h];
        ctx.beginPath();
        ctx.rect(x, y, cw, ch);
        ctx.clip();
        next();
        break;
      }
      default:
        old();
        next(0, 0, t);
    }
  }
  ctx.restore();
}

export interface VideoChoice {
  quality: VideoQuality;
  /** Seconds on a slide without its own timing. */
  defaultSeconds: number;
  hidden: boolean;
  locale: string;
}

/**
 * The deck as an MP4 (H.264) video: each slide fully built for its own
 * "advance after" time or the default, the transitions between them drawn
 * frame by frame at 30 frames a second.
 */
export async function deckVideo(p: Presentation, choice: VideoChoice, images: DeckImages, run: ExportRun): Promise<Blob> {
  const slides = exportSlides(p, choice.hidden);
  if (!slides.length) throw new ExportError('noSlides');
  const { width, height } = exportSize(p, VIDEO_SIDE[choice.quality], 'short', true);
  const config = await videoConfig(width, height, VIDEO_BITRATE[choice.quality]);
  if (!config) throw new ExportError('noVideoCodec');
  checkAbort(run.signal);

  const steps = videoTimeline(slides, choice.defaultSeconds * 1000);
  const totalUs = steps.reduce((sum, s) => sum + s.holdUs + (s.into ? s.into.duration * 1000 : 0), 0);
  const muxer = new Mp4Muxer({ width, height });
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      try {
        muxer.addChunk(chunk, metadata);
      } catch (err) {
        failure = err;
      }
    },
    error: (err) => {
      failure = err;
    },
  });
  encoder.configure(config);

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const octx = out.getContext('2d');
  if (!octx) throw new Error('No canvas');
  // Two slide canvases: the one on screen and the one coming in.
  const buffers = [document.createElement('canvas'), document.createElement('canvas')] as const;
  const ticker = new Ticker();
  let timestamp = 0;
  let lastKey = -Infinity;

  const emit = async (source: HTMLCanvasElement, durationUs: number): Promise<void> => {
    checkAbort(run.signal);
    if (failure) throw failure;
    while (encoder.encodeQueueSize > MAX_QUEUE) {
      await sleep(4);
      checkAbort(run.signal);
      if (failure) throw failure;
    }
    const frame = new VideoFrame(source, { timestamp, duration: durationUs });
    const keyFrame = timestamp - lastKey >= KEY_EVERY_US;
    if (keyFrame) lastKey = timestamp;
    try {
      encoder.encode(frame, { keyFrame });
    } finally {
      frame.close();
    }
    timestamp += durationUs;
    run.onProgress?.(Math.min(0.99, timestamp / Math.max(1, totalUs)));
    await ticker.tick();
  };

  try {
    let shown: HTMLCanvasElement | null = null;
    for (const [i, step] of steps.entries()) {
      const slide = await paintSlide(p, step.slide.id, images, { width, height, locale: choice.locale, background: '#ffffff', canvas: buffers[i % 2] });
      if (step.into) {
        const totalStepUs = Math.round(step.into.duration * 1000);
        const frames = Math.max(1, Math.round((step.into.duration * FPS) / 1000));
        for (let f = 0; f < frames; f++) {
          drawTransition(octx, shown, slide, step.into, f / frames, width, height);
          await emit(out, Math.round(((f + 1) * totalStepUs) / frames) - Math.round((f * totalStepUs) / frames));
        }
      }
      for (let left = step.holdUs; left > 0; left -= HOLD_STEP_US) await emit(slide, Math.min(HOLD_STEP_US, left));
      shown = slide;
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  run.onProgress?.(1);
  return new Blob(muxer.finishParts() as BlobPart[], { type: 'video/mp4' });
}
