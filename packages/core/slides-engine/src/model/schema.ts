/**
 * Shape checks for untrusted JSON: every node and every value a `set` may
 * write. The room runs these on every op a client sends, so the engine can
 * trust the types of everything it applies, and renderers never meet a
 * value of the wrong shape.
 */

import { isWellFormedOp as isWellFormedDocOp } from '@weldsuite/docs-engine';
import { isOrderKey } from '@weldsuite/board-engine';
import { isChartValue } from '../charts/value';
import { isPresetGeometry } from './geometry-names';
import {
  ARROW_TYPES,
  AUTO_NUM_FORMATS,
  COLOR_ALIASES,
  DASHES,
  EFFECT_CLASSES,
  EFFECT_TRIGGERS,
  ELEMENT_TYPES,
  LAYOUT_TYPES,
  NODE_KINDS,
  PLACEHOLDER_TYPES,
  POLL_KINDS,
  SCHEME_SLOTS,
  TEXT_BUILDS,
  type ElementType,
  type NodeKind,
  type SlidesNode,
} from './types';

export const LIMITS = {
  nodes: 60_000,
  slides: 2_000,
  name: 256,
  text: 2_000,
  url: 2_048,
  coord: 100_000,
  pollOptions: 30,
  gradientStops: 10,
  chartChars: 2_000_000,
  levels: 9,
} as const;

type Check = (v: unknown) => boolean;

const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Node ids: no colon, so story ids (`t:<id>`, `n:<id>`) parse back unambiguously. */
export function isId(v: unknown): v is string {
  return typeof v === 'string' && ID.test(v);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(v: Record<string, unknown>, keys: readonly string[]): boolean {
  for (const k of Object.keys(v)) if (!keys.includes(k)) return false;
  return true;
}

const num =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

const int =
  (min: number, max: number): Check =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

const str =
  (max: number, min = 0): Check =>
  (v) =>
    typeof v === 'string' && v.length >= min && v.length <= max;

const oneOf =
  (list: readonly string[]): Check =>
  (v) =>
    typeof v === 'string' && list.includes(v);

const isBool: Check = (v) => typeof v === 'boolean';
const isTrue: Check = (v) => v === true;
const isCoord = num(-LIMITS.coord, LIMITS.coord);
const isSize = num(0, LIMITS.coord);
const isFrac = num(0, 1);
const isAngle = num(-36_000, 36_000);
const isMs = num(0, 3_600_000);
const isName = str(LIMITS.name);
const isRgb: Check = (v) => typeof v === 'string' && /^[0-9A-Fa-f]{6}$/.test(v);

/** A WeldDrive reference or an https address. */
export function isSrc(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > LIMITS.url) return false;
  if (v.startsWith('drive:')) return isId(v.slice(6));
  return v.startsWith('https://') && !/\s/.test(v);
}

function optional(v: Record<string, unknown>, key: string, check: Check): boolean {
  return v[key] === undefined || check(v[key]);
}

export function isColor(v: unknown): boolean {
  if (!isObj(v) || !onlyKeys(v, ['rgb', 'scheme', 'lumMod', 'lumOff', 'tint', 'shade', 'alpha'])) return false;
  const hasRgb = v.rgb !== undefined;
  const hasScheme = v.scheme !== undefined;
  if (hasRgb === hasScheme) return false;
  if (hasRgb && !isRgb(v.rgb)) return false;
  if (hasScheme && !oneOf([...SCHEME_SLOTS, ...COLOR_ALIASES])(v.scheme)) return false;
  return (
    optional(v, 'lumMod', num(0, 10)) &&
    optional(v, 'lumOff', num(-1, 1)) &&
    optional(v, 'tint', isFrac) &&
    optional(v, 'shade', isFrac) &&
    optional(v, 'alpha', isFrac)
  );
}

export function isCrop(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, ['l', 't', 'r', 'b']) && ['l', 't', 'r', 'b'].every((k) => num(-10, 1)(v[k]));
}

