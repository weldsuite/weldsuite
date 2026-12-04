/**
 * Outlines of the DrawingML preset shapes, in the element's own box (0,0 to
 * w,h). Adjust values use DrawingML's units and names (`adj`, `adj1`…;
 * 100000 = the whole short side for sizes, 60000ths of a degree for
 * angles) with DrawingML's defaults, so shapes from .pptx files keep their
 * look and go back out unchanged.
 *
 * Shapes without an outline here draw as a rectangle but keep their preset
 * name, so a round trip through WeldSlides does not change them.
 */

import { PathBuilder, type OutlinePart } from './path-builder';

type Adjust = Record<string, number>;
type Part = OutlinePart | PathBuilder;
type Outline = (w: number, h: number, a: (name: string, fallback: number) => number) => Part | Part[];

const pin = (lo: number, v: number, hi: number) => Math.min(hi, Math.max(lo, v));
const DEG = 1 / 60000;

function polygon(points: [number, number][]): PathBuilder {
  return new PathBuilder().polygon(points);
}

/** A regular polygon or star inscribed in the box, first point at the top. */
function radial(w: number, h: number, points: number, inner?: number): PathBuilder {
  const pts: [number, number][] = [];
  const n = inner === undefined ? points : points * 2;
  for (let i = 0; i < n; i++) {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const r = inner !== undefined && i % 2 === 1 ? inner : 1;
    pts.push([w / 2 + (w / 2) * r * Math.cos(angle), h / 2 + (h / 2) * r * Math.sin(angle)]);
  }
  return polygon(pts);
}

function roundRect(w: number, h: number, r: number): PathBuilder {
  r = Math.min(r, w / 2, h / 2);
  const b = new PathBuilder();
  if (r <= 0) return b.polygon([[0, 0], [w, 0], [w, h], [0, h]]);
  return b.move(0, r).arc(r, r, 180, 90).line(w - r, 0).arc(r, r, 270, 90).line(w, h - r).arc(r, r, 0, 90).line(r, h).arc(r, r, 90, 90).close();
}

/** A rectangle-ish body with a wedge pointing at (px, py). */
function wedgeRect(w: number, h: number, px: number, py: number, radius: number): PathBuilder {
  const b = new PathBuilder();
  const dx = px - w / 2;
  const dy = py - h / 2;
  const inside = px >= 0 && px <= w && py >= 0 && py <= h;
  const r = Math.min(radius, w / 2, h / 2);
  const side = inside ? 'none' : Math.abs(dx) * h > Math.abs(dy) * w ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top';
  const wx1 = w * (dx > 0 ? 7 / 12 : 2 / 12);
  const wx2 = w * (dx > 0 ? 10 / 12 : 5 / 12);
  const wy1 = h * (dy > 0 ? 7 / 12 : 2 / 12);
  const wy2 = h * (dy > 0 ? 10 / 12 : 5 / 12);
  b.move(r, 0);
  if (side === 'top') b.line(wx1, 0).line(px, py).line(wx2, 0);
  b.line(w - r, 0);
  if (r) b.arc(r, r, 270, 90);
  if (side === 'right') b.line(w, wy1).line(px, py).line(w, wy2);
  b.line(w, h - r);
  if (r) b.arc(r, r, 0, 90);
  if (side === 'bottom') b.line(wx2, h).line(px, py).line(wx1, h);
  b.line(r, h);
  if (r) b.arc(r, r, 90, 90);
  if (side === 'left') b.line(0, wy2).line(px, py).line(0, wy1);
  b.line(0, r);
  if (r) b.arc(r, r, 180, 90);
  return b.close();
}

function arrow(w: number, h: number, a1: number, a2: number, dir: 'right' | 'left' | 'up' | 'down'): PathBuilder {
  const horizontal = dir === 'right' || dir === 'left';
  const L = horizontal ? w : h;
  const T = horizontal ? h : w;
  const ss = Math.min(w, h);
  const head = Math.min(L, (ss * pin(0, a2, (100000 * L) / ss)) / 100000);
  const half = (T * pin(0, a1, 100000)) / 200000;
  // In "right" orientation, then mapped.
  const pts: [number, number][] = [
    [0, T / 2 - half],
    [L - head, T / 2 - half],
    [L - head, 0],
    [L, T / 2],
    [L - head, T],
    [L - head, T / 2 + half],
    [0, T / 2 + half],
  ];
  const map = ([u, v]: [number, number]): [number, number] => {
    switch (dir) {
      case 'right':
        return [u, v];
      case 'left':
        return [w - u, v];
      case 'down':
        return [v, u];
      case 'up':
        return [v, h - u];
    }
  };
  return polygon(pts.map(map));
}

function doubleArrow(w: number, h: number, a1: number, a2: number, horizontal: boolean): PathBuilder {
  const L = horizontal ? w : h;
  const T = horizontal ? h : w;
  const ss = Math.min(w, h);
  const head = (ss * pin(0, a2, (50000 * L) / ss)) / 100000;
  const half = (T * pin(0, a1, 100000)) / 200000;
  const pts: [number, number][] = [
    [0, T / 2],
    [head, 0],
    [head, T / 2 - half],
    [L - head, T / 2 - half],
    [L - head, 0],
    [L, T / 2],
    [L - head, T],
    [L - head, T / 2 + half],
    [head, T / 2 + half],
    [head, T],
  ];
  return polygon(horizontal ? pts : pts.map(([u, v]) => [v, u]));
}

