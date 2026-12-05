/**
 * Lays out the text of a shape or a table cell with docs-engine's paragraph
 * layout. Each paragraph's outline level is its style id (`normal`, `lvl2`…
 * `lvl9`), and the named styles come from the element's own level styles
 * (resolve/inherit.ts), so the same story looks different in a title and in
 * a body placeholder, as in PowerPoint. Bullets and numbers come from the
 * level's bullet; autofit shrinks the font and line spacing until the text
 * fits; the block is anchored top, middle or bottom in the box, in columns.
 */

import {
  PARA,
  RunStyles,
  formatNumber,
  layoutParagraph,
  type DocModel,
  type ListLevel,
  type Marker,
  type ParaProps,
  type ParagraphLayout,
  type RunStyle,
  type Story,
  type TextMeasurer,
} from '@weldsuite/docs-engine';
import type { Presentation } from '../model/presentation';
import { textStoryId } from '../model/presentation';
import type { AutoNumFormat, Bullet, ElementNode, LevelStyle, ThemeNode } from '../model/types';
import { resolveColor, type ColorContext } from '../resolve/color';
import { colorContext, effectiveLook, levelNamedStyles, levelOfStyle, levelStyles, ownerChain, themeFont, type EffectiveLook } from '../resolve/inherit';
import { textRect } from '../geometry/presets';

export interface PlacedParagraph {
  /** Story positions of the first character and of the paragraph mark. */
  start: number;
  end: number;
  level: number;
  layout: ParagraphLayout;
  /** Top-left of the paragraph box in the element's box. */
  x: number;
  y: number;
  column: number;
}

export interface TextBoxLayout {
  story: string;
  /** The text area in the element's box (geometry text rectangle minus insets). */
  area: { x: number; y: number; w: number; h: number };
  paragraphs: PlacedParagraph[];
  /** Height of the text block (the tallest column). */
  height: number;
  /** Font scale and line spacing reduction autofit applied (1 and 0 when none). */
  fontScale: number;
  lineReduction: number;
  /** The text is taller than the area even after autofit. */
  overflow: boolean;
  /** Vertical text: draw rotated by this many degrees around the area's centre. */
  rotate: 0 | 90 | 270;
  empty: boolean;
}

export interface TextEnv {
  measurer: TextMeasurer;
  /** Text of fields: slide number, date. */
  slideNumber?: number;
}

/** What a paragraph style id and a level style give a story's text: colours, theme fonts, autofit scale. */
export interface TextStyleKit {
  source: { styles: Record<string, import('@weldsuite/docs-engine').NamedStyle> };
  styles: RunStyles;
  levels: LevelStyle[];
  colors: ColorContext;
  theme: ThemeNode | undefined;
}

const UNSCALED: Readonly<{ font: number; line: number }> = { font: 1, line: 0 };

export function textStyleKit(doc: DocModel, levels: LevelStyle[], colors: ColorContext, theme: ThemeNode | undefined, scale: Readonly<{ font: number; line: number }> = UNSCALED): TextStyleKit {
  const source = { styles: levelNamedStyles(levels, colors, theme, scale) };
  // Theme fonts and the autofit scale apply to every run, direct formatting included.
  const finish = (style: RunStyle): RunStyle => {
    const family = themeFont(style.font.family, theme) ?? style.font.family;
    if (family === style.font.family && scale.font === 1) return style;
    const out: RunStyle = { ...style, font: { ...style.font, family, size: style.font.size * scale.font } };
    if (style.baselineShift) out.baselineShift = style.baselineShift * scale.font;
    return out;
  };
  return { source, styles: new RunStyles(doc, source, finish), levels, colors, theme };
}

const AUTO_NUM: Record<AutoNumFormat, [ListLevel['format'], string]> = {
  arabicPeriod: ['decimal', '%.'],
  arabicParenR: ['decimal', '%)'],
  arabicParenBoth: ['decimal', '(%)'],
  arabicPlain: ['decimal', '%'],
  alphaLcPeriod: ['lowerAlpha', '%.'],
  alphaUcPeriod: ['upperAlpha', '%.'],
  alphaLcParenR: ['lowerAlpha', '%)'],
  alphaUcParenR: ['upperAlpha', '%)'],
  romanLcPeriod: ['lowerRoman', '%.'],
  romanUcPeriod: ['upperRoman', '%.'],
};

