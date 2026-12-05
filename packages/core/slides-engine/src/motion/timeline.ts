/**
 * Compiles a slide's animation effects into build steps for the player.
 *
 * A step starts on a click (or by itself at the start of the slide, or when a
 * shape is clicked) and holds every effect that follows it with "with
 * previous" or "after previous" timing. Each effect becomes tracks: keyframes
 * for one target group, with a start offset inside the step, a duration, a
 * repeat count and what it leaves behind. Text builds (by paragraph, word or
 * letter) split the element's text items into units, each its own track.
 *
 * The player draws the display list through `applyTimeline`, which wraps the
 * animated elements (and text units) in groups the tracks name, then plays
 * the tracks with the Web Animations API. Nothing here touches the DOM.
 */

import type { TextMeasurer } from '@weldsuite/docs-engine';
import { paragraphTextItems, type DisplayEnv, type DisplayItem, type SlideDisplay } from '../display/display';
import { layoutTextBox } from '../layout/text';
import type { Presentation } from '../model/presentation';
import type { Color, EffectClass, EffectNode, ElementNode } from '../model/types';
import { resolveColor } from '../resolve/color';
import { colorContext } from '../resolve/inherit';
import { animationPreset, presetPath } from './catalog';

/** One keyframe, in the shape `Element.animate` takes (camelCase CSS properties). */
export interface MotionFrame {
  offset?: number;
  opacity?: number;
  transform?: string;
  clipPath?: string;
  filter?: string;
  easing?: string;
}

/** Inline style left on a group once a track is done (an empty string clears the property). */
export interface FinalStyle {
  visibility?: 'visible' | 'hidden';
  opacity?: string;
  transform?: string;
  clipPath?: string;
  filter?: string;
}

export interface MotionTrack {
  id: string;
  effect: string;
  /** The element the effect is on. */
  target: string;
  /** The wrapper group to animate: `~a:<element>` or, for a text unit, `~u:<element>:<n>`. */
  group: string;
  class: EffectClass;
  preset: string;
  /** Milliseconds from the start of the step. */
  start: number;
  duration: number;
  /** `Infinity` for "until the next click". */
  iterations: number;
  direction: 'normal' | 'alternate';
  easing: string;
  keyframes: MotionFrame[];
  /** `view-box` when the transform origin is a point on the slide rather than the element. */
  transformBox: 'fill-box' | 'view-box';
  transformOrigin: string;
  /** What stays when the track ends; null when the element returns to how it was (rewind). */
  final: FinalStyle | null;
}

export interface MediaAction {
  effect: string;
  target: string;
  action: 'play' | 'pause' | 'stop';
  start: number;
}

export interface BuildStep {
  id: string;
  trigger: 'auto' | 'click' | 'shape';
  /** For `shape`: the element whose click starts the step. */
  shape?: string;
  tracks: MotionTrack[];
  media: MediaAction[];
  /** Milliseconds until everything but looping tracks has finished. */
  duration: number;
}

export interface SlideTimeline {
  slideId: string;
  width: number;
  height: number;
  /** Played in order: an optional automatic first step, then one per click. */
  steps: BuildStep[];
  /** Started by clicking their shape, in any order and at any time. */
  triggered: BuildStep[];
  /** Style of each animated group before any step has played. */
  initial: Record<string, FinalStyle>;
  /** Text units by element: the element's text items, grouped as the effects build them. */
  textUnits: Record<string, DisplayItem[][]>;
  /** Elements to wrap (`~a:<id>`). */
  animated: string[];
}

export interface TimelineEnv {
  measurer: TextMeasurer;
  date?: string;
  /** Prefers-reduced-motion: every effect lands at once. */
  reducedMotion?: boolean;
}

export const ANIM_PREFIX = '~a:';
export const UNIT_PREFIX = '~u:';

export function animGroupId(elementId: string): string {
  return `${ANIM_PREFIX}${elementId}`;
}

