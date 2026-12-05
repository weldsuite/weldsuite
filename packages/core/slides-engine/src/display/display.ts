/**
 * A slide as a display list: what to draw, in order, in slide points. The
 * editor and presenter draw it as SVG in the browser (slides-renderer), the
 * server writes it to SVG, PDF and images, the video export paints it frame
 * by frame. Nothing here touches the DOM.
 *
 * A slide draws its background (its own, or its layout's, or its master's),
 * then the master's and the layout's own shapes (never their placeholders),
 * then its elements in stacking order. Empty placeholders draw only in the
 * editor, as a dashed box with a prompt the caller supplies (translated).
 */

import { cellContentOffset, cellHeight, cellKey, layoutTable, type BorderLine, type CellLayouter, type FontSpec, type RunLayout } from '@weldsuite/docs-engine';
import type { PathCmd, Rect } from '@weldsuite/board-engine';
import type { Presentation } from '../model/presentation';
import type { ArrowEnd, Crop, Dash, ElementNode, Fill, Line, Placeholder, PlaceholderType, SlideNode } from '../model/types';
import { resolveColor, type ColorContext } from '../resolve/color';
import { colorContext, effectiveLook, levelStyles, ownerChain } from '../resolve/inherit';
import { presetOutline } from '../geometry/presets';
import { PathBuilder } from '../geometry/path-builder';
import { layoutStoryParagraphs, layoutTextBox, textStyleKit, type PlacedParagraph, type TextBoxLayout, type TextEnv } from '../layout/text';
import { chartDisplayItems } from '../charts/draw';

export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];

export interface PaintStop {
  pos: number;
  color: string;
  alpha: number;
}

export type Paint =
  | { kind: 'solid'; color: string; alpha: number }
  | { kind: 'linear'; angle: number; stops: PaintStop[] }
  | { kind: 'radial'; stops: PaintStop[] }
  | { kind: 'image'; src: string; mode: 'stretch' | 'tile'; crop?: Crop; alpha: number }
  | { kind: 'pattern'; preset: string; fg: string; bg: string };

export interface StrokeSpec {
  paint: Paint;
  width: number;
  dash?: number[];
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
  head?: ArrowEnd;
  tail?: ArrowEnd;
}

export interface ShadowSpec {
  color: string;
  alpha: number;
  blur: number;
  dx: number;
  dy: number;
}

export type DisplayItem =
  | {
      kind: 'group';
      /** The element this group draws. */
      id?: string;
      role?: 'element' | 'text' | 'prompt';
      transform?: Matrix;
      opacity?: number;
      shadow?: ShadowSpec;
      clip?: PathCmd[];
      link?: string;
      /** Alternative text, for screen readers and exports. */
      alt?: string;
      decorative?: boolean;
      items: DisplayItem[];
    }
  | { kind: 'path'; d: PathCmd[]; box: Rect; fill?: Paint; stroke?: StrokeSpec; evenOdd?: boolean }
  | { kind: 'image'; src: string; x: number; y: number; w: number; h: number; crop?: Crop; alpha?: number }
  | {
      kind: 'text';
      x: number;
      /** Baseline. */
      y: number;
      text: string;
      font: FontSpec;
      color: string;
      alpha?: number;
      underline?: boolean;
      strike?: boolean;
      spacing?: number;
      wordSpacing?: number;
      link?: string;
      /** Width the layout measured, so writers can fit the text exactly. */
      width: number;
    };

export interface SlideDisplay {
  width: number;
  height: number;
  items: DisplayItem[];
}

