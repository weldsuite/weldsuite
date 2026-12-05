/**
 * Slide transitions compiled for the player: what each of the two slide
 * layers does (keyframes for `Element.animate`), or for the transitions that
 * break the slide into pieces, which pieces of the new slide show at a given
 * progress (drawn on a canvas). Morph pairs the elements of two slides.
 *
 * Directions name where things move: `push` `left` moves both slides to the
 * left, so the new slide comes in from the right; `wipe` `left` sweeps
 * leftward, starting at the right edge; `cover` `left` slides the new slide
 * in leftward; `uncover` `left` slides the old slide away leftward.
 */

import { LINE_BREAK, OBJECT } from '@weldsuite/docs-engine';
import { multiply, type Matrix } from '../display/display';
import { textStoryId, type Presentation } from '../model/presentation';
import type { ElementNode, Transition } from '../model/types';
import { transitionPreset } from './catalog';

export interface LayerFrame {
  offset?: number;
  opacity?: number;
  transform?: string;
  clipPath?: string;
  easing?: string;
}

export type PieceKind = 'randomBars' | 'dissolve' | 'checker' | 'blinds';

export interface MorphPair {
  from: string;
  to: string;
  /** Maps the new element's box onto the old one's: where the new element starts. */
  start: string;
}

export interface MorphPlan {
  pairs: MorphPair[];
  /** Old elements without a partner. */
  leaving: string[];
  /** New elements without a partner. */
  entering: string[];
}

export interface TransitionPlan {
  type: string;
  option: string | undefined;
  /** Milliseconds. */
  duration: number;
  mode: 'cut' | 'layers' | 'pieces' | 'morph';
  easing: string;
  /** Which layer draws on top while they animate. */
  top: 'incoming' | 'outgoing';
  outgoing: LayerFrame[];
  incoming: LayerFrame[];
  /** Colour behind both layers (`through black`). */
  stage: string | null;
  pieces?: { kind: PieceKind; option: string | undefined };
}

type V = [number, number];

const VECTORS: Record<string, V> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, -1],
  down: [0, 1],
  leftUp: [-1, -1],
  rightUp: [1, -1],
  leftDown: [-1, 1],
  rightDown: [1, 1],
};

const OPPOSITE: Record<string, string> = {
  left: 'right',
  right: 'left',
  up: 'down',
  down: 'up',
  leftUp: 'rightDown',
  rightDown: 'leftUp',
  rightUp: 'leftDown',
  leftDown: 'rightUp',
  vertOut: 'vertOut',
  horzOut: 'horzOut',
  vertIn: 'vertIn',
  horzIn: 'horzIn',
};

function vec(option: string | undefined): V {
  return VECTORS[option ?? ''] ?? VECTORS.left!;
}

function move(v: V, f: number): string {
  const x = Math.round(v[0] * f * 1000) / 10;
  const y = Math.round(v[1] * f * 1000) / 10;
  return `translate(${x}%, ${y}%)`;
}

function wipeClip(option: string | undefined, shown: boolean): string {
  if (shown) return 'inset(0% 0% 0% 0%)';
  switch (option) {
    case 'right':
      return 'inset(0% 100% 0% 0%)';
    case 'up':
      return 'inset(100% 0% 0% 0%)';
    case 'down':
      return 'inset(0% 0% 100% 0%)';
    default:
      return 'inset(0% 0% 0% 100%)';
  }
}

function pct(v: number): number {
  return Math.round(v * 100) / 100;
}

function diamond(r: number): string {
  return `polygon(50% ${pct(50 - r)}%, ${pct(50 + r)}% 50%, 50% ${pct(50 + r)}%, ${pct(50 - r)}% 50%)`;
}

function plus(r: number): string {
  const t = r / 2;
  const p = [
    [50 - t, 50 - r],
    [50 + t, 50 - r],
    [50 + t, 50 - t],
    [50 + r, 50 - t],
    [50 + r, 50 + t],
    [50 + t, 50 + t],
    [50 + t, 50 + r],
    [50 - t, 50 + r],
    [50 - t, 50 + t],
    [50 - r, 50 + t],
    [50 - r, 50 - t],
    [50 - t, 50 - t],
  ];
  return `polygon(${p.map(([x, y]) => `${pct(x!)}% ${pct(y!)}%`).join(', ')})`;
}