/** An arc band or wedge between two angles (degrees). */
function pieShape(w: number, h: number, start: number, end: number, kind: 'pie' | 'chord' | 'arc' | 'blockArc', thickness = 0): PathBuilder | OutlinePart[] {
  let sweep = end - start;
  if (sweep <= 0) sweep += 360;
  const rx = w / 2;
  const ry = h / 2;
  const pt = (a: number, sx = rx, sy = ry): [number, number] => [w / 2 + sx * Math.cos((a * Math.PI) / 180), h / 2 + sy * Math.sin((a * Math.PI) / 180)];
  const b = new PathBuilder();
  const [x0, y0] = pt(start);
  b.move(x0, y0).arc(rx, ry, start, sweep);
  if (kind === 'pie') return b.line(w / 2, h / 2).close();
  if (kind === 'chord') return b.close();
  if (kind === 'arc') return [{ d: b.cmds, fill: 'none', stroke: true }];
  const irx = Math.max(0, rx - thickness);
  const iry = Math.max(0, ry - thickness);
  const [x1, y1] = pt(start + sweep, irx, iry);
  return b.line(x1, y1).arc(irx, iry, start + sweep, -sweep).close();
}

function cloud(w: number, h: number): PathBuilder {
  // Bumps around an ellipse: each arc between two points on the ellipse bulges outwards.
  const bumps = 10;
  const b = new PathBuilder();
  const at = (i: number): [number, number] => {
    const t = (i / bumps) * Math.PI * 2;
    return [w / 2 + (w / 2) * 0.86 * Math.cos(t), h / 2 + (h / 2) * 0.8 * Math.sin(t)];
  };
  b.move(...at(0));
  for (let i = 1; i <= bumps; i++) {
    const [x0, y0] = at(i - 1);
    const [x1, y1] = at(i);
    const mx = (x0 + x1) / 2;
    const my = (y0 + y1) / 2;
    b.quad(w / 2 + (mx - w / 2) * 1.35, h / 2 + (my - h / 2) * 1.35, x1, y1);
  }
  return b.close();
}

