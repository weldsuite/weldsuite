/**
 * Cropping a picture: the element's `crop` says how much of each side of the
 * image is cut away (fractions, 0 to 1), and the element's box is what is
 * left. Dragging a handle in crop mode moves that edge of the box over the
 * image: the box and the crop change together, so the picture does not move
 * or scale. Pure, in slide points; the deltas are in the picture's own frame
 * (before its rotation).
 */

import type { Crop } from '@weldsuite/slides-engine';
import type { Handle } from './geometry';

export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
  crop: Crop;
}

export const NO_CROP: Crop = { l: 0, t: 0, r: 0, b: 0 };

/** Least that stays of the image along an axis. */
const MIN_VISIBLE = 0.05;
/** Smallest box side, points. */
const MIN_SIDE = 8;

const round = (n: number) => Math.round(n * 10_000) / 10_000;

/** The whole image's size, from the part that shows. */
export function fullSize(box: CropBox): { w: number; h: number } {
  const c = box.crop;
  return { w: box.w / Math.max(MIN_VISIBLE, 1 - c.l - c.r), h: box.h / Math.max(MIN_VISIBLE, 1 - c.t - c.b) };
}

/**
 * The box and crop after dragging `handle` by (dx, dy). An edge cannot go
 * past the image's own edge (no padding), nor leave less than a sliver.
 */
export function cropByHandle(start: CropBox, handle: Handle, dx: number, dy: number): CropBox {
  const full = fullSize(start);
  let { x, y, w, h } = start;
  let { l, t, r, b } = start.crop;

  if (handle.includes('w')) {
    // The left edge: towards the right cuts more, towards the left shows more, up to the image's edge.
    const d = clamp(dx, -l * full.w, (1 - MIN_VISIBLE - l - r) * full.w);
    l += d / full.w;
    x += d;
    w -= d;
  }
  if (handle.includes('e')) {
    const d = clamp(-dx, -r * full.w, (1 - MIN_VISIBLE - l - r) * full.w);
    r += d / full.w;
    w -= d;
  }
  if (handle.includes('n')) {
    const d = clamp(dy, -t * full.h, (1 - MIN_VISIBLE - t - b) * full.h);
    t += d / full.h;
    y += d;
    h -= d;
  }
  if (handle.includes('s')) {
    const d = clamp(-dy, -b * full.h, (1 - MIN_VISIBLE - t - b) * full.h);
    b += d / full.h;
    h -= d;
  }
  if (w < MIN_SIDE || h < MIN_SIDE) return start;
  return { x, y, w, h, crop: { l: round(l), t: round(t), r: round(r), b: round(b) } };
}

/** Moves the image under a fixed frame (dragging the picture itself in crop mode); the box stays, the crop shifts. */
export function panCrop(start: CropBox, dx: number, dy: number): CropBox {
  const full = fullSize(start);
  const { l, t, r, b } = start.crop;
  // The image moves with the pointer: its left edge goes right by dx, so less is cut on the left.
  const nl = clamp(l - dx / full.w, 0, l + r);
  const nt = clamp(t - dy / full.h, 0, t + b);
  return { ...start, crop: { l: round(nl), t: round(nt), r: round(l + r - nl), b: round(t + b - nt) } };
}

/** The crop with one side set to a percentage (0–95) of the whole image; the others stay. */
export function setCropSide(crop: Crop, side: keyof Crop, percent: number): Crop {
  const other = side === 'l' ? crop.r : side === 'r' ? crop.l : side === 't' ? crop.b : crop.t;
  const value = clamp(percent / 100, 0, 1 - MIN_VISIBLE - other);
  return { ...crop, [side]: round(value) };
}

/** A crop with every side zero (or absent) is no crop. */
export function isCropped(crop: Crop | undefined): boolean {
  return !!crop && (crop.l > 0 || crop.t > 0 || crop.r > 0 || crop.b > 0);
}

/**
 * The box that shows the whole image again, keeping the part that shows
 * where it is: the cut sides come back outwards.
 */
export function uncropBox(box: CropBox): CropBox {
  const full = fullSize(box);
  return { x: box.x - box.crop.l * full.w, y: box.y - box.crop.t * full.h, w: full.w, h: full.h, crop: { ...NO_CROP } };
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/**
 * A box edited in its own frame, moved so the part that did not change stays
 * where it is on screen when the picture is rotated (it turns about its centre,
 * which a crop handle moves).
 */
export function keepInPlace(start: CropBox, next: CropBox, rotation: number): CropBox {
  if (!rotation) return next;
  const shift = { x: next.x + next.w / 2 - (start.x + start.w / 2), y: next.y + next.h / 2 - (start.y + start.h / 2) };
  const a = (rotation * Math.PI) / 180;
  const turned = { x: shift.x * Math.cos(a) - shift.y * Math.sin(a), y: shift.x * Math.sin(a) + shift.y * Math.cos(a) };
  return { ...next, x: next.x + turned.x - shift.x, y: next.y + turned.y - shift.y };
}

/** The box and crop after one side is typed as a percentage of the whole image: the picture's frame follows, the opposite side stays put. */
export function cropSideBox(start: CropBox, side: keyof Crop, percent: number): CropBox {
  const full = fullSize(start);
  const crop = setCropSide(start.crop, side, percent);
  const w = full.w * (1 - crop.l - crop.r);
  const h = full.h * (1 - crop.t - crop.b);
  return {
    crop,
    w: round(w),
    h: round(h),
    x: round(side === 'r' ? start.x : start.x + (crop.l - start.crop.l) * full.w),
    y: round(side === 'b' ? start.y : start.y + (crop.t - start.crop.t) * full.h),
  };
}