export function unitGroupId(elementId: string, index: number): string {
  return `${UNIT_PREFIX}${elementId}:${index}`;
}

// ------------------------------------------------------------ geometry

interface Geo {
  x: number;
  y: number;
  w: number;
  h: number;
  sw: number;
  sh: number;
}

function tr(x: number, y: number): string {
  return `translate(${round(x)}px, ${round(y)}px)`;
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

type Dir = 'bottom' | 'left' | 'right' | 'top';

function flyOffset(dir: string | undefined, g: Geo): [number, number] {
  switch (dir as Dir) {
    case 'left':
      return [-(g.x + g.w), 0];
    case 'right':
      return [g.sw - g.x, 0];
    case 'top':
      return [0, -(g.y + g.h)];
    default:
      return [0, g.sh - g.y];
  }
}

/** The clip an edge-started wipe begins with (inset pointing at the edge it starts from). */
function wipeHidden(dir: string | undefined): string {
  switch (dir as Dir) {
    case 'left':
      return 'inset(0 100% 0 0)';
    case 'right':
      return 'inset(0 0 0 100%)';
    case 'top':
      return 'inset(0 0 100% 0)';
    default:
      return 'inset(100% 0 0 0)';
  }
}

/** The clip an exiting wipe ends with: the edge it names goes first. */
function wipeExitEnd(dir: string | undefined): string {
  switch (dir as Dir) {
    case 'left':
      return 'inset(0 0 0 100%)';
    case 'right':
      return 'inset(0 100% 0 0)';
    case 'top':
      return 'inset(100% 0 0 0)';
    default:
      return 'inset(0 0 100% 0)';
  }
}

/** Two bands, `x` percent wide each, along the left and right (or top and bottom) edges. */
function edgeBands(x: number, vertical: boolean): string {
  const a = round(x);
  const b = round(100 - x);
  return vertical
    ? `polygon(0% 0%, ${a}% 0%, ${a}% 100%, 0% 100%, 0% 0%, 100% 0%, ${b}% 0%, ${b}% 100%, 100% 100%, 100% 0%)`
    : `polygon(0% 0%, 100% 0%, 100% ${a}%, 0% ${a}%, 0% 0%, 0% 100%, 0% ${b}%, 100% ${b}%, 100% 100%, 0% 100%)`;
}

interface Built {
  frames: MotionFrame[];
  box?: 'view-box';
  origin?: string;
  /** Left behind by an emphasis effect (growShrink, transparency). */
  final?: FinalStyle;
  easing?: string;
}

function entranceFrames(preset: string, option: string | undefined, g: Geo): Built {
  switch (preset) {
    case 'appear':
      return { frames: [{ opacity: 0 }, { opacity: 1 }] };
    case 'fade':
      return { frames: [{ opacity: 0 }, { opacity: 1 }] };
    case 'flyIn': {
      const [dx, dy] = flyOffset(option, g);
      return { frames: [{ transform: tr(dx, dy) }, { transform: 'none' }] };
    }
    case 'floatIn':
      return { frames: [{ opacity: 0, transform: tr(0, option === 'down' ? -40 : 40) }, { opacity: 1, transform: 'none' }], easing: 'ease-out' };
    case 'wipe':
      return { frames: [{ clipPath: wipeHidden(option) }, { clipPath: 'inset(0 0 0 0)' }] };
    case 'split': {
      const vertical = option === 'vertOut' || option === 'vertIn';
      const out = option === 'vertOut' || option === 'horzOut';
      const closed = vertical ? 'inset(0 50% 0 50%)' : 'inset(50% 0 50% 0)';
      return out
        ? { frames: [{ clipPath: closed }, { clipPath: 'inset(0 0 0 0)' }] }
        : { frames: [{ clipPath: edgeBands(0, vertical) }, { clipPath: edgeBands(50, vertical) }] };
    }
    case 'zoom':
      if (option === 'slide') {
        return { frames: [{ opacity: 0, transform: 'scale(0.3)' }, { opacity: 1, transform: 'none' }], box: 'view-box', origin: `${round(g.sw / 2)}px ${round(g.sh / 2)}px` };
      }
      return { frames: [{ opacity: 0, transform: 'scale(0.01)' }, { opacity: 1, transform: 'none' }] };
    case 'growTurn':
      return { frames: [{ opacity: 0, transform: 'scale(0.01) rotate(-90deg)' }, { opacity: 1, transform: 'none' }] };
    case 'bounce': {
      const from = -(g.y + g.h);
      const hop = g.h * 0.3;
      return {
        frames: [
          { offset: 0, transform: tr(0, from), opacity: 1 },
          { offset: 0.4, transform: tr(0, 0), easing: 'ease-out' },
          { offset: 0.55, transform: tr(0, -hop) },
          { offset: 0.7, transform: tr(0, 0) },
          { offset: 0.85, transform: tr(0, -hop / 3) },
          { offset: 1, transform: 'none' },
        ],
        easing: 'ease-in',
      };
    }
    case 'swivel':
      return { frames: [{ opacity: 0, transform: 'scale(0.01, 1)' }, { opacity: 1, transform: 'none' }] };
    default:
      return { frames: [{ opacity: 0 }, { opacity: 1 }] };
  }
}

function reversed(frames: MotionFrame[]): MotionFrame[] {
  return [...frames].reverse().map((f) => (f.offset === undefined ? { ...f } : { ...f, offset: 1 - f.offset }));
}

function exitFrames(preset: string, option: string | undefined, g: Geo): Built {
  switch (preset) {
    case 'disappear':
      return { frames: [{ opacity: 1 }, { opacity: 0 }] };
    case 'flyOut':
      return { frames: reversed(entranceFrames('flyIn', option, g).frames) };
    case 'floatOut':
      return { frames: reversed(entranceFrames('floatIn', option === 'up' ? 'down' : 'up', g).frames) };
    case 'wipe':
      return { frames: [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: wipeExitEnd(option) }] };
    case 'zoom': {
      const b = entranceFrames('zoom', option, g);
      return { ...b, frames: reversed(b.frames) };
    }
    default:
      return { frames: [{ opacity: 1 }, { opacity: 0 }] };
  }
}

