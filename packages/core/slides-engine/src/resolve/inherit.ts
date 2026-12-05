/**
 * What an element inherits. A placeholder on a slide takes what it leaves
 * unset from the matching placeholder of its layout, and that one from the
 * master's, as in PowerPoint: the fill, line, text anchor, insets, autofit,
 * and the look of each outline level. Text levels start from the master's
 * text styles for the placeholder's family (title, body or other).
 */

import type { NamedStyle } from '@weldsuite/docs-engine';
import { BODY_FONT, DEFAULT_COLORS, HEADING_FONT } from '../model/defaults';
import type { Presentation } from '../model/presentation';
import type {
  Autofit,
  ElementNode,
  Fill,
  LayoutNode,
  LevelStyle,
  Line,
  MasterNode,
  PlaceholderType,
  SlidesNode,
  TextDirection,
  ThemeNode,
  VerticalAnchor,
} from '../model/types';
import { DEFAULT_COLOR_MAP, resolveColor, type ColorContext } from './color';

export type TextFamily = 'title' | 'body' | 'other';

const TITLE_TYPES: ReadonlySet<PlaceholderType> = new Set(['title', 'ctrTitle']);
const OTHER_TYPES: ReadonlySet<PlaceholderType> = new Set(['dt', 'ftr', 'sldNum', 'hdr']);

export function textFamily(el: ElementNode): TextFamily {
  const type = el.placeholder?.type;
  if (!type || OTHER_TYPES.has(type)) return 'other';
  return TITLE_TYPES.has(type) ? 'title' : 'body';
}

/** The master placeholder type a layout placeholder of `type` inherits from. */
function masterType(type: PlaceholderType): PlaceholderType {
  if (TITLE_TYPES.has(type)) return 'title';
  if (OTHER_TYPES.has(type)) return type;
  return 'body';
}

function findPlaceholder(candidates: ElementNode[], el: ElementNode, toMaster: boolean): ElementNode | undefined {
  const ph = el.placeholder;
  if (!ph) return undefined;
  const placeholders = candidates.filter((c) => c.placeholder);
  if (toMaster) {
    const type = masterType(ph.type);
    return placeholders.find((c) => c.placeholder!.type === type);
  }
  if (ph.idx !== undefined) {
    const byIdx = placeholders.find((c) => c.placeholder!.idx === ph.idx);
    if (byIdx) return byIdx;
  }
  return placeholders.find((c) => c.placeholder!.type === ph.type) ?? (TITLE_TYPES.has(ph.type) ? placeholders.find((c) => TITLE_TYPES.has(c.placeholder!.type)) : undefined);
}

/** Where an element sits: the slide, layout or master it is on, and the design behind it. */
export interface OwnerChain {
  owner: SlidesNode | undefined;
  layout?: LayoutNode;
  master?: MasterNode;
  theme?: ThemeNode;
}

export function ownerChain(p: Presentation, ownerId: string): OwnerChain {
  const owner = p.nodes.get(ownerId);
  if (owner?.kind === 'slide') return { owner, ...p.chain(owner) };
  if (owner?.kind === 'layout') {
    const master = p.effectiveMaster(owner);
    return { owner, layout: owner, master, theme: p.effectiveTheme(master) };
  }
  if (owner?.kind === 'master') return { owner, master: owner, theme: p.effectiveTheme(owner) };
  const master = p.masters()[0];
  return { owner, master, theme: p.effectiveTheme(master) };
}

/** The layout and master placeholders an element inherits from, nearest first. */
export function placeholderChain(p: Presentation, el: ElementNode): ElementNode[] {
  if (!el.placeholder) return [];
  const chain = ownerChain(p, el.owner);
  const out: ElementNode[] = [];
  if (chain.owner?.kind === 'slide' && chain.layout) {
    const fromLayout = findPlaceholder(p.elements(chain.layout.id), el, false);
    if (fromLayout) out.push(fromLayout);
  }
  if (chain.owner?.kind !== 'master' && chain.master) {
    const from = out[0] ?? el;
    const fromMaster = from.placeholder ? findPlaceholder(p.elements(chain.master.id), from, true) : undefined;
    if (fromMaster && fromMaster.id !== el.id) out.push(fromMaster);
  }
  return out;
}

/** Colours behind an owner: its theme and colour map (a layout's map wins over its master's). */
export function colorContext(p: Presentation, ownerId: string): ColorContext {
  const chain = ownerChain(p, ownerId);
  const map = { ...DEFAULT_COLOR_MAP, ...chain.master?.colorMap, ...chain.layout?.colorMap };
  return { colors: chain.theme?.colors ?? DEFAULT_COLORS, map };
}

/** A theme font reference (`+mj-lt`, `+mn-lt`) to the theme's font; any other name as it is. */
export function themeFont(font: string | undefined, theme: ThemeNode | undefined): string | undefined {
  if (font === HEADING_FONT) return theme?.fonts.heading ?? 'Inter';
  if (font === BODY_FONT) return theme?.fonts.body ?? 'Inter';
  return font;
}