const OUTLINES: Record<string, Outline> = {
  rect: (w, h) => polygon([[0, 0], [w, 0], [w, h], [0, h]]),
  roundRect: (w, h, a) => roundRect(w, h, (Math.min(w, h) * pin(0, a('adj', 16667), 50000)) / 100000),
  flowChartAlternateProcess: (w, h) => roundRect(w, h, Math.min(w, h) / 6),
  flowChartTerminator: (w, h) => roundRect(w, h, Math.min(w, h) / 2),
  ellipse: (w, h) => new PathBuilder().ellipse(0, 0, w, h),
  flowChartConnector: (w, h) => new PathBuilder().ellipse(0, 0, w, h),
  triangle: (w, h, a) => polygon([[0, h], [(w * pin(0, a('adj', 50000), 100000)) / 100000, 0], [w, h]]),
  flowChartExtract: (w, h) => polygon([[0, h], [w / 2, 0], [w, h]]),
  flowChartMerge: (w, h) => polygon([[0, 0], [w, 0], [w / 2, h]]),
  rtTriangle: (w, h) => polygon([[0, h], [0, 0], [w, h]]),
  diamond: (w, h) => polygon([[0, h / 2], [w / 2, 0], [w, h / 2], [w / 2, h]]),
  flowChartDecision: (w, h) => polygon([[0, h / 2], [w / 2, 0], [w, h / 2], [w / 2, h]]),
  parallelogram: (w, h, a) => {
    const x = (Math.min(w, h) * pin(0, a('adj', 25000), (100000 * w) / Math.min(w, h))) / 100000;
    return polygon([[0, h], [x, 0], [w, 0], [w - x, h]]);
  },
  flowChartInputOutput: (w, h) => polygon([[0, h], [w / 5, 0], [w, 0], [(w * 4) / 5, h]]),
  trapezoid: (w, h, a) => {
    const x = (Math.min(w, h) * pin(0, a('adj', 25000), (50000 * w) / Math.min(w, h))) / 100000;
    return polygon([[0, h], [x, 0], [w - x, 0], [w, h]]);
  },
  flowChartManualOperation: (w, h) => polygon([[0, 0], [w, 0], [(w * 4) / 5, h], [w / 5, h]]),
  nonIsoscelesTrapezoid: (w, h, a) => {
    const ss = Math.min(w, h);
    return polygon([[0, h], [(ss * pin(0, a('adj1', 25000), 50000)) / 100000, 0], [w - (ss * pin(0, a('adj2', 25000), 50000)) / 100000, 0], [w, h]]);
  },
  pentagon: (w, h) => radial(w, h, 5),
  hexagon: (w, h, a) => {
    const x = (Math.min(w, h) * pin(0, a('adj', 25000), (50000 * w) / Math.min(w, h))) / 100000;
    return polygon([[0, h / 2], [x, 0], [w - x, 0], [w, h / 2], [w - x, h], [x, h]]);
  },
  flowChartPreparation: (w, h) => polygon([[0, h / 2], [w / 5, 0], [(w * 4) / 5, 0], [w, h / 2], [(w * 4) / 5, h], [w / 5, h]]),
  heptagon: (w, h) => radial(w, h, 7),
  octagon: (w, h, a) => {
    const x = (Math.min(w, h) * pin(0, a('adj', 29289), 50000)) / 100000;
    return polygon([[0, x], [x, 0], [w - x, 0], [w, x], [w, h - x], [w - x, h], [x, h], [0, h - x]]);
  },
  decagon: (w, h) => radial(w, h, 10),
  dodecagon: (w, h) => radial(w, h, 12),
  star4: (w, h, a) => radial(w, h, 4, pin(0, a('adj', 12500), 50000) / 50000),
  star5: (w, h, a) => radial(w, h, 5, pin(0, a('adj', 19098), 50000) / 50000),
  star6: (w, h, a) => radial(w, h, 6, pin(0, a('adj', 28868), 50000) / 50000),
  star7: (w, h, a) => radial(w, h, 7, pin(0, a('adj', 34601), 50000) / 50000),
  star8: (w, h, a) => radial(w, h, 8, pin(0, a('adj', 38250), 50000) / 50000),
  star10: (w, h, a) => radial(w, h, 10, pin(0, a('adj', 42533), 50000) / 50000),
  star12: (w, h, a) => radial(w, h, 12, pin(0, a('adj', 37500), 50000) / 50000),
  star16: (w, h, a) => radial(w, h, 16, pin(0, a('adj', 37500), 50000) / 50000),
  star24: (w, h, a) => radial(w, h, 24, pin(0, a('adj', 37500), 50000) / 50000),
  star32: (w, h, a) => radial(w, h, 32, pin(0, a('adj', 37500), 50000) / 50000),
  irregularSeal1: (w, h) => radial(w, h, 12, 0.62),
  irregularSeal2: (w, h) => radial(w, h, 14, 0.66),
  round1Rect: (w, h, a) => {
    const r = (Math.min(w, h) * pin(0, a('adj', 16667), 50000)) / 100000;
    return new PathBuilder().move(0, 0).line(w - r, 0).arc(r, r, 270, 90).line(w, h).line(0, h).close();
  },
  round2SameRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = (ss * pin(0, a('adj1', 16667), 50000)) / 100000;
    const bt = (ss * pin(0, a('adj2', 0), 50000)) / 100000;
    const b = new PathBuilder().move(t, 0).line(w - t, 0);
    if (t) b.arc(t, t, 270, 90);
    b.line(w, h - bt);
    if (bt) b.arc(bt, bt, 0, 90);
    b.line(bt, h);
    if (bt) b.arc(bt, bt, 90, 90);
    b.line(0, t);
    if (t) b.arc(t, t, 180, 90);
    return b.close();
  },
  round2DiagRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const r1 = (ss * pin(0, a('adj1', 16667), 50000)) / 100000;
    const r2 = (ss * pin(0, a('adj2', 0), 50000)) / 100000;
    const b = new PathBuilder().move(r1, 0).line(w - r2, 0);
    if (r2) b.arc(r2, r2, 270, 90);
    b.line(w, h - r1);
    if (r1) b.arc(r1, r1, 0, 90);
    b.line(r2, h);
    if (r2) b.arc(r2, r2, 90, 90);
    b.line(0, r1);
    if (r1) b.arc(r1, r1, 180, 90);
    return b.close();
  },
  snip1Rect: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 16667), 50000)) / 100000;
    return polygon([[0, 0], [w - d, 0], [w, d], [w, h], [0, h]]);
  },
  snip2SameRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = (ss * pin(0, a('adj1', 16667), 50000)) / 100000;
    const bt = (ss * pin(0, a('adj2', 0), 50000)) / 100000;
    return polygon([[t, 0], [w - t, 0], [w, t], [w, h - bt], [w - bt, h], [bt, h], [0, h - bt], [0, t]]);
  },
  snip2DiagRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const d1 = (ss * pin(0, a('adj1', 0), 50000)) / 100000;
    const d2 = (ss * pin(0, a('adj2', 16667), 50000)) / 100000;
    return polygon([[d1, 0], [w - d2, 0], [w, d2], [w, h - d1], [w - d1, h], [d2, h], [0, h - d2], [0, d1]]);
  },
  snipRoundRect: (w, h, a) => {
    const ss = Math.min(w, h);
    const r = (ss * pin(0, a('adj1', 16667), 50000)) / 100000;
    const d = (ss * pin(0, a('adj2', 16667), 50000)) / 100000;
    const b = new PathBuilder().move(r, 0).line(w - d, 0).line(w, d).line(w, h).line(0, h).line(0, r);
    if (r) b.arc(r, r, 180, 90);
    return b.close();
  },
  plaque: (w, h, a) => {
    const r = (Math.min(w, h) * pin(0, a('adj', 16667), 50000)) / 100000;
    return new PathBuilder().move(0, r).arc(r, r, 90, -90).line(w - r, 0).arc(r, r, 180, -90).line(w, h - r).arc(r, r, 270, -90).line(r, h).arc(r, r, 0, -90).close();
  },
  teardrop: (w, h) =>
    new PathBuilder().move(0, h / 2).arc(w / 2, h / 2, 180, 90).line(w, 0).line(w, h / 2).arc(w / 2, h / 2, 0, 90).arc(w / 2, h / 2, 90, 90).close(),
  homePlate: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 50000), (100000 * w) / Math.min(w, h))) / 100000;
    return polygon([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h]]);
  },
  chevron: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 50000), (100000 * w) / Math.min(w, h))) / 100000;
    return polygon([[0, 0], [w - d, 0], [w, h / 2], [w - d, h], [0, h], [d, h / 2]]);
  },
  flowChartOffpageConnector: (w, h) => polygon([[0, 0], [w, 0], [w, (h * 4) / 5], [w / 2, h], [0, (h * 4) / 5]]),
  pie: (w, h, a) => pieShape(w, h, a('adj1', 0) * DEG, a('adj2', 16200000) * DEG, 'pie'),
  pieWedge: (w, h) => new PathBuilder().move(0, h).arc(w, h, 180, 90).line(w, h).close(),
  chord: (w, h, a) => pieShape(w, h, a('adj1', 2700000) * DEG, a('adj2', 16200000) * DEG, 'chord'),
  arc: (w, h, a) => pieShape(w, h, a('adj1', 16200000) * DEG, a('adj2', 0) * DEG, 'arc'),
  blockArc: (w, h, a) => pieShape(w, h, a('adj1', 10800000) * DEG, a('adj2', 0) * DEG, 'blockArc', (Math.min(w, h) * pin(0, a('adj3', 25000), 50000)) / 100000),
  donut: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 25000), 50000)) / 100000;
    return new PathBuilder().ellipse(0, 0, w, h).ellipse(d, d, w - 2 * d, h - 2 * d, true);
  },
  noSmoking: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 18750), 50000)) / 100000;
    const b = new PathBuilder().ellipse(0, 0, w, h).ellipse(d, d, w - 2 * d, h - 2 * d, true);
    const bar = polygon([[w * 0.2, h * 0.27], [w * 0.27, h * 0.2], [w * 0.8, h * 0.73], [w * 0.73, h * 0.8]]);
    return [b, bar];
  },
  frame: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj1', 12500), 50000)) / 100000;
    return new PathBuilder().polygon([[0, 0], [w, 0], [w, h], [0, h]]).polygon([[d, d], [d, h - d], [w - d, h - d], [w - d, d]]);
  },
  halfFrame: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = (ss * pin(0, a('adj1', 33333), 100000)) / 100000;
    const l = (ss * pin(0, a('adj2', 33333), 100000)) / 100000;
    return polygon([[0, 0], [w, 0], [w - (t * w) / h, t], [l, t], [l, h - (l * h) / w], [0, h]]);
  },
  corner: (w, h, a) => {
    const ss = Math.min(w, h);
    const t = (ss * pin(0, a('adj1', 50000), 100000)) / 100000;
    const l = (ss * pin(0, a('adj2', 50000), 100000)) / 100000;
    return polygon([[0, 0], [l, 0], [l, h - t], [w, h - t], [w, h], [0, h]]);
  },
  diagStripe: (w, h, a) => {
    const t = pin(0, a('adj', 50000), 100000) / 100000;
    return polygon([[0, h * t], [w * t, 0], [w, 0], [0, h]]);
  },
  plus: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 25000), 50000)) / 100000;
    return polygon([[0, d], [d, d], [d, 0], [w - d, 0], [w - d, d], [w, d], [w, h - d], [w - d, h - d], [w - d, h], [d, h], [d, h - d], [0, h - d]]);
  },
  mathPlus: (w, h) => {
    const t = Math.min(w, h) * 0.235;
    return polygon([[w * 0.12, h / 2 - t / 2], [w / 2 - t / 2, h / 2 - t / 2], [w / 2 - t / 2, h * 0.12], [w / 2 + t / 2, h * 0.12], [w / 2 + t / 2, h / 2 - t / 2], [w * 0.88, h / 2 - t / 2], [w * 0.88, h / 2 + t / 2], [w / 2 + t / 2, h / 2 + t / 2], [w / 2 + t / 2, h * 0.88], [w / 2 - t / 2, h * 0.88], [w / 2 - t / 2, h / 2 + t / 2], [w * 0.12, h / 2 + t / 2]]);
  },
  mathMinus: (w, h) => polygon([[w * 0.12, h * 0.38], [w * 0.88, h * 0.38], [w * 0.88, h * 0.62], [w * 0.12, h * 0.62]]),
  mathEqual: (w, h) => new PathBuilder().polygon([[w * 0.12, h * 0.24], [w * 0.88, h * 0.24], [w * 0.88, h * 0.44], [w * 0.12, h * 0.44]]).polygon([[w * 0.12, h * 0.56], [w * 0.88, h * 0.56], [w * 0.88, h * 0.76], [w * 0.12, h * 0.76]]),
  mathMultiply: (w, h) => {
    const k = 0.12;
    return polygon([[w * (0.2 - k / 2), h * (0.2 + k / 2)], [w * (0.2 + k / 2), h * (0.2 - k / 2)], [w / 2, h * (0.5 - k)], [w * (0.8 - k / 2), h * (0.2 - k / 2)], [w * (0.8 + k / 2), h * (0.2 + k / 2)], [w * (0.5 + k), h / 2], [w * (0.8 + k / 2), h * (0.8 - k / 2)], [w * (0.8 - k / 2), h * (0.8 + k / 2)], [w / 2, h * (0.5 + k)], [w * (0.2 + k / 2), h * (0.8 + k / 2)], [w * (0.2 - k / 2), h * (0.8 - k / 2)], [w * (0.5 - k), h / 2]]);
  },
  mathDivide: (w, h) => {
    const r = Math.min(w, h) * 0.09;
    return new PathBuilder().polygon([[w * 0.12, h * 0.42], [w * 0.88, h * 0.42], [w * 0.88, h * 0.58], [w * 0.12, h * 0.58]]).ellipse(w / 2 - r, h * 0.22 - r, 2 * r, 2 * r).ellipse(w / 2 - r, h * 0.78 - r, 2 * r, 2 * r);
  },
  mathNotEqual: (w, h) => [OUTLINES.mathEqual!(w, h, () => 0) as PathBuilder, polygon([[w * 0.58, h * 0.08], [w * 0.68, h * 0.12], [w * 0.42, h * 0.92], [w * 0.32, h * 0.88]])],
  rightArrow: (w, h, a) => arrow(w, h, a('adj1', 50000), a('adj2', 50000), 'right'),
  leftArrow: (w, h, a) => arrow(w, h, a('adj1', 50000), a('adj2', 50000), 'left'),
  upArrow: (w, h, a) => arrow(w, h, a('adj1', 50000), a('adj2', 50000), 'up'),
  downArrow: (w, h, a) => arrow(w, h, a('adj1', 50000), a('adj2', 50000), 'down'),
  stripedRightArrow: (w, h, a) => arrow(w, h, a('adj1', 50000), a('adj2', 50000), 'right'),
  notchedRightArrow: (w, h, a) => {
    const ss = Math.min(w, h);
    const head = (ss * pin(0, a('adj2', 50000), (100000 * w) / ss)) / 100000;
    const half = (h * pin(0, a('adj1', 50000), 100000)) / 200000;
    const notch = (half * head) / (h / 2);
    return polygon([[0, h / 2 - half], [w - head, h / 2 - half], [w - head, 0], [w, h / 2], [w - head, h], [w - head, h / 2 + half], [0, h / 2 + half], [notch, h / 2]]);
  },
  leftRightArrow: (w, h, a) => doubleArrow(w, h, a('adj1', 50000), a('adj2', 50000), true),
  upDownArrow: (w, h, a) => doubleArrow(w, h, a('adj1', 50000), a('adj2', 50000), false),
  quadArrow: (w, h) => {
    const t = Math.min(w, h) * 0.1125;
    const head = Math.min(w, h) * 0.225;
    const c = [w / 2, h / 2] as const;
    return polygon([
      [0, c[1]], [head, c[1] - head], [head, c[1] - t], [c[0] - t, c[1] - t], [c[0] - t, head], [c[0] - head, head], [c[0], 0],
      [c[0] + head, head], [c[0] + t, head], [c[0] + t, c[1] - t], [w - head, c[1] - t], [w - head, c[1] - head], [w, c[1]],
      [w - head, c[1] + head], [w - head, c[1] + t], [c[0] + t, c[1] + t], [c[0] + t, h - head], [c[0] + head, h - head], [c[0], h],
      [c[0] - head, h - head], [c[0] - t, h - head], [c[0] - t, c[1] + t], [head, c[1] + t], [head, c[1] + head],
    ]);
  },
  bentArrow: (w, h) => {
    const t = Math.min(w, h) * 0.25;
    const head = Math.min(w, h) * 0.25;
    return new PathBuilder().move(0, h).line(0, head + t / 2).arc(t * 1.5, t * 1.5, 180, 90).line(w - head, head / 2 + t / 2 - t / 2).line(w - head, 0).line(w, head).line(w - head, 2 * head).line(w - head, head + t / 2).line(t * 1.5 + t, head + t / 2).arc(t / 2, t / 2, 270, -90).line(t, h).close();
  },
  uturnArrow: (w, h) => {
    const t = Math.min(w, h) * 0.25;
    return new PathBuilder().move(0, h).line(0, w / 2.5).arc(w / 2.5, w / 2.5, 180, 180).line((w * 4) / 5, h * 0.55).line(w, h * 0.55).line((w * 4) / 5 - t / 2, h * 0.8).line((w * 3) / 5 - t, h * 0.55).line((w * 4) / 5 - t, h * 0.55).line((w * 4) / 5 - t, w / 2.5).arc(w / 2.5 - t, w / 2.5 - t, 0, -180).line(t, h).close();
  },
  wedgeRectCallout: (w, h, a) => wedgeRect(w, h, w / 2 + (w * a('adj1', -20833)) / 100000, h / 2 + (h * a('adj2', 62500)) / 100000, 0),
  wedgeRoundRectCallout: (w, h, a) => wedgeRect(w, h, w / 2 + (w * a('adj1', -20833)) / 100000, h / 2 + (h * a('adj2', 62500)) / 100000, Math.min(w, h) * (pin(0, a('adj3', 16667), 50000) / 100000)),
  wedgeEllipseCallout: (w, h, a) => {
    const px = w / 2 + (w * a('adj1', -20833)) / 100000;
    const py = h / 2 + (h * a('adj2', 62500)) / 100000;
    const angle = (Math.atan2((py - h / 2) / h, (px - w / 2) / w) * 180) / Math.PI;
    const s = angle - 10;
    const e = angle + 10;
    const pt = (deg: number): [number, number] => [w / 2 + (w / 2) * Math.cos((deg * Math.PI) / 180), h / 2 + (h / 2) * Math.sin((deg * Math.PI) / 180)];
    const [ex, ey] = pt(e);
    return new PathBuilder().move(...pt(s)).line(px, py).line(ex, ey).arc(w / 2, h / 2, e, 340).close();
  },
  cloud: (w, h) => cloud(w, h),
  cloudCallout: (w, h) => cloud(w, h),
  heart: (w, h) =>
    new PathBuilder()
      .move(w / 2, h / 4)
      .cubic(w / 2 + (w * 10) / 48, -h / 3, w / 2 + (w * 49) / 48, h / 4, w / 2, h)
      .cubic(w / 2 - (w * 49) / 48, h / 4, w / 2 - (w * 10) / 48, -h / 3, w / 2, h / 4)
      .close(),
  lightningBolt: (w, h) =>
    polygon(
      ([[0.39, 0], [0.56, 0.3], [0.5, 0.33], [0.77, 0.57], [0.7, 0.6], [1, 1], [0.48, 0.66], [0.56, 0.62], [0.22, 0.42], [0.33, 0.38], [0, 0.17]] as [number, number][]).map(([x, y]) => [x * w, y * h]),
    ),
  sun: (w, h) => {
    const rays: PathBuilder[] = [new PathBuilder().ellipse(w * 0.25, h * 0.25, w * 0.5, h * 0.5)];
    for (let i = 0; i < 8; i++) {
      const t = (i * Math.PI) / 4;
      const p = (r: number, d: number): [number, number] => [w / 2 + (w / 2) * r * Math.cos(t + d), h / 2 + (h / 2) * r * Math.sin(t + d)];
      rays.push(polygon([p(1, 0), p(0.65, 0.12), p(0.65, -0.12)]));
    }
    return rays;
  },
  moon: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 50000), 87500)) / 100000;
    return new PathBuilder().move(w, h).arc(w, h / 2, 90, 180).arc(w - d, h / 2, 270, -180).close();
  },
  smileyFace: (w, h) => {
    const eye = Math.min(w, h) * 0.06;
    return [
      new PathBuilder().ellipse(0, 0, w, h),
      new PathBuilder().ellipse(w * 0.33 - eye, h * 0.36 - eye, eye * 2, eye * 2).ellipse(w * 0.67 - eye, h * 0.36 - eye, eye * 2, eye * 2),
      { d: new PathBuilder().move(w * 0.25, h * 0.65).quad(w / 2, h * 0.85, w * 0.75, h * 0.65).cmds, fill: 'none', stroke: true },
    ];
  },
  can: (w, h, a) => {
    const ry = (Math.min(w, h) * pin(0, a('adj', 25000), (50000 * h) / Math.min(w, h))) / 200000;
    const body = new PathBuilder().move(0, ry).arc(w / 2, ry, 180, -180).line(w, h - ry).arc(w / 2, ry, 0, 180).close();
    const top: OutlinePart = { d: new PathBuilder().ellipse(0, 0, w, ry * 2).cmds, fill: 'lighten', stroke: true };
    return [{ d: body.cmds, fill: 'norm', stroke: true }, top];
  },
  flowChartMagneticDisk: (w, h) => OUTLINES.can!(w, h, () => 25000 * (h / Math.min(w, h)) * 0.66),
  cube: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 25000), 100000)) / 100000;
    return [
      { d: polygon([[0, d], [w - d, d], [w - d, h], [0, h]]).cmds, fill: 'norm', stroke: true },
      { d: polygon([[0, d], [d, 0], [w, 0], [w - d, d]]).cmds, fill: 'lighten', stroke: true },
      { d: polygon([[w - d, h], [w - d, d], [w, 0], [w, h - d]]).cmds, fill: 'darken', stroke: true },
    ];
  },
  bevel: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 12500), 50000)) / 100000;
    return [
      { d: polygon([[d, d], [w - d, d], [w - d, h - d], [d, h - d]]).cmds, fill: 'norm', stroke: true },
      { d: polygon([[0, 0], [w, 0], [w - d, d], [d, d]]).cmds, fill: 'lightenLess', stroke: true },
      { d: polygon([[w, 0], [w, h], [w - d, h - d], [w - d, d]]).cmds, fill: 'darkenLess', stroke: true },
      { d: polygon([[0, h], [d, h - d], [w - d, h - d], [w, h]]).cmds, fill: 'darken', stroke: true },
      { d: polygon([[0, 0], [d, d], [d, h - d], [0, h]]).cmds, fill: 'lighten', stroke: true },
    ];
  },
  foldedCorner: (w, h, a) => {
    const d = (Math.min(w, h) * pin(0, a('adj', 16667), 50000)) / 100000;
    return [
      { d: polygon([[0, 0], [w, 0], [w, h - d], [w - d, h], [0, h]]).cmds, fill: 'norm', stroke: true },
      { d: polygon([[w - d, h], [w - d * 0.8, h - d * 0.8], [w, h - d]]).cmds, fill: 'darkenLess', stroke: true },
    ];
  },
  flowChartProcess: (w, h) => polygon([[0, 0], [w, 0], [w, h], [0, h]]),
  flowChartPredefinedProcess: (w, h) => [
    polygon([[0, 0], [w, 0], [w, h], [0, h]]),
    { d: new PathBuilder().move(w / 8, 0).line(w / 8, h).move((w * 7) / 8, 0).line((w * 7) / 8, h).cmds, fill: 'none', stroke: true },
  ],
  flowChartInternalStorage: (w, h) => [
    polygon([[0, 0], [w, 0], [w, h], [0, h]]),
    { d: new PathBuilder().move(w / 8, 0).line(w / 8, h).move(0, h / 8).line(w, h / 8).cmds, fill: 'none', stroke: true },
  ],
  flowChartDocument: (w, h) =>
    new PathBuilder().move(0, 0).line(w, 0).line(w, h * 0.8).cubic(w * 0.75, h * 0.62, w * 0.25, h * 1.12, 0, h * 0.92).close(),
  flowChartMultidocument: (w, h) => [
    polygon([[w * 0.1, 0], [w, 0], [w, h * 0.7], [w * 0.95, h * 0.7], [w * 0.95, h * 0.05], [w * 0.1, h * 0.05]]),
    new PathBuilder().move(0, h * 0.1).line(w * 0.9, h * 0.1).line(w * 0.9, h * 0.82).cubic(w * 0.7, h * 0.66, w * 0.2, h * 1.12, 0, h * 0.94).close(),
  ],
  flowChartManualInput: (w, h) => polygon([[0, h / 5], [w, 0], [w, h], [0, h]]),
  flowChartPunchedCard: (w, h) => polygon([[w / 5, 0], [w, 0], [w, h], [0, h], [0, h / 5]]),
  flowChartPunchedTape: (w, h) =>
    new PathBuilder().move(0, h / 10).cubic(w / 4, h / 3, w / 4, -h / 6, w / 2, h / 10).cubic((w * 3) / 4, h / 3, (w * 3) / 4, -h / 6, w, h / 10).line(w, (h * 9) / 10).cubic((w * 3) / 4, (h * 2) / 3, (w * 3) / 4, (h * 7) / 6, w / 2, (h * 9) / 10).cubic(w / 4, (h * 2) / 3, w / 4, (h * 7) / 6, 0, (h * 9) / 10).close(),
  flowChartSummingJunction: (w, h) => [
    new PathBuilder().ellipse(0, 0, w, h),
    { d: new PathBuilder().move(w * 0.15, h * 0.15).line(w * 0.85, h * 0.85).move(w * 0.85, h * 0.15).line(w * 0.15, h * 0.85).cmds, fill: 'none', stroke: true },
  ],
  flowChartOr: (w, h) => [
    new PathBuilder().ellipse(0, 0, w, h),
    { d: new PathBuilder().move(w / 2, 0).line(w / 2, h).move(0, h / 2).line(w, h / 2).cmds, fill: 'none', stroke: true },
  ],
  flowChartCollate: (w, h) => polygon([[0, 0], [w, 0], [0, h], [w, h]]),
  flowChartSort: (w, h) => [OUTLINES.diamond!(w, h, () => 0) as PathBuilder, { d: new PathBuilder().move(0, h / 2).line(w, h / 2).cmds, fill: 'none', stroke: true }],
  flowChartOfflineStorage: (w, h) => polygon([[0, 0], [w, 0], [w / 2, h]]),
  flowChartOnlineStorage: (w, h) => new PathBuilder().move(w / 6, 0).line(w, 0).arc(w / 6, h / 2, 270, -180).line(w / 6, h).arc(w / 6, h / 2, 90, 180).close(),
  flowChartMagneticTape: (w, h) => new PathBuilder().ellipse(0, 0, w, h),
  flowChartMagneticDrum: (w, h) => new PathBuilder().move(w / 6, 0).line((w * 5) / 6, 0).arc(w / 6, h / 2, 270, 180).line(w / 6, h).arc(w / 6, h / 2, 90, 180).close(),
  flowChartDisplay: (w, h) => new PathBuilder().move(0, h / 2).line(w / 6, 0).line((w * 5) / 6, 0).arc(w / 6, h / 2, 270, 180).line(w / 6, h).close(),
  flowChartDelay: (w, h) => new PathBuilder().move(0, 0).line(w / 2, 0).arc(w / 2, h / 2, 270, 180).line(0, h).close(),
  funnel: (w, h) => polygon([[0, 0], [w, 0], [w * 0.6, h * 0.55], [w * 0.6, h], [w * 0.4, h], [w * 0.4, h * 0.55]]),
  wave: (w, h) => {
    const d = h * 0.125;
    return new PathBuilder().move(0, d).cubic(w / 3, -d, (w * 2) / 3, 3 * d, w, d).line(w, h - d).cubic((w * 2) / 3, h + d, w / 3, h - 3 * d, 0, h - d).close();
  },
  doubleWave: (w, h) => {
    const d = h * 0.0625;
    return new PathBuilder().move(0, d).cubic(w / 6, -d, w / 3, 3 * d, w / 2, d).cubic((w * 2) / 3, -d, (w * 5) / 6, 3 * d, w, d).line(w, h - d).cubic((w * 5) / 6, h + d, (w * 2) / 3, h - 3 * d, w / 2, h - d).cubic(w / 3, h + d, w / 6, h - 3 * d, 0, h - d).close();
  },
  leftBracket: (w, h) => ({ d: new PathBuilder().move(w, h).arc(w, h / 12, 90, 90).line(0, h / 12).arc(w, h / 12, 180, 90).cmds, fill: 'none', stroke: true }),
  rightBracket: (w, h) => ({ d: new PathBuilder().move(0, 0).arc(w, h / 12, 270, 90).line(w, (h * 11) / 12).arc(w, h / 12, 0, 90).cmds, fill: 'none', stroke: true }),
  leftBrace: (w, h) => ({ d: new PathBuilder().move(w, h).arc(w / 2, h / 12, 90, 90).line(w / 2, (h * 7) / 12).arc(w / 2, h / 12, 0, -90).arc(w / 2, h / 12, 90, -90).line(w / 2, h / 12).arc(w / 2, h / 12, 180, 90).cmds, fill: 'none', stroke: true }),
  rightBrace: (w, h) => ({ d: new PathBuilder().move(0, 0).arc(w / 2, h / 12, 270, 90).line(w / 2, (h * 5) / 12).arc(w / 2, h / 12, 180, -90).arc(w / 2, h / 12, 270, -90).line(w / 2, (h * 11) / 12).arc(w / 2, h / 12, 0, 90).cmds, fill: 'none', stroke: true }),
  bracketPair: (w, h) => {
    const r = Math.min(w, h) / 6;
    return [
      { d: new PathBuilder().move(r, h).arc(r, r, 90, 90).line(0, r).arc(r, r, 180, 90).move(w - r, 0).arc(r, r, 270, 90).line(w, h - r).arc(r, r, 0, 90).cmds, fill: 'none', stroke: true },
    ];
  },
  bracePair: (w, h) => {
    const r = Math.min(w, h) / 12;
    return [
      { d: new PathBuilder().move(2 * r, h).arc(r, r, 90, 90).line(r, h / 2 + r).arc(r, r, 0, -90).arc(r, r, 90, -90).line(r, r).arc(r, r, 180, 90).cmds, fill: 'none', stroke: true },
      { d: new PathBuilder().move(w - 2 * r, 0).arc(r, r, 270, 90).line(w - r, h / 2 - r).arc(r, r, 180, -90).arc(r, r, 270, -90).line(w - r, h - r).arc(r, r, 0, 90).cmds, fill: 'none', stroke: true },
    ];
  },
  ribbon2: (w, h) => polygon([[0, h * 0.25], [w * 0.2, h * 0.25], [w * 0.2, 0], [w * 0.8, 0], [w * 0.8, h * 0.25], [w, h * 0.25], [w * 0.9, h * 0.6], [w, h * 0.95], [w * 0.8, h * 0.95], [w * 0.8, h * 0.7], [w * 0.2, h * 0.7], [w * 0.2, h * 0.95], [0, h * 0.95], [w * 0.1, h * 0.6]]),
  ribbon: (w, h) => polygon([[0, 0], [w * 0.2, 0], [w * 0.2, h * 0.3], [w * 0.8, h * 0.3], [w * 0.8, 0], [w, 0], [w * 0.9, h * 0.35], [w, h * 0.7], [w * 0.8, h * 0.7], [w * 0.8, h], [w * 0.2, h], [w * 0.2, h * 0.7], [0, h * 0.7], [w * 0.1, h * 0.35]]),
  verticalScroll: (w, h) => roundRect(w, h, Math.min(w, h) / 8),
  horizontalScroll: (w, h) => roundRect(w, h, Math.min(w, h) / 8),
  gear6: (w, h) => radial(w, h, 12, 0.8),
  gear9: (w, h) => radial(w, h, 18, 0.84),
  line: (w, h) => [{ d: new PathBuilder().move(0, 0).line(w, h).cmds, fill: 'none', stroke: true }],
  lineInv: (w, h) => [{ d: new PathBuilder().move(0, h).line(w, 0).cmds, fill: 'none', stroke: true }],
};