function emphasisFrames(effect: EffectNode, g: Geo, color: string | undefined): Built {
  const amount = effect.amount;
  switch (effect.preset) {
    case 'pulse': {
      const s = amount && amount > 0 ? amount : 1.1;
      return { frames: [{ transform: 'none' }, { transform: `scale(${s})` }, { transform: 'none' }] };
    }
    case 'spin': {
      const deg = (amount && amount !== 0 ? amount : 360) * (effect.option === 'counter' ? -1 : 1);
      return { frames: [{ transform: 'rotate(0deg)' }, { transform: `rotate(${deg}deg)` }] };
    }
    case 'growShrink': {
      const s = amount && amount > 0 ? amount : 1.5;
      return { frames: [{ transform: 'none' }, { transform: `scale(${s})` }], final: { transform: `scale(${s})` } };
    }
    case 'teeter':
      return { frames: [{ transform: 'none' }, { transform: 'rotate(-5deg)' }, { transform: 'rotate(5deg)' }, { transform: 'rotate(-5deg)' }, { transform: 'rotate(5deg)' }, { transform: 'none' }] };
    case 'transparency': {
      const o = 1 - Math.min(1, Math.max(0, amount ?? 0.5));
      return { frames: [{ opacity: 1 }, { opacity: o }], final: { opacity: String(o) } };
    }
    case 'colorPulse': {
      const glow = color ? `drop-shadow(0px 0px 10px ${color})` : 'brightness(1.35) saturate(1.4)';
      return { frames: [{ filter: 'none' }, { filter: glow }, { filter: 'none' }] };
    }
    default:
      return { frames: [{ transform: 'none' }, { transform: 'none' }] };
  }
}

