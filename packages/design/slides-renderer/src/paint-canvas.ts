/**
 * Paints a slide's display list on a 2D canvas: thumbnails, picture export,
 * video frames and the piece-breaking transitions. The same display list the
 * DOM painter (`SlideView`) and the server's SVG writer draw.
 */

import { rgba, type DisplayItem, type Paint, type SlideDisplay, type StrokeSpec } from '@weldsuite/slides-engine';

type PathCmd = Extract<DisplayItem, { kind: 'path' }>['d'][number];

/** The slice of `CanvasRenderingContext2D` the painter uses (so tests can record calls). */
export interface PaintContext {
  canvas?: { width: number; height: number };
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void;
  quadraticCurveTo(a: number, b: number, c: number, d: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  fill(rule?: 'nonzero' | 'evenodd'): void;
  stroke(): void;
  clip(rule?: 'nonzero' | 'evenodd'): void;
  fillText(text: string, x: number, y: number): void;
  drawImage(image: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setLineDash(segments: number[]): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): GradientLike;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): GradientLike;
  createPattern?(image: CanvasImageSource, repetition: string): unknown;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  globalAlpha: number;
  font: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  letterSpacing?: string;
}

export interface GradientLike {
  addColorStop(offset: number, color: string): void;
}

export interface PaintOptions {
  /** Canvas pixels per slide point. Default 1. */
  scale?: number;
  /** The decoded picture for a source (`drive:…` or a URL); null draws a grey box. */
  image?: (src: string) => CanvasImageSource | null;
  /** Fill the canvas with this colour first (JPEG export and video frames). */
  background?: string;
}

type Box = { x: number; y: number; w: number; h: number };

function tracePath(ctx: PaintContext, cmds: readonly PathCmd[]): void {
  ctx.beginPath();
  for (const c of cmds) {
    switch (c[0]) {
      case 'M':
        ctx.moveTo(c[1], c[2]);
        break;
      case 'L':
        ctx.lineTo(c[1], c[2]);
        break;
      case 'C':
        ctx.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
        break;
      case 'Q':
        ctx.quadraticCurveTo(c[1], c[2], c[3], c[4]);
        break;
      case 'Z':
        ctx.closePath();
        break;
    }
  }
}

