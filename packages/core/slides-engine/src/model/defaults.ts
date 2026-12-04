/**
 * What a new presentation starts with: one theme, one master with the
 * standard placeholders and text styles, and PowerPoint's standard layouts,
 * at PowerPoint's positions for a 16:9 slide (960 × 540 points), scaled to
 * other sizes.
 *
 * Nothing here is user-visible text: layouts and the master carry no name
 * (the editor names them by their type, translated), and empty placeholders
 * show a translated prompt by their placeholder type.
 */

import { keysBetween } from '@weldsuite/board-engine';
import { newId } from '@weldsuite/docs-engine';
import { applyOp } from '../ops/apply';
import type {
  ColorScheme,
  ElementNode,
  LayoutNode,
  LayoutType,
  LevelStyle,
  MasterNode,
  PlaceholderType,
  PresentationProps,
  SlidesNode,
  TextStyles,
  ThemeNode,
} from './types';
import { DEFAULT_PROPS, Presentation } from './presentation';

export const DEFAULT_COLORS: ColorScheme = {
  dk1: '000000',
  lt1: 'FFFFFF',
  dk2: '1E2A3A',
  lt2: 'E8ECF1',
  accent1: '2F6FEB',
  accent2: 'F2994A',
  accent3: '27AE60',
  accent4: '9B51E0',
  accent5: '56CCF2',
  accent6: 'EB5757',
  hlink: '2F6FEB',
  folHlink: '7B61FF',
};

export const DEFAULT_FONTS = { heading: 'Inter', body: 'Inter' };

/** Theme font references, resolved through the theme like PowerPoint's `+mj-lt` and `+mn-lt`. */
export const HEADING_FONT = '+mj-lt';
export const BODY_FONT = '+mn-lt';

const BODY_SIZES = [28, 24, 20, 18, 18, 18, 18, 18, 18];

function bodyLevel(level: number): LevelStyle {
  return {
    para: { indentLeft: 18 + level * 36, indentFirst: -18, spaceBefore: 10, lineHeight: 0.9 },
    text: { font: BODY_FONT, size: BODY_SIZES[level] },
    color: { scheme: 'tx1' },
    bullet: { type: 'char', char: '•' },
  };
}

export const DEFAULT_TEXT_STYLES: TextStyles = {
  title: [{ para: { lineHeight: 0.9 }, text: { font: HEADING_FONT, size: 44 }, color: { scheme: 'tx1' } }],
  body: BODY_SIZES.map((_, level) => bodyLevel(level)),
  other: [{ text: { font: BODY_FONT, size: 18 }, color: { scheme: 'tx1' } }],
};

type Box = [x: number, y: number, w: number, h: number];
type PlaceholderSpec = [type: PlaceholderType, box: Box, idx?: number, levels?: LevelStyle[]];

/** A first level without a bullet, aligned and sized. */
function plain(size: number, align?: 'center' | 'right', extra: LevelStyle = {}): LevelStyle[] {
  return [{ ...extra, para: { indentLeft: 0, indentFirst: 0, ...(align ? { align } : {}), ...extra.para }, text: { size, ...extra.text }, bullet: { type: 'none' } }];
}

const FOOTER_TEXT: LevelStyle = { color: { scheme: 'tx1', tint: 0.75 } };

const TITLE: Box = [66, 28.75, 828, 104.4];
const BODY: Box = [66, 143.75, 828, 342.6];
const DATE: Box = [66, 500.5, 216, 28.75];
const FOOTER: Box = [318, 500.5, 324, 28.75];
const NUMBER: Box = [678, 500.5, 216, 28.75];

const FOOTERS: PlaceholderSpec[] = [
  ['dt', DATE, 10, plain(12, undefined, FOOTER_TEXT)],
  ['ftr', FOOTER, 11, plain(12, 'center', FOOTER_TEXT)],
  ['sldNum', NUMBER, 12, plain(12, 'right', FOOTER_TEXT)],
];

const MASTER_PLACEHOLDERS: PlaceholderSpec[] = [['title', TITLE], ['body', BODY, 1], ...FOOTERS];

const CAPTION_TITLE: PlaceholderSpec = ['title', [66.1, 36, 309.6, 126], undefined, [{ text: { size: 32 } }]];
const CAPTION_TEXT: PlaceholderSpec = ['body', [66.1, 162, 309.6, 300.1], 2, plain(16)];

/** PowerPoint's standard layouts, in its order. */
export const STANDARD_LAYOUTS: [LayoutType, PlaceholderSpec[]][] = [
  ['title', [['ctrTitle', [120, 88.4, 720, 188], undefined, [{ para: { align: 'center' }, text: { size: 60 } }]], ['subTitle', [120, 283.6, 720, 130.4], 1, plain(24, 'center')], ...FOOTERS]],
  ['obj', [['title', TITLE], ['obj', BODY, 1], ...FOOTERS]],
  ['secHead', [['title', [65.5, 134.6, 828, 224.6], undefined, [{ text: { size: 60 } }]], ['body', [65.5, 361.4, 828, 118.1], 1, plain(24, undefined, FOOTER_TEXT)], ...FOOTERS]],
  ['twoObj', [['title', TITLE], ['obj', [66, 143.75, 408, 342.6], 1], ['obj', [486, 143.75, 408, 342.6], 2], ...FOOTERS]],
  [
    'twoTxTwoObj',
    [
      ['title', [66.1, 28.75, 828, 104.4]],
      ['body', [66.1, 132.4, 406.1, 64.9], 1, plain(24, undefined, { text: { bold: true } })],
      ['obj', [66.1, 197.25, 406.1, 290.1], 2],
      ['body', [486, 132.4, 408.1, 64.9], 3, plain(24, undefined, { text: { bold: true } })],
      ['obj', [486, 197.25, 408.1, 290.1], 4],
      ...FOOTERS,
    ],
  ],
  ['titleOnly', [['title', TITLE], ...FOOTERS]],
  ['blank', [...FOOTERS]],
  ['objTx', [CAPTION_TITLE, ['obj', [408.1, 77.75, 486, 383.75], 1], CAPTION_TEXT, ...FOOTERS]],
  ['picTx', [CAPTION_TITLE, ['pic', [408.1, 77.75, 486, 383.75], 1], CAPTION_TEXT, ...FOOTERS]],
];