export function isFill(v: unknown): boolean {
  if (!isObj(v)) return false;
  switch (v.type) {
    case 'none':
      return onlyKeys(v, ['type']);
    case 'solid':
      return onlyKeys(v, ['type', 'color']) && isColor(v.color);
    case 'gradient':
      return (
        onlyKeys(v, ['type', 'stops', 'kind', 'angle']) &&
        Array.isArray(v.stops) &&
        v.stops.length >= 2 &&
        v.stops.length <= LIMITS.gradientStops &&
        v.stops.every((s) => isObj(s) && onlyKeys(s, ['pos', 'color']) && isFrac(s.pos) && isColor(s.color)) &&
        optional(v, 'kind', oneOf(['linear', 'radial', 'rect', 'path'])) &&
        optional(v, 'angle', isAngle)
      );
    case 'picture':
      return (
        onlyKeys(v, ['type', 'src', 'mode', 'crop', 'alpha']) &&
        isSrc(v.src) &&
        optional(v, 'mode', oneOf(['stretch', 'tile'])) &&
        optional(v, 'crop', isCrop) &&
        optional(v, 'alpha', isFrac)
      );
    case 'pattern':
      return onlyKeys(v, ['type', 'preset', 'fg', 'bg']) && str(32, 1)(v.preset) && isColor(v.fg) && isColor(v.bg);
    default:
      return false;
  }
}

function isArrowEnd(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['type', 'w', 'len']) &&
    oneOf(ARROW_TYPES)(v.type) &&
    optional(v, 'w', oneOf(['sm', 'med', 'lg'])) &&
    optional(v, 'len', oneOf(['sm', 'med', 'lg']))
  );
}

export function isLine(v: unknown): boolean {
  if (!isObj(v) || !onlyKeys(v, ['fill', 'width', 'dash', 'cap', 'join', 'compound', 'head', 'tail'])) return false;
  if (v.fill !== undefined && (!isFill(v.fill) || !['none', 'solid', 'gradient'].includes((v.fill as { type: string }).type))) return false;
  return (
    optional(v, 'width', num(0, 1584)) &&
    optional(v, 'dash', oneOf(DASHES)) &&
    optional(v, 'cap', oneOf(['flat', 'round', 'square'])) &&
    optional(v, 'join', oneOf(['miter', 'round', 'bevel'])) &&
    optional(v, 'compound', oneOf(['single', 'double', 'thickThin', 'thinThick', 'triple'])) &&
    optional(v, 'head', isArrowEnd) &&
    optional(v, 'tail', isArrowEnd)
  );
}

function isShadow(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['kind', 'color', 'blur', 'dist', 'dir']) &&
    oneOf(['outer', 'inner'])(v.kind) &&
    isColor(v.color) &&
    num(0, 1000)(v.blur) &&
    num(0, 1000)(v.dist) &&
    isAngle(v.dir)
  );
}

function isGlow(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, ['color', 'radius']) && isColor(v.color) && num(0, 1000)(v.radius);
}

function isTransition(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['type', 'option', 'duration', 'sound']) &&
    str(32, 1)(v.type) &&
    optional(v, 'option', str(32)) &&
    optional(v, 'duration', num(0, 60_000)) &&
    optional(v, 'sound', isSrc)
  );
}

function isPlaceholder(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, ['type', 'idx']) && oneOf(PLACEHOLDER_TYPES)(v.type) && optional(v, 'idx', int(0, 100_000));
}

function isConnectorEnd(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['x', 'y', 'el', 'site']) &&
    isCoord(v.x) &&
    isCoord(v.y) &&
    optional(v, 'el', isId) &&
    optional(v, 'site', int(0, 64))
  );
}

function isMedia(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['kind', 'src', 'poster', 'start', 'end', 'autoplay', 'loop', 'volume', 'hideWhenStopped']) &&
    oneOf(['video', 'audio'])(v.kind) &&
    isSrc(v.src) &&
    optional(v, 'poster', isSrc) &&
    optional(v, 'start', isMs) &&
    optional(v, 'end', isMs) &&
    optional(v, 'autoplay', isBool) &&
    optional(v, 'loop', isBool) &&
    optional(v, 'volume', isFrac) &&
    optional(v, 'hideWhenStopped', isBool)
  );
}