/** `spokes` wedges swept `fraction` (0–1) of the way round, from twelve o'clock, as a clip polygon. */
export function clockPolygon(spokes: number, fraction: number): string {
  const n = Math.max(1, spokes);
  const sweep = (360 / n) * Math.min(1, Math.max(0, fraction));
  const pts: string[] = [];
  const steps = Math.max(1, Math.ceil(sweep / 10));
  for (let w = 0; w < n; w++) {
    const start = (360 / n) * w - 90;
    pts.push('50% 50%');
    for (let k = 0; k <= steps; k++) {
      const a = ((start + (sweep * k) / steps) * Math.PI) / 180;
      pts.push(`${pct(50 + Math.cos(a) * 75)}% ${pct(50 + Math.sin(a) * 75)}%`);
    }
  }
  pts.push('50% 50%');
  return `polygon(${pts.join(', ')})`;
}

function splitClip(option: string | undefined, progress: number): string {
  const vertical = option === 'vertOut' || option === 'vertIn';
  const out = option === 'vertOut' || option === 'horzOut';
  if (out) {
    const a = pct(50 - 50 * progress);
    return vertical ? `inset(0% ${a}% 0% ${a}%)` : `inset(${a}% 0% ${a}% 0%)`;
  }
  const x = pct(50 * progress);
  return vertical
    ? `polygon(0% 0%, ${x}% 0%, ${x}% 100%, 0% 100%, 0% 0%, 100% 0%, ${pct(100 - x)}% 0%, ${pct(100 - x)}% 100%, 100% 100%, 100% 0%)`
    : `polygon(0% 0%, 100% 0%, 100% ${x}%, 0% ${x}%, 0% 0%, 0% 100%, 0% ${pct(100 - x)}%, 100% ${pct(100 - x)}%, 100% 100%, 0% 100%)`;
}

function sampled(count: number, make: (progress: number) => LayerFrame): LayerFrame[] {
  return Array.from({ length: count + 1 }, (_, i) => ({ ...make(i / count), offset: i / count }));
}

const PIECES: ReadonlySet<string> = new Set(['randomBars', 'dissolve', 'checker', 'blinds']);

export interface TransitionOptions {
  /** Going back a slide: directions turn round. */
  backwards?: boolean;
  reducedMotion?: boolean;
  /** Overrides a transition's own duration (kiosk and previews). */
  duration?: number;
}

/**
 * The plan for `transition` (a slide's own; none is a cut). Reduced motion
 * turns every transition into a short cross-fade.
 */
