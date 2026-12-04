/**
 * Builds outlines the way DrawingML describes them: move, line, arc (by
 * radii, start angle and sweep, from the current point), quadratic and cubic
 * curves, close. Arcs become cubic Béziers, so every outline is plain
 * M/L/C/Q/Z commands that SVG, canvas and PDF all draw.
 */

import type { PathCmd } from '@weldsuite/board-engine';

const RAD = Math.PI / 180;

export class PathBuilder {
  readonly cmds: PathCmd[] = [];
  private x = 0;
  private y = 0;

  move(x: number, y: number): this {
    this.cmds.push(['M', x, y]);
    this.x = x;
    this.y = y;
    return this;
  }

  line(x: number, y: number): this {
    this.cmds.push(['L', x, y]);
    this.x = x;
    this.y = y;
    return this;
  }

  quad(x1: number, y1: number, x: number, y: number): this {
    this.cmds.push(['Q', x1, y1, x, y]);
    this.x = x;
    this.y = y;
    return this;
  }

  cubic(x1: number, y1: number, x2: number, y2: number, x: number, y: number): this {
    this.cmds.push(['C', x1, y1, x2, y2, x, y]);
    this.x = x;
    this.y = y;
    return this;
  }

  /**
   * DrawingML `arcTo`: the current point lies on an ellipse with radii
   * `wr`, `hr` at angle `start` (degrees, clockwise from +x); sweep `sweep`
   * degrees (negative: counter-clockwise).
   */
  arc(wr: number, hr: number, start: number, sweep: number): this {
    if (wr <= 0 || hr <= 0 || sweep === 0) return this;
    const cx = this.x - wr * Math.cos(start * RAD);
    const cy = this.y - hr * Math.sin(start * RAD);
    const segments = Math.max(1, Math.ceil(Math.abs(sweep) / 90));
    const step = sweep / segments;
    let a = start;
    for (let i = 0; i < segments; i++) {
      const a1 = a * RAD;
      const a2 = (a + step) * RAD;
      const k = (4 / 3) * Math.tan((a2 - a1) / 4);
      const x1 = cx + wr * (Math.cos(a1) - k * Math.sin(a1));
      const y1 = cy + hr * (Math.sin(a1) + k * Math.cos(a1));
      const x2 = cx + wr * (Math.cos(a2) + k * Math.sin(a2));
      const y2 = cy + hr * (Math.sin(a2) - k * Math.cos(a2));
      this.cubic(x1, y1, x2, y2, cx + wr * Math.cos(a2), cy + hr * Math.sin(a2));
      a += step;
    }
    return this;
  }

  /** A whole ellipse inside a box. */
  ellipse(x: number, y: number, w: number, h: number, reverse = false): this {
    this.move(x, y + h / 2);
    const s = reverse ? -90 : 90;
    for (let i = 0; i < 4; i++) this.arc(w / 2, h / 2, 180 + i * s, s);
    return this.close();
  }

  polygon(points: [number, number][]): this {
    points.forEach(([x, y], i) => (i ? this.line(x, y) : this.move(x, y)));
    return this.close();
  }

  close(): this {
    this.cmds.push(['Z']);
    return this;
  }
}

/** SVG path data for commands. */
export function svgPathData(cmds: readonly PathCmd[]): string {
  const n = (v: number) => (Math.round(v * 100) / 100).toString();
  return cmds.map((c) => (c[0] === 'Z' ? 'Z' : c[0] + c.slice(1).map((v) => n(v as number)).join(' '))).join('');
}

/** Commands moved by (dx, dy). */
export function translatePath(cmds: readonly PathCmd[], dx: number, dy: number): PathCmd[] {
  return cmds.map((c) => (c[0] === 'Z' ? c : ([c[0], ...c.slice(1).map((v, i) => (v as number) + (i % 2 ? dy : dx))] as PathCmd)));
}

// ---------------------------------------------------------------------------
// DrawingML guide formulas, for custom geometry from .pptx files.

/** Angles in guides are 60000ths of a degree. */
const ANGLE = 60000;

export function builtinGuides(w: number, h: number): Map<string, number> {
  const ss = Math.min(w, h);
  const ls = Math.max(w, h);
  const g = new Map<string, number>([
    ['w', w],
    ['h', h],
    ['l', 0],
    ['t', 0],
    ['r', w],
    ['b', h],
    ['hc', w / 2],
    ['vc', h / 2],
    ['ss', ss],
    ['ls', ls],
    ['cd2', 10800000],
    ['cd4', 5400000],
    ['cd8', 2700000],
    ['3cd4', 16200000],
    ['3cd8', 8100000],
    ['5cd8', 13500000],
    ['7cd8', 18900000],
  ]);
  for (const d of [2, 3, 4, 5, 6, 8, 10, 12, 16, 32]) {
    g.set(`wd${d}`, w / d);
    g.set(`hd${d}`, h / d);
    g.set(`ssd${d}`, ss / d);
  }
  return g;
}