// ------------------------------------------------------------ paths

type Pt = [number, number];

/** The commands and numbers of an SVG path, in order; anything else is skipped. */
function pathTokens(d: string): string[] {
  const out: string[] = [];
  const number = /-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?/iy;
  for (let at = 0; at < d.length; ) {
    const ch = d[at]!;
    if ('MLHVCQZ'.includes(ch.toUpperCase())) {
      out.push(ch);
      at++;
      continue;
    }
    number.lastIndex = at;
    const m = number.exec(d);
    if (m) {
      out.push(m[0]);
      at = number.lastIndex;
    } else at++;
  }
  return out;
}

/** An SVG path (M L H V C Q Z, absolute or relative) as a dense polyline. */
export function flattenPath(d: string): Pt[] {
  const tokens = pathTokens(d);
  const out: Pt[] = [];
  let i = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  const num = (): number => Number(tokens[i++]);
  const push = (x: number, y: number): void => {
    out.push([x, y]);
    cx = x;
    cy = y;
  };
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i]!)) cmd = tokens[i++]!;
    else if (!cmd) break;
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    switch (cmd.toUpperCase()) {
      case 'M': {
        const x = num() + ox;
        const y = num() + oy;
        push(x, y);
        sx = x;
        sy = y;
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L':
        push(num() + ox, num() + oy);
        break;
      case 'H':
        push(num() + ox, cy);
        break;
      case 'V':
        push(cx, num() + oy);
        break;
      case 'C': {
        const x1 = num() + ox;
        const y1 = num() + oy;
        const x2 = num() + ox;
        const y2 = num() + oy;
        const x = num() + ox;
        const y = num() + oy;
        const x0 = cx;
        const y0 = cy;
        for (let k = 1; k <= 16; k++) {
          const t = k / 16;
          const u = 1 - t;
          out.push([u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y]);
        }
        cx = x;
        cy = y;
        break;
      }
      case 'Q': {
        const x1 = num() + ox;
        const y1 = num() + oy;
        const x = num() + ox;
        const y = num() + oy;
        const x0 = cx;
        const y0 = cy;
        for (let k = 1; k <= 12; k++) {
          const t = k / 12;
          const u = 1 - t;
          out.push([u * u * x0 + 2 * u * t * x1 + t * t * x, u * u * y0 + 2 * u * t * y1 + t * t * y]);
        }
        cx = x;
        cy = y;
        break;
      }
      case 'Z':
        push(sx, sy);
        cmd = '';
        break;
      default:
        i = tokens.length;
    }
  }
  return out;
}