export function compileTransition(transition: Transition | undefined, options: TransitionOptions = {}): TransitionPlan {
  const type = transition?.type ?? 'cut';
  const preset = transitionPreset(type);
  let option = transition?.option ?? preset?.options?.[0];
  if (options.backwards && option && OPPOSITE[option]) option = OPPOSITE[option];
  const base: TransitionPlan = {
    type,
    option,
    duration: options.duration ?? transition?.duration ?? preset?.duration ?? 0,
    mode: 'layers',
    easing: 'ease-in-out',
    top: 'incoming',
    outgoing: [],
    incoming: [],
    stage: null,
  };
  const cut: TransitionPlan = { ...base, mode: 'cut', duration: 0 };
  if (!preset || type === 'cut') {
    if (type === 'cut' && option === 'black' && !options.reducedMotion) {
      return { ...base, duration: 240, outgoing: [{ opacity: 1 }, { opacity: 0 }], incoming: [{ opacity: 0 }, { opacity: 0 }, { opacity: 1 }], stage: '#000000', easing: 'linear' };
    }
    return cut;
  }
  if (options.reducedMotion) {
    return { ...base, duration: 150, easing: 'linear', outgoing: [{ opacity: 1 }, { opacity: 1 }], incoming: [{ opacity: 0 }, { opacity: 1 }] };
  }
  const v = vec(option);
  switch (type) {
    case 'fade':
      if (option === 'black') {
        return { ...base, easing: 'linear', stage: '#000000', outgoing: [{ opacity: 1, offset: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 0, offset: 1 }], incoming: [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 1 }] };
      }
      return { ...base, outgoing: [{ opacity: 1 }, { opacity: 1 }], incoming: [{ opacity: 0 }, { opacity: 1 }] };
    case 'push':
      return { ...base, outgoing: [{ transform: 'translate(0%, 0%)' }, { transform: move(v, 1) }], incoming: [{ transform: move(v, -1) }, { transform: 'translate(0%, 0%)' }] };
    case 'cover':
      return { ...base, outgoing: [{ transform: 'none' }, { transform: 'none' }], incoming: [{ transform: move(v, -1) }, { transform: 'translate(0%, 0%)' }] };
    case 'uncover':
    case 'reveal':
      return { ...base, top: 'outgoing', outgoing: [{ transform: 'translate(0%, 0%)' }, { transform: move(v, 1) }], incoming: [{ transform: 'none' }, { transform: 'none' }], easing: type === 'reveal' ? 'ease-in' : base.easing };
    case 'wipe':
      return { ...base, easing: 'linear', outgoing: [{ opacity: 1 }, { opacity: 1 }], incoming: [{ clipPath: wipeClip(option, false) }, { clipPath: wipeClip(option, true) }] };
    case 'split':
      return { ...base, easing: 'linear', outgoing: [{ opacity: 1 }, { opacity: 1 }], incoming: sampled(option === 'vertIn' || option === 'horzIn' ? 8 : 2, (t) => ({ clipPath: splitClip(option, t) })) };
    case 'zoom':
      return option === 'out'
        ? { ...base, top: 'outgoing', outgoing: [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.4)' }], incoming: [{ opacity: 1, transform: 'scale(1)' }, { opacity: 1, transform: 'scale(1)' }] }
        : { ...base, outgoing: [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.8)' }], incoming: [{ opacity: 0, transform: 'scale(0.5)' }, { opacity: 1, transform: 'scale(1)' }] };
    case 'shape': {
      const frames = option === 'diamond' ? sampled(2, (t) => ({ clipPath: diamond(t * 100) })) : option === 'plus' ? sampled(2, (t) => ({ clipPath: plus(t * 100) })) : [{ clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)' }];
      return { ...base, easing: 'ease-in', outgoing: [{ opacity: 1 }, { opacity: 1 }], incoming: frames };
    }
    case 'clock': {
      const spokes = Number(option) || 1;
      return { ...base, easing: 'linear', outgoing: [{ opacity: 1 }, { opacity: 1 }], incoming: sampled(24, (t) => ({ clipPath: clockPolygon(spokes, t) })) };
    }
    case 'morph':
      return { ...base, mode: 'morph', easing: 'ease-in-out', outgoing: [{ opacity: 1 }, { opacity: 0 }], incoming: [{ opacity: 0 }, { opacity: 1 }] };
    default:
      if (PIECES.has(type)) return { ...base, mode: 'pieces', easing: 'linear', pieces: { kind: type as PieceKind, option } };
      return { ...base, outgoing: [{ opacity: 1 }, { opacity: 1 }], incoming: [{ opacity: 0 }, { opacity: 1 }] };
  }
}

// ------------------------------------------------------------ pieces

export interface PieceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * The rectangles of the new slide that show at `progress` (0–1) on a canvas
 * of w by h pixels; the rest is the old slide. Deterministic for a seed.
 */
export function pieceRects(kind: PieceKind, option: string | undefined, progress: number, w: number, h: number, seed = 7): PieceRect[] {
  const t = Math.min(1, Math.max(0, progress));
  if (t <= 0) return [];
  if (t >= 1) return [{ x: 0, y: 0, w, h }];
  const out: PieceRect[] = [];
  switch (kind) {
    case 'blinds': {
      const n = 10;
      const horizontal = option !== 'vert';
      for (let i = 0; i < n; i++) {
        if (horizontal) out.push({ x: 0, y: (h / n) * i, w, h: (h / n) * t });
        else out.push({ x: (w / n) * i, y: 0, w: (w / n) * t, h });
      }
      return out;
    }
    case 'checker': {
      const cols = 8;
      const rows = Math.max(1, Math.round((cols * h) / w));
      const cw = w / cols;
      const ch = h / rows;
      const horizontal = option !== 'vert';
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const phase = Math.min(1, Math.max(0, t * 2 - ((r + c) % 2)));
          if (phase <= 0) continue;
          if (horizontal) out.push({ x: c * cw, y: r * ch, w: cw * phase, h: ch });
          else out.push({ x: c * cw, y: r * ch, w: cw, h: ch * phase });
        }
      }
      return out;
    }
    case 'randomBars': {
      const rand = seeded(seed);
      const n = 24;
      const horizontal = option !== 'vert';
      const order = Array.from({ length: n }, () => rand() * 0.85);
      for (let i = 0; i < n; i++) {
        const grow = Math.min(1, Math.max(0, (t - order[i]!) / 0.15));
        if (grow <= 0) continue;
        if (horizontal) out.push({ x: 0, y: (h / n) * i, w: w * grow, h: h / n + 0.5 });
        else out.push({ x: (w / n) * i, y: 0, w: w / n + 0.5, h: h * grow });
      }
      return out;
    }
    default: {
      const rand = seeded(seed);
      const cols = 32;
      const rows = Math.max(1, Math.round((cols * h) / w));
      const cw = w / cols;
      const ch = h / rows;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (rand() < t) out.push({ x: c * cw, y: r * ch, w: cw + 0.5, h: ch + 0.5 });
      return out;
    }
  }
}

