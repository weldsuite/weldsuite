/**
 * Slide geometry for the canvas: where an element is (rotated boxes), what a
 * click hits, how a handle drag resizes, and how moves snap to other
 * elements and to the slide's edges and middle. Pure, in slide points.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoxLike extends Box {
  rotation?: number;
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const RAD = Math.PI / 180;

export function center(b: Box): [number, number] {
  return [b.x + b.w / 2, b.y + b.h / 2];
}

/** A point turned by `deg` degrees (clockwise on screen) about (cx, cy). */
export function rotatePoint(x: number, y: number, cx: number, cy: number, deg: number): [number, number] {
  if (!deg) return [x, y];
  const cos = Math.cos(deg * RAD);
  const sin = Math.sin(deg * RAD);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
}

/** The four corners of a rotated box, clockwise from its top left. */
export function corners(b: BoxLike): [number, number][] {
  const [cx, cy] = center(b);
  const r = b.rotation ?? 0;
  return [
    rotatePoint(b.x, b.y, cx, cy, r),
    rotatePoint(b.x + b.w, b.y, cx, cy, r),
    rotatePoint(b.x + b.w, b.y + b.h, cx, cy, r),
    rotatePoint(b.x, b.y + b.h, cx, cy, r),
  ];
}

/** The smallest upright box around a rotated one. */
export function outerBox(b: BoxLike): Box {
  if (!b.rotation) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const pts = corners(b);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function unionBox(boxes: readonly BoxLike[]): Box | null {
  if (!boxes.length) return null;
  const outer = boxes.map(outerBox);
  const x = Math.min(...outer.map((b) => b.x));
  const y = Math.min(...outer.map((b) => b.y));
  return { x, y, w: Math.max(...outer.map((b) => b.x + b.w)) - x, h: Math.max(...outer.map((b) => b.y + b.h)) - y };
}

/** Whether a point is on a box (with `slop` points to spare, so thin lines can be hit). */
export function hitsBox(b: BoxLike, px: number, py: number, slop = 0): boolean {
  const [cx, cy] = center(b);
  const [x, y] = rotatePoint(px, py, cx, cy, -(b.rotation ?? 0));
  return x >= b.x - slop && x <= b.x + b.w + slop && y >= b.y - slop && y <= b.y + b.h + slop;
}

/** Whether a box lies at least partly inside a marquee. */
export function touchesMarquee(b: BoxLike, m: Box): boolean {
  const o = outerBox(b);
  return o.x <= m.x + m.w && o.x + o.w >= m.x && o.y <= m.y + m.h && o.y + o.h >= m.y;
}

/** An element's box. */
export interface PlacedBox extends BoxLike {
  id: string;
}

/**
 * Boxes inside `from`, placed the same way inside `to`. A box on its side
 * (turned a quarter) takes the width's change in its height, and the other
 * way round; its own turn stays.
 */
export function scaleBoxes(boxes: readonly PlacedBox[], from: Box, to: Box): (Box & { id: string })[] {
  const sx = from.w > 0 ? to.w / from.w : 1;
  const sy = from.h > 0 ? to.h / from.h : 1;
  return boxes.map((b) => {
    const [cx, cy] = center(b);
    const turn = Math.abs(b.rotation ?? 0) % 180;
    const onSide = turn > 45 && turn < 135;
    const w = b.w * (onSide ? sy : sx);
    const h = b.h * (onSide ? sx : sy);
    return { id: b.id, x: to.x + (cx - from.x) * sx - w / 2, y: to.y + (cy - from.y) * sy - h / 2, w, h };
  });
}

export function normalizeBox(ax: number, ay: number, bx: number, by: number): Box {
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

/** Where each handle sits on the box, as fractions of its width and height. */
export const HANDLE_AT: Record<Handle, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};

export interface ResizeOptions {
  /** Keep the width-to-height ratio (Shift, or always for pictures). */
  keepAspect?: boolean;
  /** Resize about the middle (Alt). */
  fromCenter?: boolean;
  min?: number;
}

/**
 * The box after dragging `handle` by (dx, dy) in slide points. The drag is
 * turned into the box's own frame first, so a rotated box grows along its own
 * edges, and the opposite edge or corner stays where it was on the slide.
 */
export function resizeBox(start: BoxLike, handle: Handle, dx: number, dy: number, opts: ResizeOptions = {}): BoxLike {
  const min = opts.min ?? 4;
  const rotation = start.rotation ?? 0;
  const [cx, cy] = center(start);
  // The drag in the box's own frame.
  const [lx, ly] = rotatePoint(dx, dy, 0, 0, -rotation);
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  const k = opts.fromCenter ? 2 : 1;
  let w = start.w + (east ? lx * k : west ? -lx * k : 0);
  let h = start.h + (south ? ly * k : north ? -ly * k : 0);
  if (opts.keepAspect && start.w > 0 && start.h > 0) {
    const ratio = start.w / start.h;
    if (handle === 'n' || handle === 's') w = h * ratio;
    else if (handle === 'e' || handle === 'w') h = w / ratio;
    else if (Math.abs(w - start.w) / start.w > Math.abs(h - start.h) / start.h) h = w / ratio;
    else w = h * ratio;
  }
  w = Math.max(min, w);
  h = Math.max(min, h);
  if (opts.fromCenter) return { x: cx - w / 2, y: cy - h / 2, w, h, rotation };
  // The anchor: the opposite side or corner, fixed on the slide.
  const ax = west ? 1 : east ? 0 : 0.5;
  const ay = north ? 1 : south ? 0 : 0.5;
  const [fx, fy] = rotatePoint(start.x + start.w * ax, start.y + start.h * ay, cx, cy, rotation);
  // The new box's centre relative to its anchor, turned with the box and moved to the fixed point.
  const [rx, ry] = rotatePoint(w / 2 - w * ax, h / 2 - h * ay, 0, 0, rotation);
  return { x: fx + rx - w / 2, y: fy + ry - h / 2, w, h, rotation };
}

/** The angle (degrees, 0 = up, clockwise) of a point seen from a centre, snapped to `step` when given. */
export function angleFrom(cx: number, cy: number, x: number, y: number, step?: number): number {
  let deg = (Math.atan2(y - cy, x - cx) / RAD + 90 + 360) % 360;
  if (step) deg = (Math.round(deg / step) * step) % 360;
  return Math.round(deg * 100) / 100;
}

export interface Guide {
  axis: 'x' | 'y';
  /** The position on that axis, in slide points. */
  at: number;
  /** The span the guide line covers on the other axis. */
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

/**
 * Snaps a moving box to the edges and middles of other boxes and of the slide.
 * Returns the correction to add to the move, and the guide lines to draw.
 */
export function snapBox(moving: Box, others: readonly Box[], slide: { width: number; height: number }, threshold: number): SnapResult {
  const targetsX = [0, slide.width / 2, slide.width];
  const targetsY = [0, slide.height / 2, slide.height];
  for (const o of others) {
    targetsX.push(o.x, o.x + o.w / 2, o.x + o.w);
    targetsY.push(o.y, o.y + o.h / 2, o.y + o.h);
  }
  const pick = (points: number[], targets: number[]): number | null => {
    let best: number | null = null;
    for (const p of points) {
      for (const t of targets) {
        const d = t - p;
        if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
      }
    }
    return best;
  };
  const dx = pick([moving.x, moving.x + moving.w / 2, moving.x + moving.w], targetsX) ?? 0;
  const dy = pick([moving.y, moving.y + moving.h / 2, moving.y + moving.h], targetsY) ?? 0;
  const snapped: Box = { x: moving.x + dx, y: moving.y + dy, w: moving.w, h: moving.h };
  const guides: Guide[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  if (dx !== 0 || targetsX.some((t) => near(t, snapped.x))) {
    for (const x of [snapped.x, snapped.x + snapped.w / 2, snapped.x + snapped.w]) {
      if (targetsX.some((t) => near(t, x)) && dx !== 0) guides.push({ axis: 'x', at: x, from: Math.min(0, snapped.y), to: Math.max(slide.height, snapped.y + snapped.h) });
    }
  }
  if (dy !== 0 || targetsY.some((t) => near(t, snapped.y))) {
    for (const y of [snapped.y, snapped.y + snapped.h / 2, snapped.y + snapped.h]) {
      if (targetsY.some((t) => near(t, y)) && dy !== 0) guides.push({ axis: 'y', at: y, from: Math.min(0, snapped.x), to: Math.max(slide.width, snapped.x + snapped.w) });
    }
  }
  return { dx, dy, guides };
}

export type Align = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** The move of each box to align them to each other (or to the slide, for one box). */
export function alignBoxes(boxes: readonly Box[], how: Align, within: Box): { dx: number; dy: number }[] {
  const target = boxes.length > 1 ? (unionBox(boxes) as Box) : within;
  return boxes.map((b) => {
    switch (how) {
      case 'left':
        return { dx: target.x - b.x, dy: 0 };
      case 'center':
        return { dx: target.x + target.w / 2 - (b.x + b.w / 2), dy: 0 };
      case 'right':
        return { dx: target.x + target.w - (b.x + b.w), dy: 0 };
      case 'top':
        return { dx: 0, dy: target.y - b.y };
      case 'middle':
        return { dx: 0, dy: target.y + target.h / 2 - (b.y + b.h / 2) };
      case 'bottom':
        return { dx: 0, dy: target.y + target.h - (b.y + b.h) };
    }
  });
}

/** Moves that spread three or more boxes evenly between the outer two. */
export function distributeBoxes(boxes: readonly Box[], axis: 'x' | 'y'): { dx: number; dy: number }[] {
  if (boxes.length < 3) return boxes.map(() => ({ dx: 0, dy: 0 }));
  const size = axis === 'x' ? 'w' : 'h';
  const order = boxes.map((b, i) => ({ b, i })).sort((a, b) => a.b[axis] - b.b[axis]);
  const first = order[0]!.b;
  const last = order[order.length - 1]!.b;
  const total = last[axis] + last[size] - first[axis];
  const used = order.reduce((n, o) => n + o.b[size], 0);
  const gap = (total - used) / (order.length - 1);
  const out = boxes.map(() => ({ dx: 0, dy: 0 }));
  let at = first[axis];
  for (const o of order) {
    const delta = at - o.b[axis];
    out[o.i] = axis === 'x' ? { dx: delta, dy: 0 } : { dx: 0, dy: delta };
    at += o.b[size] + gap;
  }
  return out;
}