/** Evaluates guide formulas (multiply-divide, add-subtract, pin, sin, at2, …) in order into `guides`. */
export function evalGuides(guides: Map<string, number>, defs: readonly { name: string; fmla: string }[]): Map<string, number> {
  const val = (token: string): number => {
    const n = Number(token);
    return Number.isFinite(n) ? n : (guides.get(token) ?? 0);
  };
  for (const { name, fmla } of defs) {
    const [op, ...args] = fmla.trim().split(/\s+/);
    const [x = 0, y = 0, z = 0] = args.map(val);
    let v: number;
    switch (op) {
      case '*/':
        v = z === 0 ? 0 : (x * y) / z;
        break;
      case '+-':
        v = x + y - z;
        break;
      case '+/':
        v = z === 0 ? 0 : (x + y) / z;
        break;
      case '?:':
        v = x > 0 ? y : z;
        break;
      case 'abs':
        v = Math.abs(x);
        break;
      case 'at2':
        v = (Math.atan2(y, x) / RAD) * ANGLE;
        break;
      case 'cat2':
        v = x * Math.cos(Math.atan2(z, y));
        break;
      case 'cos':
        v = x * Math.cos((y / ANGLE) * RAD);
        break;
      case 'max':
        v = Math.max(x, y);
        break;
      case 'min':
        v = Math.min(x, y);
        break;
      case 'mod':
        v = Math.sqrt(x * x + y * y + z * z);
        break;
      case 'pin':
        v = y < x ? x : y > z ? z : y;
        break;
      case 'sat2':
        v = x * Math.sin(Math.atan2(z, y));
        break;
      case 'sin':
        v = x * Math.sin((y / ANGLE) * RAD);
        break;
      case 'sqrt':
        v = Math.sqrt(Math.max(0, x));
        break;
      case 'tan':
        v = x * Math.tan((y / ANGLE) * RAD);
        break;
      case 'val':
      default:
        v = x;
    }
    guides.set(name, Number.isFinite(v) ? v : 0);
  }
  return guides;
}

/** One command of a DrawingML custom path; values are guide names or numbers. */
export type CustomPathCmd =
  | { c: 'M' | 'L'; pt: [string, string] }
  | { c: 'A'; wR: string; hR: string; stAng: string; swAng: string }
  | { c: 'Q'; pts: [[string, string], [string, string]] }
  | { c: 'C'; pts: [[string, string], [string, string], [string, string]] }
  | { c: 'Z' };

export interface CustomPath {
  /** The path's own coordinate space (0: the shape's size). */
  w?: number;
  h?: number;
  fill?: 'norm' | 'none' | 'lighten' | 'lightenLess' | 'darken' | 'darkenLess';
  stroke?: boolean;
  cmds: CustomPathCmd[];
}

/** Custom geometry, as a .pptx `custGeom` holds it. */
export interface CustomGeometry {
  av?: { name: string; fmla: string }[];
  gd?: { name: string; fmla: string }[];
  paths: CustomPath[];
}

export interface OutlinePart {
  d: PathCmd[];
  fill: NonNullable<CustomPath['fill']>;
  stroke: boolean;
}

export function customOutline(geom: CustomGeometry, w: number, h: number, adjust?: Record<string, number>): OutlinePart[] {
  const guides = builtinGuides(w, h);
  evalGuides(guides, geom.av ?? []);
  if (adjust) for (const [k, v] of Object.entries(adjust)) guides.set(k, v);
  evalGuides(guides, geom.gd ?? []);
  return geom.paths.map((path) => {
    const sx = path.w ? w / path.w : 1;
    const sy = path.h ? h / path.h : 1;
    const v = (t: string) => {
      const n = Number(t);
      return Number.isFinite(n) ? n : (guides.get(t) ?? 0);
    };
    const b = new PathBuilder();
    for (const c of path.cmds) {
      if (c.c === 'M') b.move(v(c.pt[0]) * sx, v(c.pt[1]) * sy);
      else if (c.c === 'L') b.line(v(c.pt[0]) * sx, v(c.pt[1]) * sy);
      else if (c.c === 'A') b.arc(v(c.wR) * sx, v(c.hR) * sy, v(c.stAng) / ANGLE, v(c.swAng) / ANGLE);
      else if (c.c === 'Q') b.quad(v(c.pts[0][0]) * sx, v(c.pts[0][1]) * sy, v(c.pts[1][0]) * sx, v(c.pts[1][1]) * sy);
      else if (c.c === 'C')
        b.cubic(v(c.pts[0][0]) * sx, v(c.pts[0][1]) * sy, v(c.pts[1][0]) * sx, v(c.pts[1][1]) * sy, v(c.pts[2][0]) * sx, v(c.pts[2][1]) * sy);
      else b.close();
    }
    return { d: b.cmds, fill: path.fill ?? 'norm', stroke: path.stroke ?? true };
  });
}