for (const name of ['actionButtonBlank', 'actionButtonHome', 'actionButtonHelp', 'actionButtonInformation', 'actionButtonForwardNext', 'actionButtonBackPrevious', 'actionButtonEnd', 'actionButtonBeginning', 'actionButtonReturn', 'actionButtonDocument', 'actionButtonSound', 'actionButtonMovie']) {
  OUTLINES[name] = OUTLINES.bevel!;
}
for (const [name, base] of [['leftArrowCallout', 'leftArrow'], ['rightArrowCallout', 'rightArrow'], ['upArrowCallout', 'upArrow'], ['downArrowCallout', 'downArrow'], ['leftRightArrowCallout', 'leftRightArrow'], ['upDownArrowCallout', 'upDownArrow'], ['quadArrowCallout', 'quadArrow'], ['curvedRightArrow', 'rightArrow'], ['curvedLeftArrow', 'leftArrow'], ['curvedUpArrow', 'upArrow'], ['curvedDownArrow', 'downArrow'], ['swooshArrow', 'rightArrow'], ['circularArrow', 'blockArc'], ['leftCircularArrow', 'blockArc'], ['leftRightCircularArrow', 'blockArc'], ['ellipseRibbon', 'ribbon'], ['ellipseRibbon2', 'ribbon2'], ['leftRightRibbon', 'ribbon2'], ['leftUpArrow', 'leftArrow'], ['leftRightUpArrow', 'leftRightArrow'], ['bentUpArrow', 'upArrow'], ['chartPlus', 'plus'], ['chartX', 'mathMultiply'], ['chartStar', 'star8']] as const) {
  OUTLINES[name] = OUTLINES[base]!;
}