// ------------------------------------------------------------ morph

function storyText(p: Presentation, id: string): string {
  const story = p.text.stories.get(textStoryId(id));
  return story ? story.text().split(OBJECT).join('').split(LINE_BREAK).join(' ').trim() : '';
}

/** What makes two elements "the same" without a shared name. */
function signature(p: Presentation, el: ElementNode): string | null {
  if (el.type === 'picture' || el.type === 'media') return el.src || el.media?.src ? `${el.type}|${el.src ?? el.media?.src}` : null;
  const text = storyText(p, el.id);
  return text ? `${el.type}|${text}` : null;
}

function top(p: Presentation, slideId: string): ElementNode[] {
  return p.elements(slideId).filter((e) => !e.hidden);
}

function boxMatrix(from: ElementNode, to: ElementNode): Matrix {
  const sx = to.w > 0 ? from.w / to.w : 1;
  const sy = to.h > 0 ? from.h / to.h : 1;
  const fc: Matrix = [1, 0, 0, 1, from.x + from.w / 2, from.y + from.h / 2];
  const tc: Matrix = [1, 0, 0, 1, -(to.x + to.w / 2), -(to.y + to.h / 2)];
  const dr = (((from.rotation ?? 0) - (to.rotation ?? 0)) * Math.PI) / 180;
  const rot: Matrix = [Math.cos(dr), Math.sin(dr), -Math.sin(dr), Math.cos(dr), 0, 0];
  const scale: Matrix = [sx, 0, 0, sy, 0, 0];
  return multiply(multiply(multiply(fc, rot), scale), tc);
}

export function cssMatrix(m: Matrix): string {
  return `matrix(${m.map((v) => Math.round(v * 1000) / 1000).join(', ')})`;
}

/**
 * Pairs the elements of two slides for Morph: by name first (a name used
 * once on each slide, or in order when repeated), then by type and text (or
 * picture source). Each element pairs at most once.
 */
export function compileMorph(p: Presentation, fromSlideId: string, toSlideId: string): MorphPlan {
  const from = top(p, fromSlideId);
  const to = top(p, toSlideId);
  const usedFrom = new Set<string>();
  const usedTo = new Set<string>();
  const pairs: MorphPair[] = [];
  const add = (a: ElementNode, b: ElementNode): void => {
    usedFrom.add(a.id);
    usedTo.add(b.id);
    pairs.push({ from: a.id, to: b.id, start: cssMatrix(boxMatrix(a, b)) });
  };
  const byName = (list: ElementNode[], skip: Set<string>): Map<string, ElementNode[]> => {
    const m = new Map<string, ElementNode[]>();
    for (const e of list) {
      if (skip.has(e.id) || !e.name) continue;
      m.set(e.name, [...(m.get(e.name) ?? []), e]);
    }
    return m;
  };
  const names = byName(to, usedTo);
  for (const [name, olds] of byName(from, usedFrom)) {
    const news = names.get(name);
    if (!news) continue;
    for (let i = 0; i < Math.min(olds.length, news.length); i++) add(olds[i]!, news[i]!);
  }
  const bySig = new Map<string, ElementNode[]>();
  for (const e of to) {
    if (usedTo.has(e.id)) continue;
    const s = signature(p, e);
    if (s) bySig.set(s, [...(bySig.get(s) ?? []), e]);
  }
  for (const e of from) {
    if (usedFrom.has(e.id)) continue;
    const s = signature(p, e);
    const match = s ? bySig.get(s)?.find((c) => !usedTo.has(c.id)) : undefined;
    if (match) add(e, match);
  }
  return {
    pairs,
    leaving: from.filter((e) => !usedFrom.has(e.id)).map((e) => e.id),
    entering: to.filter((e) => !usedTo.has(e.id)).map((e) => e.id),
  };
}