function markerFor(bullet: Bullet | undefined, level: LevelStyle, count: number, kit: TextStyleKit): Marker | null {
  if (!bullet || bullet.type === 'none') return null;
  let text: string;
  if (bullet.type === 'autoNum') {
    const [format, template] = AUTO_NUM[bullet.format ?? 'arabicPeriod'] ?? AUTO_NUM.arabicPeriod;
    const number = formatNumber(count + (bullet.startAt ?? 1) - 1, format);
    text = template.replaceAll('%', () => number);
  } else text = bullet.char || '•';
  const indent = level.para?.indentLeft ?? 0;
  const hanging = Math.max(0, -(level.para?.indentFirst ?? 0));
  const size = (level.text?.size ?? 18) * (bullet.size ?? 1);
  const style: ListLevel['style'] = { size };
  const font = themeFont(bullet.font, kit.theme);
  if (font) style.font = font;
  const color = bullet.color ?? level.color;
  if (color) style.color = resolveColor(color, kit.colors).hex;
  return { text, level: { format: bullet.type === 'autoNum' ? 'decimal' : 'bullet', text, indent, hanging, style } };
}

interface StoryLayoutOptions {
  doc: DocModel;
  story: Story;
  width: number;
  kit: TextStyleKit;
  env: TextEnv;
}

/** Paragraphs of a story laid out one under the other at `width`; y from the first paragraph's top. */
export function layoutStoryParagraphs(opts: StoryLayoutOptions): { paragraphs: Omit<PlacedParagraph, 'x' | 'column'>[]; height: number } {
  const { doc, story, width, kit, env } = opts;
  const ctx = {
    doc,
    styleSource: kit.source,
    measurer: env.measurer,
    styles: kit.styles,
    tabInterval: 72,
    footnoteNumber: () => 0,
    layoutTable: () => null,
  };
  const out: Omit<PlacedParagraph, 'x' | 'column'>[] = [];
  const counters: number[] = [];
  let y = 0;
  let start = 0;
  let first = true;
  while (start < story.length) {
    const end = story.indexOf(PARA, start);
    if (end < 0) break;
    const props = (story.attrAt(end) as ParaProps | undefined) ?? {};
    const level = Math.min(8, levelOfStyle(props.style));
    const levelStyle = kit.levels[level] ?? {};
    const bullet = levelStyle.bullet;
    counters.length = level + 1;
    let marker: Marker | null = null;
    if (end > start && bullet && bullet.type !== 'none') {
      counters[level] = bullet.type === 'autoNum' ? (counters[level] ?? 0) + 1 : 0;
      marker = markerFor(bullet, levelStyle, counters[level] ?? 1, kit);
    } else counters[level] = 0;
    const layout = layoutParagraph(ctx, story, start, end, width, marker);
    // PowerPoint leaves out the space before the first paragraph.
    if (!first) y += layout.spaceBefore;
    out.push({ start, end, level, layout, y });
    y += layout.height + layout.spaceAfter;
    first = false;
    start = end + 1;
  }
  const last = out[out.length - 1];
  return { paragraphs: out, height: last ? last.y + last.layout.height : 0 };
}

const SHRINK_STEPS: [number, number][] = [
  [1, 0.1],
  [1, 0.2],
  [0.9, 0.2],
  [0.8, 0.2],
  [0.7, 0.2],
  [0.62, 0.2],
  [0.55, 0.2],
  [0.48, 0.2],
  [0.4, 0.2],
  [0.33, 0.2],
  [0.25, 0.2],
];

/** The text area of an element: its geometry's text rectangle, less the insets. */
export function textArea(el: Pick<ElementNode, 'w' | 'h' | 'geometry'>, look: Pick<EffectiveLook, 'insets'>): { x: number; y: number; w: number; h: number } {
  const r = textRect(el.geometry, el.w, el.h);
  const [l, t, rr, b] = look.insets;
  return { x: r.x + l, y: r.y + t, w: Math.max(1, r.w - l - rr), h: Math.max(1, r.h - t - b) };
}