/** `count` points at equal distances along the path, first and last included. */
export function samplePath(d: string, count: number): Pt[] {
  const pts = flattenPath(d);
  if (pts.length === 0) return [];
  if (pts.length === 1) return Array.from({ length: count }, () => [pts[0]![0], pts[0]![1]] as Pt);
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1]! + Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]));
  const total = cum[cum.length - 1]!;
  const out: Pt[] = [];
  let seg = 1;
  for (let s = 0; s < count; s++) {
    const at = count === 1 ? 0 : (total * s) / (count - 1);
    while (seg < pts.length - 1 && cum[seg]! < at) seg++;
    const span = cum[seg]! - cum[seg - 1]!;
    const f = span > 0 ? (at - cum[seg - 1]!) / span : 0;
    const a = pts[seg - 1]!;
    const b = pts[seg]!;
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

function pathFrames(effect: EffectNode, g: Geo): Built {
  const d = effect.preset === 'custom' ? (effect.path ?? 'M 0 0 L 0 0') : effect.path || presetPath(effect.preset, effect.option);
  const points = samplePath(d, 24);
  if (points.length === 0) return { frames: [{ transform: 'none' }, { transform: 'none' }] };
  const frames = points.map(([x, y], k) => ({ offset: k / (points.length - 1), transform: tr(x * g.sw, y * g.sh) }));
  return { frames, final: { transform: frames[frames.length - 1]!.transform } };
}

// ------------------------------------------------------------ text units

/** A shape's text items per paragraph, positioned in the slide as the display list has them. */
function paragraphItems(p: Presentation, el: ElementNode, slideId: string, env: DisplayEnv): { level: number; items: DisplayItem[] }[] | null {
  const layout = layoutTextBox(p, el, env);
  if (!layout || layout.empty) return null;
  const sn = p.slideNumber(slideId);
  return layout.paragraphs.map((para) => {
    const items: DisplayItem[] = [];
    paragraphTextItems([para], el.x, el.y, sn, env, items);
    return { level: para.level, items };
  });
}

function graphemes(text: string): string[] {
  return Array.from(text);
}

/** Splits a text item into the pieces `split` asks for, keeping their x positions. */
function splitItem(item: Extract<DisplayItem, { kind: 'text' }>, mode: 'word' | 'letter', measurer: TextMeasurer): DisplayItem[] {
  const pieces = mode === 'letter' ? graphemes(item.text) : (item.text.match(/\S+\s*|\s+/g) ?? [item.text]);
  if (pieces.length <= 1) return [item];
  const out: DisplayItem[] = [];
  let prefix = '';
  for (const piece of pieces) {
    const x = item.x + measurer.measure(prefix, item.font) + (item.spacing ?? 0) * graphemes(prefix).length;
    out.push({ ...item, x, text: piece, width: measurer.measure(piece, item.font) });
    prefix += piece;
  }
  return out;
}

export type TextUnitMode = 'paragraph' | 'word' | 'letter';

/** The units an element's text builds in: lists of display items in drawing order. */
export function textUnits(p: Presentation, el: ElementNode, slideId: string, mode: TextUnitMode, level: number, env: DisplayEnv): DisplayItem[][] | null {
  const paras = paragraphItems(p, el, slideId, env);
  if (!paras) return null;
  const units: DisplayItem[][] = [];
  if (mode === 'paragraph') {
    for (const para of paras) {
      if (!para.items.length) continue;
      if (units.length === 0 || para.level < level) units.push([...para.items]);
      else units[units.length - 1]!.push(...para.items);
    }
    return units;
  }
  let pending: DisplayItem[] = [];
  for (const para of paras) {
    for (const item of para.items) {
      if (item.kind !== 'text') {
        pending.push(item);
        continue;
      }
      for (const piece of splitItem(item, mode, env.measurer)) {
        units.push([...pending, piece]);
        pending = [];
      }
    }
  }
  if (pending.length && units.length) units[units.length - 1]!.push(...pending);
  return units;
}

// ------------------------------------------------------------ compile

const PERSIST_EMPHASIS = new Set(['growShrink', 'transparency']);
const RESET: FinalStyle = { visibility: 'visible', opacity: '', transform: '', clipPath: '', filter: '' };

interface Unit {
  group: string;
  /** Extra delay before this unit, from the effect's own start. */
  offset: number;
  /** Starts a new click step (the next paragraph of a click build). */
  newStep: boolean;
  /** Starts after the previous unit ended (the later paragraphs of a with/after build). */
  afterPrev: boolean;
}

function buildMode(effect: EffectNode): TextUnitMode | null {
  switch (effect.build) {
    case 'byParagraph':
      return 'paragraph';
    case 'byWord':
      return 'word';
    case 'byLetter':
      return 'letter';
    default:
      return null;
  }
}

export function compileSlideTimeline(p: Presentation, slideId: string, env: TimelineEnv): SlideTimeline {
  const { width, height } = p.props;
  const tl: SlideTimeline = { slideId, width, height, steps: [], triggered: [], initial: {}, textUnits: {}, animated: [] };
  const reduced = env.reducedMotion === true;
  const denv: DisplayEnv = { measurer: env.measurer, mode: 'show', date: env.date };
  const unitMode = new Map<string, string>();
  const animated = new Set<string>();

  let cur: BuildStep | null = null;
  let prevStart = 0;
  let prevEnd = 0;
  let hideNext: MotionTrack[] = [];
  let seq = 0;

  const open = (trigger: BuildStep['trigger'], shape?: string): BuildStep => {
    const step: BuildStep = { id: trigger === 'shape' ? `t${seq}` : `s${tl.steps.length}`, trigger, shape, tracks: [], media: [], duration: 0 };
    if (trigger === 'shape') tl.triggered.push(step);
    else tl.steps.push(step);
    cur = step;
    prevStart = 0;
    prevEnd = 0;
    if (trigger === 'click') {
      for (const hide of hideNext) step.tracks.push({ ...hide, id: `${hide.id}~h${seq}`, start: 0 });
      hideNext = [];
    }
    return step;
  };

  const effects = p.effects(slideId);
  for (const effect of effects) {
    seq++;
    const el = p.get(effect.target, 'element');
    if (!el || el.owner !== slideId) continue;
    const geo: Geo = { x: el.x, y: el.y, w: el.w, h: el.h, sw: width, sh: height };
    const preset = animationPreset(effect.class, effect.preset);
    const duration = reduced ? 0 : Math.max(0, effect.duration ?? preset?.duration ?? 500);
    const delay = reduced ? 0 : Math.max(0, effect.delay ?? 0);

    // Units: the element as a whole, or its text in pieces.
    const mode = effect.class !== 'media' && el.type === 'shape' ? buildMode(effect) : null;
    const units: Unit[] = [];
    if (mode) {
      const settled = unitMode.get(el.id);
      const level = Math.max(1, effect.buildLevel ?? 1);
      const key = `${mode}:${level}`;
      if (settled === undefined || settled === key) {
        const built = tl.textUnits[el.id] ?? textUnits(p, el, slideId, mode, level, denv);
        if (built && built.length) {
          tl.textUnits[el.id] = built;
          unitMode.set(el.id, key);
          const stagger = reduced ? 0 : (effect.buildDelay ?? (mode === 'letter' ? 0.05 : 0.1)) * Math.max(duration, 1);
          built.forEach((_, i) => {
            units.push({
              group: unitGroupId(el.id, i),
              offset: mode === 'paragraph' ? 0 : i * stagger,
              newStep: mode === 'paragraph' && i > 0 && effect.trigger === 'click',
              afterPrev: mode === 'paragraph' && i > 0 && effect.trigger !== 'click',
            });
          });
        }
      }
    }
    if (units.length === 0) {
      units.push({ group: animGroupId(el.id), offset: 0, newStep: false, afterPrev: false });
      animated.add(el.id);
    }

    // The step this effect belongs to.
    const shapeOk = effect.trigger === 'shape' && effect.triggerShape && p.get(effect.triggerShape, 'element')?.owner === slideId;
    if (effect.trigger === 'click' || (effect.trigger === 'shape' && !shapeOk)) open('click');
    else if (effect.trigger === 'shape') open('shape', effect.triggerShape);
    else if (!cur) open('auto');
    let step = cur as BuildStep | null;
    if (!step) continue;

    if (effect.class === 'media') {
      const base = effect.trigger === 'afterPrevious' ? prevEnd : effect.trigger === 'withPrevious' ? prevStart : 0;
      const action = effect.preset === 'pause' || effect.preset === 'stop' ? effect.preset : 'play';
      step.media.push({ effect: effect.id, target: el.id, action, start: base + delay });
      prevStart = base + delay;
      prevEnd = Math.max(prevEnd, prevStart);
      continue;
    }

    const base = effect.trigger === 'afterPrevious' ? prevEnd : effect.trigger === 'withPrevious' ? prevStart : 0;
    const iterBase = effect.repeat === 0 ? Infinity : Math.max(1, effect.repeat ?? 1);
    const reverse = effect.autoReverse === true && !reduced;
    const iterations = reduced ? 1 : reverse ? iterBase * 2 : iterBase;
    const total = duration * (Number.isFinite(iterations) ? iterations : 1);
    const accel = effect.accel ?? 0;
    const decel = effect.decel ?? 0;

    let groupEnd = 0;
    let lastStart = base + delay;
    for (const unit of units) {
      let start: number;
      if (unit.newStep) {
        step = open('click');
        start = delay;
      } else if (unit.afterPrev) start = groupEnd + delay;
      else start = base + delay + unit.offset;
      const built = buildFrames(effect, geo, p, slideId, reduced);
      const easing = accel || decel ? `cubic-bezier(${accel}, 0, ${1 - decel}, 1)` : (built.easing ?? 'linear');
      const keyframes = built.frames;
      const persist = !effect.rewind && (effect.class === 'entrance' || effect.class === 'exit' || effect.class === 'path' || PERSIST_EMPHASIS.has(effect.preset));
      let final: FinalStyle | null = null;
      if (persist) {
        if (effect.class === 'entrance') final = { ...RESET };
        else if (effect.class === 'exit') final = { visibility: 'hidden' };
        else final = built.final ?? null;
      }
      const track: MotionTrack = {
        id: `${effect.id}${units.length > 1 ? `#${units.indexOf(unit)}` : ''}`,
        effect: effect.id,
        target: el.id,
        group: unit.group,
        class: effect.class,
        preset: effect.preset,
        start,
        duration,
        iterations,
        direction: reverse ? 'alternate' : 'normal',
        easing,
        keyframes,
        transformBox: built.box ?? 'fill-box',
        transformOrigin: built.origin ?? 'center',
        final,
      };
      step.tracks.push(track);
      const end = start + total;
      groupEnd = Math.max(groupEnd, end);
      lastStart = start;
      step.duration = Math.max(step.duration, end);

      if (effect.after?.hide) {
        step.tracks.push(afterTrack(track, 'hide', end));
        step.duration = Math.max(step.duration, end);
      }
      if (effect.after?.dim) step.tracks.push(afterTrack(track, 'dim', end));
      if (effect.after?.hideOnClick) hideNext.push(afterTrack(track, 'hide', 0));
    }
    prevStart = base + delay;
    prevEnd = Math.max(groupEnd, lastStart);
  }

  tl.animated = [...animated];
  // Initial styles: an element whose first effect is an entrance starts hidden.
  const seen = new Set<string>();
  for (const step of [...tl.steps, ...tl.triggered]) {
    for (const track of step.tracks) {
      if (track.id.includes('~h')) continue;
      if (seen.has(track.group)) continue;
      seen.add(track.group);
      if (track.class === 'entrance') tl.initial[track.group] = { visibility: 'hidden' };
    }
  }
  return tl;
}

function buildFrames(effect: EffectNode, g: Geo, p: Presentation, slideId: string, reduced: boolean): Built {
  let built: Built;
  switch (effect.class) {
    case 'entrance':
      built = entranceFrames(effect.preset, effect.option, g);
      break;
    case 'exit':
      built = exitFrames(effect.preset, effect.option, g);
      break;
    case 'path':
      built = pathFrames(effect, g);
      break;
    default: {
      let color: string | undefined;
      if (effect.color) color = resolveEffectColor(p, slideId, effect.color);
      built = emphasisFrames(effect, g, color);
    }
  }
  if (reduced && effect.class !== 'exit') return { ...built, frames: [built.frames[0]!, built.frames[built.frames.length - 1]!] };
  return built;
}

function resolveEffectColor(p: Presentation, slideId: string, c: Color): string {
  return resolveColor(c, colorContext(p, slideId)).hex;
}

function afterTrack(from: MotionTrack, kind: 'hide' | 'dim', start: number): MotionTrack {
  const hide = kind === 'hide';
  return {
    ...from,
    id: `${from.id}~${kind}`,
    class: hide ? 'exit' : 'emphasis',
    preset: hide ? 'disappear' : 'dim',
    start,
    duration: 0,
    iterations: 1,
    direction: 'normal',
    easing: 'linear',
    keyframes: hide ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1 }, { opacity: 0.45 }],
    transformBox: 'fill-box',
    transformOrigin: 'center',
    final: hide ? { visibility: 'hidden' } : { opacity: '0.45' },
  };
}