export interface DisplayEnv extends TextEnv {
  /** `edit` draws empty placeholders with prompts; `show` and `export` leave them out. */
  mode: 'edit' | 'show' | 'export';
  /** Prompt text of an empty placeholder (translated by the caller). */
  prompt?: (placeholder: Placeholder) => string | null;
  /** Elements to leave out (not yet built by an animation, or being edited elsewhere). */
  hidden?: ReadonlySet<string>;
  /** Text of date fields. */
  date?: string;
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export function multiply(m: Matrix, n: Matrix): Matrix {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

/** Rotation by `deg` degrees and optional flips about (cx, cy). */
export function rotateAbout(deg: number, cx: number, cy: number, flipH = false, flipV = false): Matrix | undefined {
  if (!deg && !flipH && !flipV) return undefined;
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const sx = flipH ? -1 : 1;
  const sy = flipV ? -1 : 1;
  const t1: Matrix = [1, 0, 0, 1, cx, cy];
  const rot: Matrix = [cos, sin, -sin, cos, 0, 0];
  const sc: Matrix = [sx, 0, 0, sy, 0, 0];
  const t2: Matrix = [1, 0, 0, 1, -cx, -cy];
  return multiply(multiply(multiply(t1, rot), sc), t2);
}

export function applyMatrix(m: Matrix | undefined, x: number, y: number): { x: number; y: number } {
  if (!m) return { x, y };
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

// ---------------------------------------------------------------- paints

export function paintOf(fill: Fill | undefined, colors: ColorContext): Paint | undefined {
  if (!fill || fill.type === 'none') return undefined;
  switch (fill.type) {
    case 'solid': {
      const c = resolveColor(fill.color, colors);
      return { kind: 'solid', color: c.hex, alpha: c.alpha };
    }
    case 'gradient': {
      const stops = [...fill.stops]
        .sort((a, b) => a.pos - b.pos)
        .map((s) => {
          const c = resolveColor(s.color, colors);
          return { pos: s.pos, color: c.hex, alpha: c.alpha };
        });
      if (!stops.length) return undefined;
      return fill.kind && fill.kind !== 'linear' ? { kind: 'radial', stops } : { kind: 'linear', angle: fill.angle ?? 90, stops };
    }
    case 'picture':
      return { kind: 'image', src: fill.src, mode: fill.mode ?? 'stretch', crop: fill.crop, alpha: fill.alpha ?? 1 };
    case 'pattern':
      return { kind: 'pattern', preset: fill.preset, fg: resolveColor(fill.fg, colors).hex, bg: resolveColor(fill.bg, colors).hex };
  }
}

/** A paint made lighter or darker (shaded faces of cubes, bevels, cans). */
function shadePaint(paint: Paint | undefined, mode: 'lighten' | 'lightenLess' | 'darken' | 'darkenLess'): Paint | undefined {
  if (!paint || paint.kind !== 'solid') return paint;
  const amount = { lighten: 0.4, lightenLess: 0.2, darken: -0.4, darkenLess: -0.2 }[mode];
  const n = Number.parseInt(paint.color.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(amount > 0 ? c + (255 - c) * amount : c * (1 + amount)));
  return { ...paint, color: `#${ch.map((c) => c.toString(16).padStart(2, '0')).join('')}` };
}

const DASH_PATTERNS: Record<Dash, number[] | undefined> = {
  solid: undefined,
  dot: [1, 1],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1],
  sysDot: [1, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
};

export function strokeOf(line: Line | undefined, colors: ColorContext): StrokeSpec | undefined {
  if (!line?.fill || line.fill.type === 'none') return undefined;
  const paint = paintOf(line.fill, colors);
  if (!paint) return undefined;
  const width = line.width ?? 0.75;
  const dash = DASH_PATTERNS[line.dash ?? 'solid'];
  const out: StrokeSpec = {
    paint,
    width,
    cap: line.cap === 'round' ? 'round' : line.cap === 'square' ? 'square' : 'butt',
    join: line.join ?? 'round',
  };
  if (dash) out.dash = dash.map((d) => d * Math.max(1, width));
  if (line.head && line.head.type !== 'none') out.head = line.head;
  if (line.tail && line.tail.type !== 'none') out.tail = line.tail;
  return out;
}

// ---------------------------------------------------------------- slides

/** The background fill of a slide: its own, its layout's, its master's, or the theme's background colour. */
export function slideBackground(p: Presentation, slide: SlideNode): Fill {
  const { layout, master } = p.chain(slide);
  return slide.background ?? layout?.background ?? master?.background ?? { type: 'solid', color: { scheme: 'bg1' } };
}

export function buildSlideDisplay(p: Presentation, slideId: string, env: DisplayEnv): SlideDisplay {
  const { width, height } = p.props;
  const slide = p.get(slideId, 'slide');
  const items: DisplayItem[] = [];
  if (!slide) return { width, height, items };
  const { layout, master } = p.chain(slide);
  const colors = colorContext(p, slide.id);
  const bg = paintOf(slideBackground(p, slide), colors);
  const box = { x: 0, y: 0, w: width, h: height };
  if (bg) items.push({ kind: 'path', d: new PathBuilder().polygon([[0, 0], [width, 0], [width, height], [0, height]]).cmds, box, fill: bg });
  if (!slide.hideMasterShapes) {
    if (master && layout?.showMaster !== false) items.push(...ownerItems(p, master.id, env, false, slide));
    if (layout) items.push(...ownerItems(p, layout.id, env, false, slide));
  }
  items.push(...ownerItems(p, slide.id, env, true, slide));
  return { width, height, items };
}

/** A layout or master as its editor shows it: the master's shapes under a layout, placeholders included. */
export function buildDesignDisplay(p: Presentation, ownerId: string, env: DisplayEnv): SlideDisplay {
  const { width, height } = p.props;
  const items: DisplayItem[] = [];
  const owner = p.nodes.get(ownerId);
  if (!owner || (owner.kind !== 'layout' && owner.kind !== 'master')) return { width, height, items };
  const chain = ownerChain(p, ownerId);
  const colors = colorContext(p, ownerId);
  const fill = (owner.kind === 'layout' ? owner.background : undefined) ?? chain.master?.background ?? { type: 'solid', color: { scheme: 'bg1' } };
  const bg = paintOf(fill, colors);
  if (bg) items.push({ kind: 'path', d: new PathBuilder().polygon([[0, 0], [width, 0], [width, height], [0, height]]).cmds, box: { x: 0, y: 0, w: width, h: height }, fill: bg });
  if (owner.kind === 'layout' && chain.master && owner.showMaster !== false) items.push(...ownerItems(p, chain.master.id, env, false));
  items.push(...ownerItems(p, ownerId, env, true));
  return { width, height, items };
}

function ownerItems(p: Presentation, ownerId: string, env: DisplayEnv, withPlaceholders: boolean, slide?: SlideNode): DisplayItem[] {
  const out: DisplayItem[] = [];
  for (const el of p.elements(ownerId)) {
    if (!withPlaceholders && el.placeholder) continue;
    const item = elementItem(p, el, env, slide);
    if (item) out.push(item);
  }
  return out;
}

function elementItem(p: Presentation, el: ElementNode, env: DisplayEnv, slide?: SlideNode): DisplayItem | null {
  if (el.hidden || env.hidden?.has(el.id)) return null;
  const transform = rotateAbout(el.rotation ?? 0, el.x + el.w / 2, el.y + el.h / 2, el.flipH, el.flipV);
  const group: Extract<DisplayItem, { kind: 'group' }> = { kind: 'group', id: el.id, role: 'element', items: [] };
  if (transform) group.transform = transform;
  if (el.opacity !== undefined && el.opacity < 1) group.opacity = el.opacity;
  if (el.link) group.link = el.link;
  if (el.alt) group.alt = el.alt;
  if (el.decorative) group.decorative = true;
  const colors = colorContext(p, el.owner);
  if (el.shadow?.kind === 'outer') {
    const c = resolveColor(el.shadow.color, colors);
    const r = (el.shadow.dir * Math.PI) / 180;
    group.shadow = { color: c.hex, alpha: c.alpha, blur: el.shadow.blur, dx: el.shadow.dist * Math.cos(r), dy: el.shadow.dist * Math.sin(r) };
  }
  switch (el.type) {
    case 'group':
      for (const child of p.children(el.id)) {
        const item = elementItem(p, child, env, slide);
        if (item) group.items.push(item);
      }
      break;
    case 'shape':
      shapeItems(p, el, env, colors, group.items, slide);
      break;
    case 'picture':
      pictureItems(p, el, colors, group.items, env);
      break;
    case 'table':
      tableItems(p, el, env, colors, group.items);
      break;
    case 'connector':
      connectorItems(p, el, colors, group.items);
      break;
    case 'media':
      mediaItems(el, group.items);
      break;
    case 'poll':
      pollItems(el, env, colors, group.items);
      break;
    case 'chart':
      if (!chartDisplayItems(el, colors, group.items, { measurer: env.measurer, font: ownerChain(p, el.owner).theme?.fonts.body })) chartItems(el, colors, group.items);
      break;
  }
  if (!group.items.length) return null;
  return group;
}

function boxOf(el: ElementNode): Rect {
  return { x: el.x, y: el.y, w: el.w, h: el.h };
}

function moved(cmds: PathCmd[], dx: number, dy: number): PathCmd[] {
  return cmds.map((c) => (c[0] === 'Z' ? c : ([c[0], ...c.slice(1).map((v, i) => (v as number) + (i % 2 ? dy : dx))] as PathCmd)));
}

function shapeItems(p: Presentation, el: ElementNode, env: DisplayEnv, colors: ColorContext, out: DisplayItem[], slide?: SlideNode): void {
  const look = effectiveLook(p, el);
  const fill = paintOf(look.fill, colors);
  const stroke = strokeOf(look.line, colors);
  const box = boxOf(el);
  if (fill || stroke) {
    for (const part of presetOutline(look.geometry, el.w, el.h, look.adjust)) {
      const item: Extract<DisplayItem, { kind: 'path' }> = { kind: 'path', d: moved(part.d, el.x, el.y), box, evenOdd: true };
      if (part.fill !== 'none' && fill) item.fill = part.fill === 'norm' ? fill : shadePaint(fill, part.fill);
      if (part.stroke && stroke) item.stroke = stroke;
      if (item.fill || item.stroke) out.push(item);
      if (part.fill === 'none' && part.stroke) arrowHeads(item.d, stroke, out);
    }
  }
  const layout = layoutTextBox(p, el, env);
  if (layout && !layout.empty) {
    const text = textItems(layout, el, env, slide ? p.slideNumber(slide.id) : env.slideNumber);
    if (text.items.length) out.push(text);
  } else if (el.placeholder && env.mode === 'edit') {
    out.push(promptItem(p, el, env, colors));
  }
}

function promptItem(p: Presentation, el: ElementNode, env: DisplayEnv, colors: ColorContext): DisplayItem {
  const group: Extract<DisplayItem, { kind: 'group' }> = { kind: 'group', role: 'prompt', items: [] };
  const box = boxOf(el);
  group.items.push({
    kind: 'path',
    d: new PathBuilder().polygon([[el.x, el.y], [el.x + el.w, el.y], [el.x + el.w, el.y + el.h], [el.x, el.y + el.h]]).cmds,
    box,
    stroke: { paint: { kind: 'solid', color: resolveColor({ scheme: 'tx1', tint: 0.5 }, colors).hex, alpha: 0.6 }, width: 0.75, dash: [3, 3], cap: 'butt', join: 'miter' },
  });
  const text = env.prompt?.(el.placeholder!);
  if (text) {
    const levels = levelStyles(p, el);
    const level = levels[0] ?? {};
    const theme = ownerChain(p, el.owner).theme;
    const kit = textStyleKit(p.text, levels, colors, theme);
    const style = kit.styles.fromStyle({}, {});
    const size = Math.min(style.font.size, el.h * 0.6);
    const font = { ...style.font, size };
    const width = env.measurer.measure(text, font);
    const look = effectiveLook(p, el);
    const align = level.para?.align ?? 'left';
    const [l, , r] = look.insets;
    const x = align === 'center' ? el.x + (el.w - width) / 2 : align === 'right' ? el.x + el.w - r - width : el.x + l;
    const metrics = env.measurer.metrics(font);
    const anchorY = look.anchor === 'bottom' ? el.y + el.h - look.insets[3] - metrics.descent : look.anchor === 'middle' ? el.y + el.h / 2 + (metrics.ascent - metrics.descent) / 2 : el.y + look.insets[1] + metrics.ascent;
    group.items.push({ kind: 'text', x, y: anchorY, text, font, color: resolveColor({ scheme: 'tx1', tint: 0.5 }, colors).hex, width });
  }
  return group;
}

const FIELD_PLACEHOLDER = '#';

function runText(run: RunLayout, slideNumber: number | undefined, env: DisplayEnv): string | null {
  if (run.kind === 'text') return run.text ?? null;
  if (run.kind === 'object' && run.object?.kind === 'field') {
    if (run.object.field === 'page') return slideNumber !== undefined ? String(slideNumber) : FIELD_PLACEHOLDER;
    if (run.object.field === 'date') return env.date ?? '';
    return '';
  }
  return null;
}

/** Text items of laid-out paragraphs, offset by (ox, oy). */
export function paragraphTextItems(paragraphs: readonly PlacedParagraph[], ox: number, oy: number, slideNumber: number | undefined, env: DisplayEnv, out: DisplayItem[]): void {
  for (const para of paragraphs) {
    let top = para.y;
    for (const block of para.layout.blocks) {
      if (block.kind !== 'lines') continue;
      for (const line of block.lines) {
        const baseline = oy + top + line.ascent;
        const lineX = ox + para.x + line.x;
        if (line.marker) {
          out.push({ kind: 'text', x: ox + para.x + line.marker.x, y: baseline, text: line.marker.text, font: line.marker.style.font, color: line.marker.style.color, width: line.marker.width });
        }
        for (const run of line.runs) {
          const text = runText(run, slideNumber, env);
          if (!text) continue;
          const style = run.style;
          if (style.highlight) {
            const m = env.measurer.metrics(style.font);
            out.push({
              kind: 'path',
              d: new PathBuilder().polygon([[lineX + run.x, baseline - m.ascent], [lineX + run.x + run.width, baseline - m.ascent], [lineX + run.x + run.width, baseline + m.descent], [lineX + run.x, baseline + m.descent]]).cmds,
              box: { x: lineX + run.x, y: baseline - m.ascent, w: run.width, h: m.ascent + m.descent },
              fill: { kind: 'solid', color: style.highlight, alpha: 1 },
            });
          }
          const item: Extract<DisplayItem, { kind: 'text' }> = {
            kind: 'text',
            x: lineX + run.x,
            y: baseline - (style.baselineShift ?? 0),
            text: style.caps ? text.toUpperCase() : text,
            font: style.font,
            color: style.color,
            width: run.width,
          };
          if (style.underline) item.underline = true;
          if (style.strike) item.strike = true;
          if (style.spacing) item.spacing = style.spacing;
          if (run.wordSpacing) item.wordSpacing = run.wordSpacing;
          if (style.link) item.link = style.link;
          out.push(item);
        }
        top += line.height;
      }
    }
  }
}

function textItems(layout: TextBoxLayout, el: ElementNode, env: DisplayEnv, slideNumber: number | undefined): Extract<DisplayItem, { kind: 'group' }> {
  const group: Extract<DisplayItem, { kind: 'group' }> = { kind: 'group', role: 'text', items: [] };
  paragraphTextItems(layout.paragraphs, el.x, el.y, slideNumber, env, group.items);
  // Text turns with the shape but is not mirrored: a vertical flip turns it upside down instead.
  const cx = el.x + layout.area.x + layout.area.w / 2;
  const cy = el.y + layout.area.y + layout.area.h / 2;
  const flipTurn = el.flipV ? 180 : 0;
  const inner = layout.rotate ? rotateAbout(layout.rotate, cx, cy) : undefined;
  const undoFlip = el.flipH || el.flipV ? rotateAbout(0, el.x + el.w / 2, el.y + el.h / 2, el.flipH, el.flipV) : undefined;
  let m: Matrix | undefined = inner;
  if (undoFlip) m = multiply(undoFlip, m ?? IDENTITY);
  if (flipTurn) m = multiply(rotateAbout(180, el.x + el.w / 2, el.y + el.h / 2)!, m ?? IDENTITY);
  if (m) group.transform = m;
  return group;
}

function pictureItems(p: Presentation, el: ElementNode, colors: ColorContext, out: DisplayItem[], env: DisplayEnv): void {
  const box = boxOf(el);
  if (!el.src) {
    if (el.placeholder && env.mode === 'edit') out.push(promptItem(p, el, env, colors));
    return;
  }
  const look = effectiveLook(p, el);
  const image: DisplayItem = { kind: 'image', src: el.src, x: el.x, y: el.y, w: el.w, h: el.h };
  if (el.crop) image.crop = el.crop;
  const outline = presetOutline(look.geometry, el.w, el.h, look.adjust)[0]!;
  if (look.geometry !== 'rect') out.push({ kind: 'group', clip: moved(outline.d, el.x, el.y), items: [image] });
  else out.push(image);
  const stroke = strokeOf(look.line, colors);
  if (stroke) out.push({ kind: 'path', d: moved(outline.d, el.x, el.y), box, stroke });
}

/** The default table look (PowerPoint's "Medium Style 2"): a dark header row and banded rows in the first accent. */
function bandColor(row: number, colors: ColorContext): string {
  if (row === 0) return resolveColor({ scheme: 'accent1' }, colors).hex;
  return resolveColor({ scheme: 'accent1', tint: row % 2 ? 0.2 : 0.4 }, colors).hex;
}

function tableItems(p: Presentation, el: ElementNode, env: DisplayEnv, colors: ColorContext, out: DisplayItem[]): void {
  const theme = ownerChain(p, el.owner).theme;
  const base = levelStyles(p, el);
  const body = textStyleKit(p.text, base, colors, theme);
  const header = textStyleKit(
    p.text,
    base.map((l) => ({ ...l, text: { ...l.text, bold: true }, color: { scheme: 'lt1' } })),
    colors,
    theme,
  );
  const data = p.text.tables.get(el.id);
  const headerRows = data?.rows[0]?.header === false ? 0 : 1;
  // Cell stories are `cell:<table>:<row>:<col>`: header rows lay out with the header look.
  const rowIndex = new Map(data?.rows.map((r, i) => [r.id, i]) ?? []);
  const layouter: CellLayouter = {
    layoutStory: (storyId, width) => {
      const story = p.text.story(storyId);
      if (!story) return { paragraphs: [], height: 0 };
      const kit = (rowIndex.get(storyId.split(':')[2] ?? '') ?? 1) < headerRows ? header : body;
      const { paragraphs, height } = layoutStoryParagraphs({ doc: p.text, story, width, kit, env });
      return { paragraphs: paragraphs.map((pp) => ({ entry: { start: pp.start, end: pp.end, layout: pp.layout, key: '' }, layout: pp.layout, y: pp.y })), height };
    },
  };
  const layout = layoutTable(p.text, el.id, el.w, layouter);
  if (!layout) return;
  const grid = resolveColor({ scheme: 'lt1' }, colors).hex;
  const gridLine: BorderLine = { width: 1, color: grid };
  let y = el.y;
  for (const row of layout.rows) {
    for (const cell of row.cells) {
      const x = el.x + cell.x;
      const h = cellHeight(layout, cell);
      const rect: Rect = { x, y, w: cell.width, h };
      const borders = layout.data.cells?.[cellKey(layout.data.rows[cell.rowIndex]!.id, layout.data.cols[cell.colIndex]!.id)]?.borders;
      out.push({
        kind: 'path',
        d: new PathBuilder().polygon([[x, y], [x + cell.width, y], [x + cell.width, y + h], [x, y + h]]).cmds,
        box: rect,
        fill: { kind: 'solid', color: cell.background ?? bandColor(row.index, colors), alpha: 1 },
        ...(borders ? {} : { stroke: borderStroke(gridLine) }),
      });
      // Borders set on the cell replace the default grid line side by side; a width of 0 takes a side off.
      if (borders) {
        cellBorder(borders.top ?? gridLine, x, y, x + cell.width, y, out);
        cellBorder(borders.bottom ?? gridLine, x, y + h, x + cell.width, y + h, out);
        cellBorder(borders.left ?? gridLine, x, y, x, y + h, out);
        cellBorder(borders.right ?? gridLine, x + cell.width, y, x + cell.width, y + h, out);
      }
      const offset = cellContentOffset(layout, cell);
      const placed: PlacedParagraph[] = cell.paragraphs.map((pp) => ({ start: pp.entry.start, end: pp.entry.end, level: 0, layout: pp.layout, x: cell.padding, y: offset + pp.y, column: 0 }));
      paragraphTextItems(placed, x, y, undefined, env, out);
    }
    y += row.height;
  }
}

function borderStroke(line: BorderLine): StrokeSpec {
  const stroke: StrokeSpec = { paint: { kind: 'solid', color: line.color, alpha: 1 }, width: line.width, cap: 'butt', join: 'miter' };
  if (line.style === 'dashed') stroke.dash = [line.width * 4, line.width * 3];
  else if (line.style === 'dotted') stroke.dash = [line.width, line.width * 2];
  return stroke;
}

/** One side of a table cell. */
function cellBorder(line: BorderLine, x1: number, y1: number, x2: number, y2: number, out: DisplayItem[]): void {
  if (!Number.isFinite(line.width) || line.width <= 0) return;
  const half = line.width / 2;
  out.push({
    kind: 'path',
    d: new PathBuilder().move(x1, y1).line(x2, y2).cmds,
    box: { x: Math.min(x1, x2) - half, y: Math.min(y1, y2) - half, w: Math.abs(x2 - x1) + line.width, h: Math.abs(y2 - y1) + line.width },
    stroke: borderStroke(line),
  });
}

const ARROW_SIZE = { sm: 2, med: 3, lg: 5 } as const;

/** End points of a path and the points just before them, for arrowheads. */
function pathEnds(cmds: PathCmd[]): { start: [number, number]; startDir: [number, number]; end: [number, number]; endDir: [number, number] } | null {
  const pts: [number, number][] = [];
  for (const c of cmds) {
    if (c[0] === 'Z') continue;
    for (let i = 1; i < c.length; i += 2) pts.push([c[i] as number, c[i + 1] as number]);
  }
  if (pts.length < 2) return null;
  const firstOther = pts.find((pt) => pt[0] !== pts[0]![0] || pt[1] !== pts[0]![1]) ?? pts[1]!;
  const last = pts[pts.length - 1]!;
  const lastOther = [...pts].reverse().find((pt) => pt[0] !== last[0] || pt[1] !== last[1]) ?? pts[pts.length - 2]!;
  return { start: pts[0]!, startDir: firstOther, end: last, endDir: lastOther };
}

/** The arrowhead drawn at `tip`, pointing away from `from`. */
function arrowHead(end: ArrowEnd, tip: [number, number], from: [number, number], stroke: StrokeSpec): DisplayItem | null {
  const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
  const lw = Math.max(1, stroke.width);
  const len = lw * ARROW_SIZE[end.len ?? 'med'];
  const half = (lw * ARROW_SIZE[end.w ?? 'med']) / 2;
  const at = (along: number, across: number): [number, number] => [
    tip[0] + along * Math.cos(angle) - across * Math.sin(angle),
    tip[1] + along * Math.sin(angle) + across * Math.cos(angle),
  ];
  const box = { x: tip[0] - len, y: tip[1] - len, w: 2 * len, h: 2 * len };
  const solid: StrokeSpec = { ...stroke };
  delete solid.dash;
  delete solid.head;
  delete solid.tail;
  switch (end.type) {
    case 'triangle':
      return { kind: 'path', d: new PathBuilder().polygon([tip, at(-len, half), at(-len, -half)]).cmds, box, fill: stroke.paint };
    case 'stealth':
      return { kind: 'path', d: new PathBuilder().polygon([tip, at(-len, half), at(-len * 0.6, 0), at(-len, -half)]).cmds, box, fill: stroke.paint };
    case 'diamond':
      return { kind: 'path', d: new PathBuilder().polygon([at(len / 2, 0), at(0, half), at(-len / 2, 0), at(0, -half)]).cmds, box, fill: stroke.paint };
    case 'oval': {
      const [cx, cy] = tip;
      return { kind: 'path', d: new PathBuilder().ellipse(cx - half, cy - half, half * 2, half * 2).cmds, box, fill: stroke.paint };
    }
    case 'arrow':
      return { kind: 'path', d: new PathBuilder().move(...at(-len, half)).line(...tip).line(...at(-len, -half)).cmds, box, stroke: solid };
    default:
      return null;
  }
}

/** Arrowheads of a stroked open path: `head` at its start, `tail` at its end, as DrawingML. */
function arrowHeads(d: PathCmd[], stroke: StrokeSpec | undefined, out: DisplayItem[]): void {
  if (!stroke?.head && !stroke?.tail) return;
  const ends = pathEnds(d);
  if (!ends) return;
  const head = stroke.head ? arrowHead(stroke.head, ends.start, ends.startDir, stroke) : null;
  const tail = stroke.tail ? arrowHead(stroke.tail, ends.end, ends.endDir, stroke) : null;
  if (head) out.push(head);
  if (tail) out.push(tail);
}

function connectorItems(p: Presentation, el: ElementNode, colors: ColorContext, out: DisplayItem[]): void {
  const look = effectiveLook(p, el);
  const stroke = strokeOf(look.line ?? { fill: { type: 'solid', color: { scheme: 'tx1' } }, width: 1 }, colors);
  if (!stroke) return;
  const start = el.start ?? { x: el.x, y: el.y };
  const end = el.end ?? { x: el.x + el.w, y: el.y + el.h };
  const b = new PathBuilder().move(start.x, start.y);
  const geometry = look.geometry;
  if (geometry.startsWith('bentConnector')) {
    const mx = (start.x + end.x) / 2;
    b.line(mx, start.y).line(mx, end.y).line(end.x, end.y);
  } else if (geometry.startsWith('curvedConnector')) {
    const mx = (start.x + end.x) / 2;
    b.cubic(mx, start.y, mx, end.y, end.x, end.y);
  } else b.line(end.x, end.y);
  out.push({ kind: 'path', d: b.cmds, box: boxOf(el), stroke });
  arrowHeads(b.cmds, stroke, out);
}

function mediaItems(el: ElementNode, out: DisplayItem[]): void {
  const box = boxOf(el);
  if (el.media?.poster) out.push({ kind: 'image', src: el.media.poster, x: el.x, y: el.y, w: el.w, h: el.h });
  else out.push({ kind: 'path', d: new PathBuilder().polygon([[el.x, el.y], [el.x + el.w, el.y], [el.x + el.w, el.y + el.h], [el.x, el.y + el.h]]).cmds, box, fill: { kind: 'solid', color: '#1f2937', alpha: 1 } });
  const r = Math.min(el.w, el.h) * 0.12;
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  out.push({ kind: 'path', d: new PathBuilder().ellipse(cx - r, cy - r, 2 * r, 2 * r).cmds, box, fill: { kind: 'solid', color: '#000000', alpha: 0.55 } });
  out.push({ kind: 'path', d: new PathBuilder().polygon([[cx - r * 0.35, cy - r * 0.5], [cx + r * 0.55, cy], [cx - r * 0.35, cy + r * 0.5]]).cmds, box, fill: { kind: 'solid', color: '#ffffff', alpha: 1 } });
}

/** A poll element in the editor: the question and its options as empty bars (results come from a show). */
function pollItems(el: ElementNode, env: DisplayEnv, colors: ColorContext, out: DisplayItem[], results?: number[]): void {
  const poll = el.poll;
  if (!poll) return;
  const box = boxOf(el);
  out.push({ kind: 'path', d: new PathBuilder().polygon([[el.x, el.y], [el.x + el.w, el.y], [el.x + el.w, el.y + el.h], [el.x, el.y + el.h]]).cmds, box, fill: { kind: 'solid', color: resolveColor({ scheme: 'bg1' }, colors).hex, alpha: 1 }, stroke: { paint: { kind: 'solid', color: resolveColor({ scheme: 'tx1', tint: 0.3 }, colors).hex, alpha: 1 }, width: 1, cap: 'butt', join: 'round' } });
  const pad = Math.min(24, el.w * 0.05);
  const titleFont: FontSpec = { family: 'Inter', size: Math.max(10, Math.min(28, el.h / 10)), bold: true, italic: false };
  const textColor = resolveColor({ scheme: 'tx1' }, colors).hex;
  const accent = resolveColor({ scheme: 'accent1' }, colors).hex;
  const tm = env.measurer.metrics(titleFont);
  out.push({ kind: 'text', x: el.x + pad, y: el.y + pad + tm.ascent, text: poll.question, font: titleFont, color: textColor, width: env.measurer.measure(poll.question, titleFont) });
  const options = poll.kind === 'rating' ? [] : poll.options;
  const top = el.y + pad * 2 + tm.ascent + tm.descent;
  const rowH = options.length ? Math.min(48, (el.y + el.h - pad - top) / options.length) : 0;
  const font: FontSpec = { family: 'Inter', size: Math.max(8, Math.min(20, rowH * 0.42)), bold: false, italic: false };
  const fm = env.measurer.metrics(font);
  const total = results?.reduce((a, b) => a + b, 0) ?? 0;
  options.forEach((opt, i) => {
    const y = top + i * rowH;
    const barW = el.w - pad * 2;
    out.push({ kind: 'path', d: new PathBuilder().polygon([[el.x + pad, y + rowH * 0.15], [el.x + pad + barW, y + rowH * 0.15], [el.x + pad + barW, y + rowH * 0.85], [el.x + pad, y + rowH * 0.85]]).cmds, box, fill: { kind: 'solid', color: accent, alpha: 0.12 } });
    const share = total ? (results![i] ?? 0) / total : 0;
    if (share > 0) out.push({ kind: 'path', d: new PathBuilder().polygon([[el.x + pad, y + rowH * 0.15], [el.x + pad + barW * share, y + rowH * 0.15], [el.x + pad + barW * share, y + rowH * 0.85], [el.x + pad, y + rowH * 0.85]]).cmds, box, fill: { kind: 'solid', color: accent, alpha: 0.85 } });
    out.push({ kind: 'text', x: el.x + pad * 1.5, y: y + rowH / 2 + (fm.ascent - fm.descent) / 2, text: opt.label, font, color: textColor, width: env.measurer.measure(opt.label, font) });
  });
}

/** A chart element without data to plot (charts/ draws the others): a framed area in the theme's colours. */
function chartItems(el: ElementNode, colors: ColorContext, out: DisplayItem[]): void {
  const box = boxOf(el);
  out.push({ kind: 'path', d: new PathBuilder().polygon([[el.x, el.y], [el.x + el.w, el.y], [el.x + el.w, el.y + el.h], [el.x, el.y + el.h]]).cmds, box, fill: { kind: 'solid', color: resolveColor({ scheme: 'bg1' }, colors).hex, alpha: 1 } });
  const bars = 4;
  const gap = el.w / (bars * 2 + 1);
  for (let i = 0; i < bars; i++) {
    const h = el.h * (0.3 + 0.15 * ((i * 7) % 4));
    const x = el.x + gap * (1 + i * 2);
    out.push({ kind: 'path', d: new PathBuilder().polygon([[x, el.y + el.h - h], [x + gap, el.y + el.h - h], [x + gap, el.y + el.h], [x, el.y + el.h]]).cmds, box, fill: { kind: 'solid', color: resolveColor({ scheme: `accent${(i % 6) + 1}` as 'accent1' }, colors).hex, alpha: 1 } });
  }
}

export { pollItems as pollDisplayItems };

/** Placeholder types that hold text (others hold a picture, table, chart or media until filled). */
export const TEXT_PLACEHOLDERS: ReadonlySet<PlaceholderType> = new Set(['title', 'ctrTitle', 'subTitle', 'body', 'obj', 'dt', 'ftr', 'sldNum', 'hdr']);