function paintStyle(ctx: PaintContext, paint: Paint | undefined, box: Box, opts: PaintOptions): unknown {
  if (!paint) return 'rgba(0,0,0,0)';
  switch (paint.kind) {
    case 'solid':
      return paint.alpha >= 1 ? paint.color : rgba(paint.color, paint.alpha);
    case 'linear': {
      const a = (paint.angle * Math.PI) / 180;
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      const len = (Math.abs(box.w * Math.cos(a)) + Math.abs(box.h * Math.sin(a))) / 2;
      const g = ctx.createLinearGradient(cx - Math.cos(a) * len, cy - Math.sin(a) * len, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      for (const s of paint.stops) g.addColorStop(Math.min(1, Math.max(0, s.pos)), s.alpha < 1 ? rgba(s.color, s.alpha) : s.color);
      return g;
    }
    case 'radial': {
      const g = ctx.createRadialGradient(box.x + box.w / 2, box.y + box.h / 2, 0, box.x + box.w / 2, box.y + box.h / 2, Math.hypot(box.w, box.h) / 2);
      for (const s of paint.stops) g.addColorStop(Math.min(1, Math.max(0, s.pos)), s.alpha < 1 ? rgba(s.color, s.alpha) : s.color);
      return g;
    }
    case 'image': {
      const img = opts.image?.(paint.src);
      if (img && paint.mode === 'tile' && ctx.createPattern) return ctx.createPattern(img, 'repeat') ?? '#d1d5db';
      return '#d1d5db';
    }
    case 'pattern':
      return paint.bg;
  }
}

function applyStroke(ctx: PaintContext, stroke: StrokeSpec, box: Box, opts: PaintOptions): void {
  ctx.strokeStyle = paintStyle(ctx, stroke.paint, box, opts);
  ctx.lineWidth = stroke.width;
  ctx.lineCap = stroke.cap;
  ctx.lineJoin = stroke.join;
  ctx.setLineDash(stroke.dash ?? []);
}

function fontString(font: { family: string; size: number; bold: boolean; italic: boolean }): string {
  return `${font.italic ? 'italic ' : ''}${font.bold ? 'bold ' : ''}${font.size}px "${font.family.replace(/["\\]/g, '')}", sans-serif`;
}

function paintItem(ctx: PaintContext, item: DisplayItem, opts: PaintOptions): void {
  switch (item.kind) {
    case 'path': {
      tracePath(ctx, item.d);
      if (item.fill) {
        ctx.fillStyle = paintStyle(ctx, item.fill, item.box, opts);
        ctx.fill(item.evenOdd ? 'evenodd' : 'nonzero');
      }
      if (item.stroke) {
        applyStroke(ctx, item.stroke, item.box, opts);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      return;
    }
    case 'image': {
      const img = opts.image?.(item.src);
      const prev = ctx.globalAlpha;
      if (!img) {
        ctx.fillStyle = '#e5e7eb';
        ctx.beginPath();
        ctx.rect(item.x, item.y, item.w, item.h);
        ctx.fill();
        return;
      }
      if (item.alpha !== undefined) ctx.globalAlpha = prev * item.alpha;
      const crop = item.crop;
      if (!crop || (!crop.l && !crop.t && !crop.r && !crop.b)) {
        ctx.drawImage(img, item.x, item.y, item.w, item.h);
      } else {
        const fw = item.w / Math.max(0.01, 1 - crop.l - crop.r);
        const fh = item.h / Math.max(0.01, 1 - crop.t - crop.b);
        ctx.save();
        ctx.beginPath();
        ctx.rect(item.x, item.y, item.w, item.h);
        ctx.clip();
        ctx.drawImage(img, item.x - fw * crop.l, item.y - fh * crop.t, fw, fh);
        ctx.restore();
      }
      ctx.globalAlpha = prev;
      return;
    }
    case 'text': {
      ctx.font = fontString(item.font);
      ctx.fillStyle = item.alpha !== undefined && item.alpha < 1 ? rgba(item.color, item.alpha) : item.color;
      if (item.spacing && 'letterSpacing' in ctx) ctx.letterSpacing = `${item.spacing}px`;
      ctx.fillText(item.text, item.x, item.y);
      if (item.spacing && 'letterSpacing' in ctx) ctx.letterSpacing = '0px';
      if (item.underline || item.strike) {
        const t = Math.max(1, item.font.size / 14);
        ctx.beginPath();
        if (item.underline) ctx.rect(item.x, item.y + item.font.size * 0.1, item.width, t);
        if (item.strike) ctx.rect(item.x, item.y - item.font.size * 0.3, item.width, t);
        ctx.fill();
      }
      return;
    }
    case 'group': {
      ctx.save();
      if (item.transform) ctx.transform(...item.transform);
      if (item.opacity !== undefined) ctx.globalAlpha *= item.opacity;
      if (item.clip) {
        tracePath(ctx, item.clip);
        ctx.clip();
      }
      if (item.shadow) {
        ctx.shadowColor = rgba(item.shadow.color, item.shadow.alpha);
        ctx.shadowBlur = item.shadow.blur;
        ctx.shadowOffsetX = item.shadow.dx;
        ctx.shadowOffsetY = item.shadow.dy;
      }
      for (const child of item.items) paintItem(ctx, child, opts);
      ctx.restore();
      return;
    }
  }
}

/** Draws `display` at the canvas origin, `scale` pixels per slide point. */
export function paintSlideToCanvas(ctx: PaintContext, display: SlideDisplay, options: PaintOptions = {}): void {
  const scale = options.scale ?? 1;
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  if (options.background) {
    ctx.fillStyle = options.background;
    ctx.beginPath();
    ctx.rect(0, 0, display.width, display.height);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.rect(0, 0, display.width, display.height);
  ctx.clip();
  for (const item of display.items) paintItem(ctx, item, options);
  ctx.restore();
}

/** Every picture source a display list draws, for preloading before a canvas paint. */
export function displayImageSources(display: SlideDisplay): string[] {
  const out = new Set<string>();
  const walk = (items: readonly DisplayItem[]): void => {
    for (const item of items) {
      if (item.kind === 'image') out.add(item.src);
      else if (item.kind === 'group') walk(item.items);
      else if (item.kind === 'path' && item.fill?.kind === 'image') out.add(item.fill.src);
    }
  };
  walk(display.items);
  return [...out];
}