// ------------------------------------------------------------ state

/**
 * The style of every animated group after `stepsDone` steps of the sequence
 * (and the shape-triggered steps in `fired`), without playing anything: how
 * a slide looks when the person goes back a build or jumps into the middle.
 */
export function stateAfter(tl: SlideTimeline, stepsDone: number, fired: Iterable<string> = []): Record<string, FinalStyle> {
  const style: Record<string, FinalStyle> = {};
  for (const [group, s] of Object.entries(tl.initial)) style[group] = { ...s };
  const apply = (step: BuildStep): void => {
    for (const track of step.tracks) {
      if (track.final) style[track.group] = { ...style[track.group], ...track.final };
    }
  };
  tl.steps.slice(0, Math.max(0, stepsDone)).forEach(apply);
  const firedSet = new Set(fired);
  for (const step of tl.triggered) if (firedSet.has(step.id)) apply(step);
  return style;
}

/** Steps a person clicks through: the automatic first step is not one of them. */
export function clickStepCount(tl: SlideTimeline): number {
  return tl.steps.filter((s) => s.trigger === 'click').length;
}

/** Index in `steps` of the first step after the automatic one. */
export function hasAutoStep(tl: SlideTimeline): boolean {
  return tl.steps[0]?.trigger === 'auto';
}