function isPoll(v: unknown): boolean {
  if (!isObj(v) || !onlyKeys(v, ['question', 'kind', 'options', 'scale', 'chart', 'results', 'names', 'maxChoices'])) return false;
  if (!str(LIMITS.text)(v.question) || !oneOf(POLL_KINDS)(v.kind)) return false;
  if (!Array.isArray(v.options) || v.options.length > LIMITS.pollOptions) return false;
  const ids = new Set<string>();
  for (const o of v.options) {
    if (!isObj(o) || !onlyKeys(o, ['id', 'label']) || !isId(o.id) || !str(LIMITS.name)(o.label) || ids.has(o.id as string)) return false;
    ids.add(o.id as string);
  }
  if (v.scale !== undefined) {
    const s = v.scale;
    if (!isObj(s) || !onlyKeys(s, ['min', 'max', 'minLabel', 'maxLabel'])) return false;
    if (!int(0, 10)(s.min) || !int(1, 10)(s.max) || (s.min as number) >= (s.max as number)) return false;
    if (!optional(s, 'minLabel', isName) || !optional(s, 'maxLabel', isName)) return false;
  }
  return (
    optional(v, 'chart', oneOf(['bar', 'column', 'pie', 'donut'])) &&
    optional(v, 'results', oneOf(['live', 'afterClose', 'hidden'])) &&
    optional(v, 'names', oneOf(['optional', 'off'])) &&
    optional(v, 'maxChoices', int(1, LIMITS.pollOptions))
  );
}

function isAdjust(v: unknown): boolean {
  if (!isObj(v)) return false;
  const entries = Object.entries(v);
  return entries.length <= 16 && entries.every(([k, n]) => /^[a-zA-Z][a-zA-Z0-9]{0,15}$/.test(k) && num(-1e7, 1e7)(n));
}

function isInsets(v: unknown): boolean {
  return Array.isArray(v) && v.length === 4 && v.every(num(0, 1000));
}

function isColorMap(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, COLOR_ALIASES) && Object.values(v).every(oneOf(SCHEME_SLOTS));
}

/** JSON of a bounded size: a chart's workbook, checked further by the chart code (charts/value.ts). */
function isBoundedJson(v: unknown, maxChars: number): boolean {
  if (!isObj(v)) return false;
  try {
    return JSON.stringify(v).length <= maxChars;
  } catch {
    return false;
  }
}

/** Docs-engine's own checks, reused for character and paragraph styles. */
function isTextStyle(v: unknown): boolean {
  return isObj(v) && !Object.values(v).includes(null) && isWellFormedDocOp({ type: 'formatText', story: 's', at: 0, runs: [[1, v]] });
}

function isParaProps(v: unknown): boolean {
  return isObj(v) && !Object.values(v).includes(null) && isWellFormedDocOp({ type: 'formatParagraphs', story: 's', at: 0, runs: [[1, v]] });
}

function isBullet(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['type', 'char', 'font', 'format', 'startAt', 'color', 'size']) &&
    oneOf(['none', 'char', 'autoNum'])(v.type) &&
    optional(v, 'char', str(4, 1)) &&
    optional(v, 'font', isName) &&
    optional(v, 'format', oneOf(AUTO_NUM_FORMATS)) &&
    optional(v, 'startAt', int(1, 32_767)) &&
    optional(v, 'color', isColor) &&
    optional(v, 'size', num(0.25, 4))
  );
}

function isLevelStyle(v: unknown): boolean {
  return (
    isObj(v) &&
    onlyKeys(v, ['para', 'text', 'color', 'bullet']) &&
    optional(v, 'para', isParaProps) &&
    optional(v, 'text', isTextStyle) &&
    optional(v, 'color', isColor) &&
    optional(v, 'bullet', isBullet)
  );
}

function isTextStyles(v: unknown): boolean {
  if (!isObj(v) || !onlyKeys(v, ['title', 'body', 'other'])) return false;
  return Object.values(v).every((levels) => Array.isArray(levels) && levels.length <= LIMITS.levels && levels.every(isLevelStyle));
}

function isColorScheme(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, SCHEME_SLOTS) && SCHEME_SLOTS.every((s) => isRgb(v[s]));
}

function isFontScheme(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, ['heading', 'body']) && str(128, 1)(v.heading) && str(128, 1)(v.body);
}

function isEffectAfter(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, ['hide', 'hideOnClick', 'dim']) && optional(v, 'hide', isBool) && optional(v, 'hideOnClick', isBool) && optional(v, 'dim', isColor);
}

/** SVG path data for motion paths: commands and numbers only. */
function isPathData(v: unknown): boolean {
  return typeof v === 'string' && v.length <= 8_000 && /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]*$/.test(v);
}

const isRef = isId;

/** A click target: an https address or WeldDrive file, a slide (`slide:<id>`), or a jump in the show. */
function isLink(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  if (/^(next|prev|first|last|end)$/.test(v)) return true;
  if (v.startsWith('slide:')) return isId(v.slice(6));
  return isSrc(v);
}