/** Lays out an element's text, or returns null when it has none. */
export function layoutTextBox(p: Presentation, el: ElementNode, env: TextEnv): TextBoxLayout | null {
  const storyId = textStoryId(el.id);
  const story = p.text.story(storyId);
  if (!story || el.type !== 'shape') return null;
  const look = effectiveLook(p, el);
  const box = textArea(el, look);
  const vertical = look.direction === 'vert' || look.direction === 'vert270';
  const area = vertical ? { x: box.x + (box.w - box.h) / 2, y: box.y + (box.h - box.w) / 2, w: box.h, h: box.w } : box;
  const colors = colorContext(p, el.owner);
  const theme = ownerChain(p, el.owner).theme;
  const levels = levelStyles(p, el);
  const columns = look.columns;
  const colWidth = Math.max(1, (area.w - look.columnGap * (columns - 1)) / columns);
  const width = look.wrap ? colWidth : 100000;

  const attempt = (font: number, line: number) => {
    const kit = textStyleKit(p.text, levels, colors, theme, { font, line });
    const { paragraphs } = layoutStoryParagraphs({ doc: p.text, story, width, kit, env });
    // Flow whole paragraphs into columns.
    const placed: PlacedParagraph[] = [];
    let column = 0;
    let offset = 0;
    let tallest = 0;
    for (const para of paragraphs) {
      let y = para.y - offset;
      if (columns > 1 && column < columns - 1 && y + para.layout.height > area.h && y > 0) {
        column++;
        offset = para.y;
        y = 0;
      }
      placed.push({ ...para, y, x: column * (colWidth + look.columnGap), column });
      tallest = Math.max(tallest, y + para.layout.height);
    }
    return { placed, height: tallest };
  };

  let fontScale = 1;
  let lineReduction = 0;
  let result = attempt(1, 0);
  if (look.autofit === 'shrink' && result.height > area.h) {
    for (const [font, line] of SHRINK_STEPS) {
      fontScale = font;
      lineReduction = line;
      result = attempt(font, line);
      if (result.height <= area.h) break;
    }
  }
  const empty = story.length <= 1;
  let dy = 0;
  if (look.anchor === 'middle') dy = (area.h - result.height) / 2;
  else if (look.anchor === 'bottom') dy = area.h - result.height;
  let dx = 0;
  if (look.anchorCenter && columns === 1) {
    const widest = Math.max(0, ...result.placed.flatMap((pp) => pp.layout.blocks.flatMap((b) => (b.kind === 'lines' ? b.lines.map((l) => l.x + l.width) : []))));
    dx = Math.max(0, (area.w - widest) / 2);
  }
  for (const para of result.placed) {
    para.x += area.x + dx;
    para.y += area.y + dy;
  }
  return {
    story: storyId,
    area,
    paragraphs: result.placed,
    height: result.height,
    fontScale,
    lineReduction,
    overflow: result.height > area.h + 0.5,
    rotate: look.direction === 'vert' ? 90 : look.direction === 'vert270' ? 270 : 0,
    empty,
  };
}

/** Story position under a point in the element's box (for clicks and caret placement), or null. */
export function positionAt(layout: TextBoxLayout, x: number, y: number, measure: (text: string, run: import('@weldsuite/docs-engine').RunLayout) => number): number | null {
  let best: { pos: number; dist: number } | null = null;
  for (const para of layout.paragraphs) {
    let top = para.y;
    for (const block of para.layout.blocks) {
      if (block.kind !== 'lines') continue;
      for (const line of block.lines) {
        const bottom = top + line.height;
        const dist = y < top ? top - y : y > bottom ? y - bottom : 0;
        if (!best || dist < best.dist) {
          const lineX = para.x + line.x;
          let pos = para.start + line.start;
          for (const run of line.runs) {
            if (run.kind === 'mark' || run.kind === 'break') continue;
            const rx = lineX + run.x;
            if (x >= rx + run.width) {
              pos = para.start + run.end;
              continue;
            }
            if (x > rx && run.kind === 'text' && run.text) {
              // Nearest character boundary inside the run.
              let lo = 0;
              for (let i = 1; i <= run.text.length; i++) {
                const w = measure(run.text.slice(0, i), run);
                if (rx + w - (w - measure(run.text.slice(0, i - 1), run)) / 2 > x) break;
                lo = i;
              }
              pos = para.start + run.start + lo;
            } else pos = para.start + run.start;
            break;
          }
          best = { pos: Math.min(pos, para.end), dist };
        }
        top = bottom;
      }
    }
  }
  return best?.pos ?? null;
}