// ------------------------------------------------------------ display

function mapGroups(items: DisplayItem[], fn: (g: Extract<DisplayItem, { kind: 'group' }>) => DisplayItem): DisplayItem[] {
  return items.map((item) => {
    if (item.kind !== 'group') return item;
    const inner = item.items.length ? { ...item, items: mapGroups(item.items, fn) } : item;
    return fn(inner);
  });
}

/** Wraps the groups of `ids` in `~a:<id>` groups the player animates. */
export function wrapElements(display: SlideDisplay, ids: ReadonlySet<string>): SlideDisplay {
  if (ids.size === 0) return display;
  return {
    ...display,
    items: mapGroups(display.items, (g) => (g.role === 'element' && g.id && ids.has(g.id) ? { kind: 'group', id: animGroupId(g.id), items: [g] } : g)),
  };
}

/** The display list with the timeline's wrapper and text unit groups in place. */
export function applyTimeline(display: SlideDisplay, tl: SlideTimeline): SlideDisplay {
  const unitElements = new Set(Object.keys(tl.textUnits));
  let items = display.items;
  if (unitElements.size) {
    items = mapGroups(items, (g) => {
      if (g.role !== 'element' || !g.id || !unitElements.has(g.id)) return g;
      const units = tl.textUnits[g.id]!;
      let replaced = false;
      const next = g.items.map((child) => {
        if (replaced || child.kind !== 'group' || child.role !== 'text') return child;
        replaced = true;
        return { ...child, items: units.map((u, i): DisplayItem => ({ kind: 'group', id: unitGroupId(g.id!, i), items: u })) };
      });
      return replaced ? { ...g, items: next } : g;
    });
  }
  const wrapped = wrapElements({ ...display, items }, new Set(tl.animated));
  return wrapped;
}

/** Every group id the timeline animates, for a player that looks them up in the DOM. */
export function timelineGroups(tl: SlideTimeline): string[] {
  const out = new Set<string>();
  for (const step of [...tl.steps, ...tl.triggered]) for (const t of step.tracks) out.add(t.group);
  return [...out];
}