/** Whether a preset has its own outline (others draw as rectangles). */
export function hasOutline(geometry: string): boolean {
  return geometry in OUTLINES;
}

/** The outline parts of a preset shape in a w × h box. */
export function presetOutline(geometry: string | undefined, w: number, h: number, adjust?: Adjust): OutlinePart[] {
  const outline = OUTLINES[geometry ?? 'rect'] ?? OUTLINES.rect!;
  const a = (name: string, fallback: number) => {
    const v = adjust?.[name];
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  };
  const out = outline(Math.max(0, w), Math.max(0, h), a);
  const list: Part[] = Array.isArray(out) ? out : [out];
  return list.map((part) => (part instanceof PathBuilder ? { d: part.cmds, fill: 'norm' as const, stroke: true } : part));
}

/**
 * Where text goes inside a preset shape, as insets from the box: shapes
 * whose outline leaves the corners empty keep text inside the outline.
 */
export function textRect(geometry: string | undefined, w: number, h: number): { x: number; y: number; w: number; h: number } {
  switch (geometry) {
    case 'ellipse':
    case 'flowChartConnector':
    case 'donut': {
      const k = (1 - Math.SQRT1_2) / 2;
      return { x: w * k, y: h * k, w: w * (1 - 2 * k), h: h * (1 - 2 * k) };
    }
    case 'diamond':
    case 'flowChartDecision':
      return { x: w / 4, y: h / 4, w: w / 2, h: h / 2 };
    case 'triangle':
      return { x: w / 4, y: h / 2, w: w / 2, h: h / 2 };
    case 'rtTriangle':
      return { x: w / 12, y: (h * 7) / 12, w: w / 2, h: (h * 5) / 12 };
    case 'chevron':
    case 'homePlate':
      return { x: 0, y: 0, w: w * 0.8, h };
    case 'cube':
      return { x: 0, y: h * 0.25, w: w * 0.75, h: h * 0.75 };
    case 'can':
      return { x: 0, y: h * 0.25, w, h: h * 0.7 };
    default:
      return { x: 0, y: 0, w, h };
  }
}

/** Where connectors glue to a shape: top, left, bottom, right middles (PowerPoint's order for most presets). */
export function connectionSites(w: number, h: number): { x: number; y: number }[] {
  return [
    { x: w / 2, y: 0 },
    { x: 0, y: h / 2 },
    { x: w / 2, y: h },
    { x: w, y: h / 2 },
  ];
}