interface KindSchema {
  required: readonly string[];
  /** Never change after creation. */
  immutable: readonly string[];
  keys: Record<string, Check>;
}

const SCHEMAS: Record<NodeKind, KindSchema> = {
  theme: {
    required: ['id', 'kind', 'name', 'colors', 'fonts'],
    immutable: ['id', 'kind'],
    keys: { id: isId, kind: isTrue, name: isName, colors: isColorScheme, fonts: isFontScheme },
  },
  master: {
    required: ['id', 'kind', 'order', 'name', 'theme'],
    immutable: ['id', 'kind'],
    keys: { id: isId, kind: isTrue, order: isOrderKey, name: isName, theme: isRef, background: isFill, textStyles: isTextStyles, colorMap: isColorMap },
  },
  layout: {
    required: ['id', 'kind', 'master', 'order', 'name'],
    immutable: ['id', 'kind', 'master'],
    keys: {
      id: isId,
      kind: isTrue,
      master: isRef,
      order: isOrderKey,
      name: isName,
      type: oneOf(LAYOUT_TYPES),
      background: isFill,
      showMaster: isBool,
      colorMap: isColorMap,
    },
  },
  slide: {
    required: ['id', 'kind', 'layout', 'order'],
    immutable: ['id', 'kind'],
    keys: {
      id: isId,
      kind: isTrue,
      layout: isRef,
      order: isOrderKey,
      background: isFill,
      hidden: isBool,
      section: isName,
      transition: isTransition,
      advanceOnClick: isBool,
      advanceAfter: isMs,
      hideMasterShapes: isBool,
    },
  },
  element: {
    required: ['id', 'kind', 'type', 'owner', 'order', 'x', 'y', 'w', 'h'],
    immutable: ['id', 'kind', 'type', 'owner'],
    keys: {
      id: isId,
      kind: isTrue,
      type: oneOf(ELEMENT_TYPES),
      owner: isRef,
      parent: isRef,
      order: isOrderKey,
      x: isCoord,
      y: isCoord,
      w: isSize,
      h: isSize,
      rotation: isAngle,
      flipH: isBool,
      flipV: isBool,
      name: isName,
      alt: str(LIMITS.text),
      decorative: isBool,
      locked: isBool,
      hidden: isBool,
      placeholder: isPlaceholder,
      link: isLink,
      geometry: isPresetGeometry,
      adjust: isAdjust,
      fill: isFill,
      line: isLine,
      shadow: isShadow,
      glow: isGlow,
      softEdge: num(0, 1000),
      opacity: isFrac,
      textBox: isBool,
      insets: isInsets,
      anchor: oneOf(['top', 'middle', 'bottom']),
      anchorCenter: isBool,
      autofit: oneOf(['none', 'shrink', 'resize']),
      fontScale: num(0.05, 1),
      lineReduction: isFrac,
      wrap: isBool,
      columns: int(1, 16),
      columnGap: num(0, 1000),
      direction: oneOf(['horz', 'vert', 'vert270']),
      levels: (v) => Array.isArray(v) && v.length <= LIMITS.levels && v.every(isLevelStyle),
      src: isSrc,
      crop: isCrop,
      mask: isBool,
      media: isMedia,
      start: isConnectorEnd,
      end: isConnectorEnd,
      poll: isPoll,
      chart: (v) => isBoundedJson(v, LIMITS.chartChars) && isChartValue(v),
    },
  },
  effect: {
    required: ['id', 'kind', 'slide', 'order', 'target', 'class', 'preset', 'trigger'],
    immutable: ['id', 'kind', 'slide'],
    keys: {
      id: isId,
      kind: isTrue,
      slide: isRef,
      order: isOrderKey,
      target: isRef,
      class: oneOf(EFFECT_CLASSES),
      preset: str(32, 1),
      option: str(32),
      trigger: oneOf(EFFECT_TRIGGERS),
      triggerShape: isRef,
      delay: isMs,
      duration: num(0, 600_000),
      repeat: int(0, 10_000),
      rewind: isBool,
      accel: isFrac,
      decel: isFrac,
      bounceEnd: isFrac,
      autoReverse: isBool,
      build: oneOf(TEXT_BUILDS),
      buildLevel: int(1, LIMITS.levels),
      buildDelay: isFrac,
      path: isPathData,
      amount: num(-100_000, 100_000),
      color: isColor,
      after: isEffectAfter,
    },
  },
  comment: {
    required: ['id', 'kind', 'slide', 'x', 'y', 'thread'],
    immutable: ['id', 'kind', 'slide'],
    keys: { id: isId, kind: isTrue, slide: isRef, target: isRef, x: isCoord, y: isCoord, thread: isId, resolved: isBool, createdBy: str(128) },
  },
};

