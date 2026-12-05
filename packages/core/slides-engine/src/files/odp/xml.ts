/**
 * The OpenDocument side of the .odp reader: a mixed-content element tree
 * (text order matters in ODF paragraphs, which `parseXml` loses), lengths,
 * and the style store with its parent chains and two automatic-style scopes
 * (styles.xml for master pages, content.xml for slides).
 */

import { scanXml, type XmlAttrs } from '@weldsuite/zip-xml';

export interface ONode {
  /** Local name (`draw:frame` → `frame`). */
  name: string;
  attrs: XmlAttrs;
  children: ONode[];
  /** Children and text in document order. */
  content: (ONode | string)[];
}

/** The document's root element, as a mixed-content tree. */
export function parseTree(xml: string): ONode | undefined {
  const root: ONode = { name: '#document', attrs: {}, children: [], content: [] };
  const stack: ONode[] = [root];
  scanXml(xml, {
    open(name, attrs) {
      const el: ONode = { name, attrs, children: [], content: [] };
      const top = stack[stack.length - 1]!;
      top.children.push(el);
      top.content.push(el);
      stack.push(el);
    },
    close() {
      if (stack.length > 1) stack.pop();
    },
    text(text) {
      stack[stack.length - 1]!.content.push(text);
    },
  });
  return root.children[0];
}

/**
 * An attribute by local name. The scanner keys attributes by local name, and
 * keeps the full name of the second of two that share one
 * (`draw:style-name` and `presentation:style-name`): both are found here.
 */
export function at(el: ONode | undefined, local: string): string | undefined {
  if (!el) return undefined;
  const v = el.attrs[local];
  if (v !== undefined) return v;
  for (const [k, value] of Object.entries(el.attrs)) if (k.endsWith(`:${local}`)) return value;
  return undefined;
}

/** Every value of an attribute's local name on an element (both prefixes). */
export function atAll(el: ONode, local: string): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(el.attrs)) if (k === local || k.endsWith(`:${local}`)) out.push(v);
  return out;
}

export function kid(el: ONode | undefined, name: string): ONode | undefined {
  return el?.children.find((c) => c.name === name);
}

export function kidsOf(el: ONode | undefined, name: string): ONode[] {
  return el ? el.children.filter((c) => c.name === name) : [];
}

/** The first descendant named `name`, breadth first. */
export function deep(el: ONode | undefined, name: string, budget = 20_000): ONode | undefined {
  if (!el) return undefined;
  const queue = [...el.children];
  for (let i = 0; i < queue.length && i < budget; i++) {
    const cur = queue[i]!;
    if (cur.name === name) return cur;
    queue.push(...cur.children);
  }
  return undefined;
}

/** All text inside an element. */
export function textOf(el: ONode | undefined, depth = 0): string {
  if (!el || depth > 32) return '';
  return el.content.map((c) => (typeof c === 'string' ? c : textOf(c, depth + 1))).join('');
}

const UNIT: Record<string, number> = { cm: 72 / 2.54, mm: 72 / 25.4, in: 72, inch: 72, pt: 1, pc: 12, px: 0.75 };

/**
 * A number and the unit written after it (`2.5cm`, `-90deg`, `1e-3`, `50%`),
 * the unit lower-cased and empty when there is none; null for anything else.
 * The input is trimmed first and the pattern has no overlapping quantifiers,
 * so a long run of digits or spaces costs linear time.
 */
export function numberWithUnit(v: string | undefined): { n: number; unit: string } | null {
  const t = v?.trim() ?? '';
  let cut = t.length;
  while (cut > 0 && /[a-z%]/i.test(t[cut - 1]!)) cut--;
  const number = t.slice(0, cut).trimEnd();
  if (!/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(number)) return null;
  const n = Number(number);
  return Number.isFinite(n) ? { n, unit: t.slice(cut).toLowerCase() } : null;
}

/** A length (`2.5cm`, `12pt`, `0.3in`) in points; undefined for anything else (percentages too). */
export function len(v: string | undefined): number | undefined {
  const parsed = numberWithUnit(v);
  const unit = parsed?.unit || 'pt';
  if (!parsed || !Object.hasOwn(UNIT, unit)) return undefined;
  const n = parsed.n * UNIT[unit]!;
  return Number.isFinite(n) ? n : undefined;
}