/** The look an element ends up with once its placeholder chain fills the gaps. */
export interface EffectiveLook {
  fill?: Fill;
  line?: Line;
  anchor: VerticalAnchor;
  anchorCenter: boolean;
  insets: [number, number, number, number];
  autofit: Autofit;
  wrap: boolean;
  columns: number;
  columnGap: number;
  direction: TextDirection;
  geometry: string;
  adjust?: Record<string, number>;
}

/** PowerPoint's default text insets: 0.1" left and right, 0.05" top and bottom. */
export const DEFAULT_INSETS: [number, number, number, number] = [7.2, 3.6, 7.2, 3.6];

export function effectiveLook(p: Presentation, el: ElementNode): EffectiveLook {
  const chain = [el, ...placeholderChain(p, el)];
  const pick = <K extends keyof ElementNode>(key: K): ElementNode[K] | undefined => {
    for (const node of chain) if (node[key] !== undefined) return node[key];
    return undefined;
  };
  return {
    fill: pick('fill'),
    line: pick('line'),
    anchor: pick('anchor') ?? 'top',
    anchorCenter: pick('anchorCenter') ?? false,
    insets: pick('insets') ?? DEFAULT_INSETS,
    autofit: pick('autofit') ?? 'none',
    wrap: pick('wrap') ?? true,
    columns: Math.max(1, Math.min(16, pick('columns') ?? 1)),
    columnGap: pick('columnGap') ?? 0,
    direction: pick('direction') ?? 'horz',
    geometry: el.geometry ?? 'rect',
    adjust: el.adjust,
  };
}

function mergeLevel(base: LevelStyle | undefined, over: LevelStyle | undefined): LevelStyle {
  if (!base) return over ? structuredClone(over) : {};
  if (!over) return structuredClone(base);
  const out: LevelStyle = {};
  if (base.para || over.para) out.para = { ...base.para, ...over.para };
  if (base.text || over.text) out.text = { ...base.text, ...over.text };
  const color = over.color ?? base.color;
  if (color) out.color = color;
  const bullet = over.bullet ?? base.bullet;
  if (bullet) out.bullet = over.bullet && base.bullet ? { ...base.bullet, ...over.bullet } : bullet;
  return out;
}

export const LEVELS = 9;

/** The look of outline levels 1–9 of an element's text (index 0 is level 1). */
export function levelStyles(p: Presentation, el: ElementNode): LevelStyle[] {
  const chain = ownerChain(p, el.owner);
  const family = textFamily(el);
  const placeholders = placeholderChain(p, el).reverse();
  const base = chain.master?.textStyles?.[family] ?? [];
  const out: LevelStyle[] = [];
  for (let i = 0; i < LEVELS; i++) {
    let level = mergeLevel(base[i] ?? base[base.length - 1], undefined);
    for (const ph of placeholders) level = mergeLevel(level, ph.levels?.[i]);
    level = mergeLevel(level, el.levels?.[i]);
    out.push(level);
  }
  return out;
}

/** Paragraph style id of outline level `level` (0-based): `normal` for the first, `lvl2`… after. */
export function levelStyleId(level: number): string {
  return level <= 0 ? 'normal' : `lvl${level + 1}`;
}

/** The outline level (0-based) a paragraph style id stands for. */
export function levelOfStyle(style: string | undefined): number {
  const m = /^lvl([2-9])$/.exec(style ?? '');
  return m ? Number(m[1]) - 1 : 0;
}

const BOOLEAN_TEXT_KEYS = ['bold', 'italic', 'underline', 'strike', 'smallCaps', 'allCaps'] as const;

const NO_LINE_SCALE: Readonly<{ line: number }> = { line: 0 };

/**
 * Named styles for laying out an element's text with docs-engine: `normal`
 * is level 1, `lvl2`…`lvl9` the others. Every level states each key level 1
 * sets, so nothing leaks from level 1 into the others through `normal`.
 */
export function levelNamedStyles(levels: LevelStyle[], colors: ColorContext, theme: ThemeNode | undefined, scale: Readonly<{ line: number }> = NO_LINE_SCALE): Record<string, NamedStyle> {
  const out: Record<string, NamedStyle> = {};
  levels.forEach((level, i) => {
    const text = { ...level.text };
    text.font = themeFont(text.font, theme) ?? themeFont(BODY_FONT, theme);
    text.size ??= 18;
    for (const key of BOOLEAN_TEXT_KEYS) text[key] ??= false;
    if (level.color) text.color = resolveColor(level.color, colors).hex;
    const para = {
      align: 'left' as const,
      indentLeft: 0,
      indentFirst: 0,
      spaceBefore: 0,
      spaceAfter: 0,
      lineHeight: 1,
      ...level.para,
    };
    delete (para as { style?: string }).style;
    para.lineHeight = Math.max(0.3, para.lineHeight * (1 - scale.line));
    para.spaceBefore *= 1 - scale.line;
    para.spaceAfter *= 1 - scale.line;
    out[levelStyleId(i)] = { name: '', text, para };
  });
  return out;
}