/** Keys only some element types take. */
const TYPE_ONLY: Record<string, readonly ElementType[]> = {
  src: ['picture'],
  crop: ['picture'],
  mask: ['picture'],
  media: ['media'],
  start: ['connector'],
  end: ['connector'],
  poll: ['poll'],
  chart: ['chart'],
};

export function keyAllowed(kind: NodeKind, key: string, type?: ElementType): boolean {
  if (!(key in SCHEMAS[kind].keys)) return false;
  const only = kind === 'element' ? TYPE_ONLY[key] : undefined;
  return !only || (type !== undefined && only.includes(type));
}

export function isImmutableKey(kind: NodeKind, key: string): boolean {
  return SCHEMAS[kind].immutable.includes(key);
}

export function isRequiredKey(kind: NodeKind, key: string): boolean {
  return SCHEMAS[kind].required.includes(key);
}

/** Whether `value` may be stored under `key` of a node of `kind`. */
export function isValueFor(kind: NodeKind, key: string, value: unknown, type?: ElementType): boolean {
  if (!keyAllowed(kind, key, type)) return false;
  if (key === 'kind') return value === kind;
  return SCHEMAS[kind].keys[key]!(value);
}

export function isNode(v: unknown): v is SlidesNode {
  if (!isObj(v) || !oneOf(NODE_KINDS)(v.kind)) return false;
  const kind = v.kind as NodeKind;
  const schema = SCHEMAS[kind];
  for (const k of schema.required) if (v[k] === undefined) return false;
  const type = kind === 'element' ? (v.type as ElementType) : undefined;
  if (kind === 'element' && !oneOf(ELEMENT_TYPES)(type)) return false;
  for (const [k, val] of Object.entries(v)) {
    if (val === undefined) continue;
    // A top-level element may carry `parent: null`.
    if (kind === 'element' && k === 'parent' && val === null) continue;
    if (!isValueFor(kind, k, val, type)) return false;
  }
  return true;
}

/** A `set` patch for a node of `kind`: known keys, never immutable ones, null only where a key may be absent. */
export function isPatchFor(kind: NodeKind, patch: Record<string, unknown>, type?: ElementType): boolean {
  for (const [k, v] of Object.entries(patch)) {
    if (isImmutableKey(kind, k)) return false;
    if (v === null) {
      if (isRequiredKey(kind, k) || !keyAllowed(kind, k, type)) return false;
      continue;
    }
    if (!isValueFor(kind, k, v, type)) return false;
  }
  return true;
}

const ANY_KEY: ReadonlySet<string> = new Set(NODE_KINDS.flatMap((kind) => Object.keys(SCHEMAS[kind].keys)));

/**
 * The shape check of a `set` patch before its node is known: known keys,
 * each value valid for at least one kind. `validateOp` checks it against
 * the node's own kind.
 */
export function isAnyPatch(patch: unknown): patch is Record<string, unknown> {
  if (!isObj(patch)) return false;
  const entries = Object.entries(patch);
  if (entries.length > 64) return false;
  return entries.every(
    ([k, v]) =>
      ANY_KEY.has(k) &&
      v !== undefined &&
      (v === null || NODE_KINDS.some((kind) => k in SCHEMAS[kind].keys && k !== 'kind' && SCHEMAS[kind].keys[k]!(v))),
  );
}

export const PRESENTATION_KEYS: Record<string, Check> = {
  width: num(72, 4_000),
  height: num(72, 4_000),
  notesWidth: num(72, 4_000),
  notesHeight: num(72, 4_000),
  firstSlideNumber: int(0, 9_999),
  loop: isBool,
  kiosk: isBool,
};

export function isPresentationPatch(v: unknown): v is Record<string, unknown> {
  if (!isObj(v)) return false;
  for (const [k, val] of Object.entries(v)) {
    const check = PRESENTATION_KEYS[k];
    if (!check) return false;
    if (val === null ? k === 'width' || k === 'height' : !check(val)) return false;
  }
  return true;
}