/** `50%` as 0.5. */
export function pct(v: string | undefined): number | undefined {
  const parsed = numberWithUnit(v);
  return parsed?.unit === '%' ? parsed.n / 100 : undefined;
}

/** `#rrggbb` as `RRGGBB`. */
export function hex(v: string | undefined): string | undefined {
  const m = /^#([0-9a-f]{6})$/i.exec(v?.trim() ?? '');
  if (m) return m[1]!.toUpperCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v?.trim() ?? '');
  return short ? `${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase() : undefined;
}

/** An ISO 8601 duration (`PT00H00M05S`, `PT1.5S`) or a SMIL clock value (`1.5s`, `500ms`) in milliseconds. */
export function duration(v: string | undefined): number | undefined {
  const t = v?.trim();
  if (!t) return undefined;
  const iso = isoDuration(t);
  if (iso !== undefined) return iso;
  const clock = /^(\d+(?:\.\d+)?)\s*(ms|s|min|h)?$/i.exec(t);
  if (!clock) return undefined;
  const k = { ms: 1, s: 1000, min: 60_000, h: 3_600_000 }[(clock[2] ?? 's').toLowerCase() as 'ms'] ?? 1000;
  return Math.round(Number(clock[1]) * k);
}

/**
 * `P1D`, `PT1H30M`, `PT00H00M05S`, `PT1.5S` in milliseconds: days, then after
 * `T` hours, minutes and seconds, each at most once and in that order.
 * Undefined when it is not one, or names no field.
 */
function isoDuration(t: string): number | undefined {
  const m = /^-?P(.*)$/i.exec(t);
  if (!m) return undefined;
  const [datePart = '', timePart = '', extra] = m[1]!.toUpperCase().split('T');
  if (extra !== undefined) return undefined;
  const fields = new Map<string, number>();
  const read = (part: string, units: string): boolean => {
    let rest = part;
    let last = -1;
    while (rest) {
      const f = /^(\d+(?:\.\d+)?)([A-Z])/.exec(rest);
      const at = f ? units.indexOf(f[2]!) : -1;
      if (!f || at <= last) return false;
      last = at;
      fields.set(f[2]!, Number(f[1]));
      rest = rest.slice(f[0].length);
    }
    return true;
  };
  if (!read(datePart, 'D') || !read(timePart, 'HMS') || fields.size === 0) return undefined;
  const at = (unit: string) => fields.get(unit) ?? 0;
  return Math.round((((at('D') * 24 + at('H')) * 60 + at('M')) * 60 + at('S')) * 1000);
}

// ---------------------------------------------------------------- styles

export type Group = 'graphic' | 'paragraph' | 'text' | 'page' | 'cell' | 'column' | 'row' | 'layout';
export type Rec = Record<string, string>;

const GROUP_OF: Record<string, Group> = {
  'graphic-properties': 'graphic',
  'paragraph-properties': 'paragraph',
  'text-properties': 'text',
  'drawing-page-properties': 'page',
  'table-cell-properties': 'cell',
  'table-column-properties': 'column',
  'table-row-properties': 'row',
  'page-layout-properties': 'layout',
};

export interface OStyle {
  name: string;
  family: string;
  parent?: string;
  props: Partial<Record<Group, Rec>>;
  /** A list style held in the style's graphic properties (presentation outline styles). */
  list?: ONode;
}

function readStyle(el: ONode, family: string): OStyle {
  const style: OStyle = { name: at(el, 'name') ?? '', family, props: {} };
  const parent = at(el, 'parent-style-name');
  if (parent) style.parent = parent;
  for (const c of el.children) {
    const group = GROUP_OF[c.name];
    if (!group) continue;
    style.props[group] = { ...style.props[group], ...c.attrs };
    if (group === 'graphic') {
      const list = kid(c, 'list-style');
      if (list) style.list = list;
    }
  }
  return style;
}

/** Styles of one container (`office:styles` or `office:automatic-styles`). */
class StyleMap {
  readonly styles = new Map<string, OStyle>();
  readonly lists = new Map<string, ONode>();
  readonly defaults = new Map<string, OStyle>();

  add(container: ONode | undefined): void {
    for (const el of container?.children ?? []) {
      if (el.name === 'style') {
        const family = at(el, 'family') ?? '';
        const s = readStyle(el, family);
        this.styles.set(`${family}:${s.name}`, s);
      } else if (el.name === 'default-style') {
        const family = at(el, 'family') ?? '';
        this.defaults.set(family, readStyle(el, family));
      } else if (el.name === 'page-layout') {
        const s = readStyle(el, 'page-layout');
        this.styles.set(`page-layout:${s.name}`, s);
      } else if (el.name === 'list-style') {
        const name = at(el, 'name');
        if (name) this.lists.set(name, el);
      }
    }
  }
}

/** Common styles, fonts and the named fill and line definitions (gradients, bitmaps, hatches, dashes, markers). */
export class StyleStore {
  private readonly common = new StyleMap();
  /** `style:font-face` name → its family. */
  readonly fonts = new Map<string, string>();
  /** `gradient:<draw:name>`, `fill-image:…`, `hatch:…`, `stroke-dash:…`, `marker:…`. */
  readonly named = new Map<string, ONode>();

  addFonts(decls: ONode | undefined): void {
    for (const f of kidsOf(decls, 'font-face')) {
      const name = at(f, 'name');
      const family = at(f, 'font-family');
      if (name) this.fonts.set(name, firstFamily(family) ?? name);
    }
  }

  addCommon(styles: ONode | undefined): void {
    this.common.add(styles);
    for (const el of styles?.children ?? []) {
      if (['gradient', 'fill-image', 'hatch', 'stroke-dash', 'marker', 'opacity'].includes(el.name)) {
        const name = at(el, 'name');
        if (name) this.named.set(`${el.name}:${name}`, el);
      }
    }
  }

  scope(automatic: ONode | undefined): StyleScope {
    const auto = new StyleMap();
    auto.add(automatic);
    return new StyleScope(this.common, auto);
  }
}

export class StyleScope {
  constructor(
    private readonly common: StyleMap,
    private readonly auto: StyleMap,
  ) {}

  style(family: string, name: string | undefined): OStyle | undefined {
    if (!name) return undefined;
    const key = `${family}:${name}`;
    return this.auto.styles.get(key) ?? this.common.styles.get(key);
  }

  /**
   * A style and its ancestors, nearest first. Graphic and presentation styles
   * end with the graphic default style; paragraph and text styles don't, so
   * a text default never overrides the shape's own text properties.
   */
  chain(family: string, name: string | undefined): OStyle[] {
    const out: OStyle[] = [];
    let cur = this.style(family, name);
    const seen = new Set<string>();
    while (cur && out.length < 20 && !seen.has(cur.name)) {
      seen.add(cur.name);
      out.push(cur);
      cur = this.style(family, cur.parent);
    }
    if (family === 'graphic' || family === 'presentation') {
      const def = this.auto.defaults.get('graphic') ?? this.common.defaults.get('graphic');
      if (def) out.push(def);
    }
    return out;
  }

  list(name: string | undefined): ONode | undefined {
    return name ? (this.auto.lists.get(name) ?? this.common.lists.get(name)) : undefined;
  }
}

/** One property group of a chain, the nearest style winning. */
export function merged(chain: readonly OStyle[], group: Group): Rec {
  const out: Rec = {};
  for (let i = chain.length - 1; i >= 0; i--) Object.assign(out, chain[i]!.props[group]);
  return out;
}

/** Properties of which the nearer style's wins, whichever of the pair it sets. */
const EXCLUSIVE: readonly [string, string][] = [
  ['color', 'use-window-font-color'],
  ['font-name', 'font-family'],
];

/** Text properties over `base`, resolving a percentage font size against the size it replaces. */
export function mergeText(base: Rec, chain: readonly OStyle[]): Rec {
  let out = base;
  for (let i = chain.length - 1; i >= 0; i--) {
    const t = chain[i]!.props.text;
    if (!t) continue;
    const next = { ...out, ...t };
    for (const [a, b] of EXCLUSIVE) {
      if (a in t && !(b in t)) delete next[b];
      if (b in t && !(a in t) && t[b] !== 'false') delete next[a];
    }
    const size = t['font-size'];
    const p = pct(size);
    if (p !== undefined) {
      const was = len(out['font-size']);
      if (was !== undefined) next['font-size'] = `${was * p}pt`;
      else if (out['font-size'] !== undefined) next['font-size'] = out['font-size'];
      else delete next['font-size'];
    }
    out = next;
  }
  return out;
}

/** The first family of a CSS font-family list, unquoted. */
export function firstFamily(v: string | undefined): string | undefined {
  const first = v
    ?.split(',')[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, '')
    .trim();
  return first || undefined;
}