/** Footer placeholders: on layouts, but not put on new slides. */
export const FOOTER_PLACEHOLDERS: readonly PlaceholderType[] = ['dt', 'ftr', 'sldNum'];

function placeholder(id: string, owner: string, order: string, [type, [x, y, w, h], idx, levels]: PlaceholderSpec, sx: number, sy: number): ElementNode {
  const el: ElementNode = {
    id,
    kind: 'element',
    type: 'shape',
    owner,
    order,
    x: x * sx,
    y: y * sy,
    w: w * sx,
    h: h * sy,
    placeholder: idx === undefined ? { type } : { type, idx },
    textBox: true,
  };
  if (type === 'title' || type === 'ctrTitle') el.anchor = type === 'title' ? 'middle' : 'bottom';
  if (type === 'subTitle') el.anchor = 'top';
  if (type === 'ctrTitle' || type === 'subTitle') el.autofit = 'shrink';
  if (levels) el.levels = structuredClone(levels);
  return el;
}

/** The nodes of a new presentation's theme, master and standard layouts, parents first. */
export function defaultDesign(props: PresentationProps = DEFAULT_PROPS, makeId: () => string = newId): SlidesNode[] {
  const sx = props.width / DEFAULT_PROPS.width;
  const sy = props.height / DEFAULT_PROPS.height;
  const theme: ThemeNode = { id: makeId(), kind: 'theme', name: 'WeldSuite', colors: { ...DEFAULT_COLORS }, fonts: { ...DEFAULT_FONTS } };
  const master: MasterNode = {
    id: makeId(),
    kind: 'master',
    order: keysBetween(null, null, 1)[0]!,
    name: '',
    theme: theme.id,
    background: { type: 'solid', color: { scheme: 'bg1' } },
    textStyles: structuredClone(DEFAULT_TEXT_STYLES),
  };
  const nodes: SlidesNode[] = [theme, master];
  const masterKeys = keysBetween(null, null, MASTER_PLACEHOLDERS.length);
  MASTER_PLACEHOLDERS.forEach((spec, i) => nodes.push(placeholder(makeId(), master.id, masterKeys[i]!, spec, sx, sy)));
  const layoutKeys = keysBetween(null, null, STANDARD_LAYOUTS.length);
  STANDARD_LAYOUTS.forEach(([type, specs], i) => {
    const layout: LayoutNode = { id: makeId(), kind: 'layout', master: master.id, order: layoutKeys[i]!, name: '', type };
    nodes.push(layout);
    const keys = keysBetween(null, null, specs.length);
    specs.forEach((spec, j) => nodes.push(placeholder(makeId(), layout.id, keys[j]!, spec, sx, sy)));
  });
  return nodes;
}

/** A new presentation: the default design and one title slide. */
export function newPresentation(props: Partial<PresentationProps> = {}, makeId: () => string = newId): Presentation {
  const p = Presentation.create(props);
  const design = defaultDesign(p.props, makeId);
  const titleLayout = design.find((n): n is LayoutNode => n.kind === 'layout' && n.type === 'title')!;
  const slide = slideFromLayout(design, titleLayout, keysBetween(null, null, 1)[0]!, makeId);
  // Applied directly: a new presentation has no history to undo into.
  applyOp(p, { type: 'create', nodes: [...design, ...slide] });
  p.version = 0;
  return p;
}

/**
 * A slide on `layout` and its placeholders (all but the footers), copying
 * the layout's placeholder boxes. `nodes` holds the layout's elements.
 */
export function slideFromLayout(nodes: Iterable<SlidesNode>, layout: LayoutNode, order: string, makeId: () => string = newId): SlidesNode[] {
  const slide: SlidesNode = { id: makeId(), kind: 'slide', layout: layout.id, order };
  const placeholders = [...nodes]
    .filter((n): n is ElementNode => n.kind === 'element' && n.owner === layout.id && n.placeholder !== undefined)
    .filter((n) => !FOOTER_PLACEHOLDERS.includes(n.placeholder!.type))
    .sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
  const keys = keysBetween(null, null, placeholders.length);
  const elements = placeholders.map((ph, i): ElementNode => {
    const el: ElementNode = {
      id: makeId(),
      kind: 'element',
      type: ph.placeholder!.type === 'pic' ? 'picture' : 'shape',
      owner: slide.id,
      order: keys[i]!,
      x: ph.x,
      y: ph.y,
      w: ph.w,
      h: ph.h,
      placeholder: { ...ph.placeholder! },
    };
    if (el.type === 'shape') el.textBox = true;
    return el;
  });
  return [slide, ...elements];
}

