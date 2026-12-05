/**
 * What "insert" makes: new shapes, text boxes, lines, pictures, video, polls
 * and tables, as the element fields the engine's `insertElements` takes.
 */

import { PARA, type Content } from '@weldsuite/docs-engine';
import type { NewElement, PlaceholderType, Poll } from '@weldsuite/slides-engine';

/** The shapes in the Insert menu, grouped as PowerPoint groups them. */
export const SHAPE_GROUPS: { key: 'basic' | 'arrows' | 'callouts' | 'stars' | 'flow'; shapes: string[] }[] = [
  { key: 'basic', shapes: ['rect', 'roundRect', 'ellipse', 'triangle', 'rtTriangle', 'diamond', 'parallelogram', 'trapezoid', 'pentagon', 'hexagon', 'octagon', 'plus', 'heart', 'cloud', 'sun', 'moon', 'smileyFace', 'lightningBolt', 'cube', 'can', 'frame', 'donut'] },
  { key: 'arrows', shapes: ['rightArrow', 'leftArrow', 'upArrow', 'downArrow', 'leftRightArrow', 'upDownArrow', 'bentArrow', 'uturnArrow', 'circularArrow', 'chevron', 'homePlate', 'curvedRightArrow'] },
  { key: 'callouts', shapes: ['wedgeRectCallout', 'wedgeRoundRectCallout', 'wedgeEllipseCallout', 'cloudCallout', 'borderCallout1', 'accentCallout1'] },
  { key: 'stars', shapes: ['star4', 'star5', 'star6', 'star8', 'star10', 'star12', 'star24', 'ribbon', 'wave'] },
  { key: 'flow', shapes: ['flowChartProcess', 'flowChartDecision', 'flowChartTerminator', 'flowChartDocument', 'flowChartInputOutput', 'flowChartPredefinedProcess'] },
];

export type LineKind = 'line' | 'arrow' | 'elbow' | 'curve';

export interface InsertBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Centre a box of this size on the slide. */
export function centered(slide: { width: number; height: number }, w: number, h: number): InsertBox {
  return { x: Math.round((slide.width - w) / 2), y: Math.round((slide.height - h) / 2), w, h };
}

/** A filled shape in the theme's first accent colour, its text centred in white. */
export function newShape(geometry: string, box: InsertBox): NewElement {
  return {
    type: 'shape',
    ...box,
    geometry,
    fill: { type: 'solid', color: { scheme: 'accent1' } },
    line: { fill: { type: 'solid', color: { scheme: 'accent1', shade: 0.5 } }, width: 1 },
    anchor: 'middle',
    anchorCenter: false,
    wrap: true,
    levels: [{ color: { scheme: 'lt1' }, para: { align: 'center' }, bullet: { type: 'none' } }],
  };
}

/** A text box: no fill or line, text from the top, growing to fit what is typed. */
export function newTextBox(box: InsertBox): NewElement {
  return {
    type: 'shape',
    ...box,
    geometry: 'rect',
    textBox: true,
    wrap: true,
    autofit: 'resize',
    levels: [{ bullet: { type: 'none' } }],
  };
}

/** A line or arrow from one corner of the box to the other. */
export function newLine(kind: LineKind, box: InsertBox): NewElement {
  const geometry = { line: 'line', arrow: 'straightConnector1', elbow: 'bentConnector3', curve: 'curvedConnector3' }[kind];
  return {
    type: 'connector',
    ...box,
    geometry,
    start: { x: box.x, y: box.y },
    end: { x: box.x + box.w, y: box.y + box.h },
    line: {
      fill: { type: 'solid', color: { scheme: 'tx1' } },
      width: 2,
      ...(kind === 'line' ? {} : { tail: { type: 'triangle' as const } }),
    },
  };
}

/** A picture of its own proportions, at most `max` points on its longer side. */
export function newPicture(src: string, natural: { w: number; h: number }, slide: { width: number; height: number }, alt?: string): NewElement {
  const scale = Math.min(1, (slide.width * 0.7) / Math.max(1, natural.w), (slide.height * 0.7) / Math.max(1, natural.h));
  const w = Math.max(8, Math.round(natural.w * scale));
  const h = Math.max(8, Math.round(natural.h * scale));
  return { type: 'picture', ...centered(slide, w, h), src, ...(alt ? { alt } : {}) };
}

export function newMedia(src: string, kind: 'video' | 'audio', slide: { width: number; height: number }, alt?: string): NewElement {
  const size = kind === 'video' ? { w: 480, h: 270 } : { w: 64, h: 64 };
  return { type: 'media', ...centered(slide, size.w, size.h), media: { kind, src }, ...(alt ? { alt } : {}) };
}

export function newPoll(poll: Poll, slide: { width: number; height: number }): NewElement {
  return { type: 'poll', ...centered(slide, 600, 340), poll, name: poll.question };
}

/** A table is made empty and filled with `insertTable` once it exists (the table lives in the element's text). */
export function newTableFrame(rows: number, cols: number, slide: { width: number; height: number }): NewElement {
  const w = Math.min(slide.width - 120, cols * 140);
  const h = Math.min(slide.height - 120, rows * 40);
  return { type: 'table', ...centered(slide, w, h) };
}

/** Content of one paragraph of plain text. */
export function plainContent(text: string): Content {
  return { text: text + PARA };
}

/** The domains a pasted video link may point at, with the address their player embeds. */
export function onlineVideo(url: string): { src: string; provider: 'youtube' | 'vimeo' } | null {
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^www\./, '');
  if (host === 'youtu.be' && /^\/[\w-]{6,}$/.test(u.pathname)) return { src: `https://www.youtube.com/watch?v=${u.pathname.slice(1)}`, provider: 'youtube' };
  if ((host === 'youtube.com' || host === 'm.youtube.com') && u.pathname === '/watch' && /^[\w-]{6,}$/.test(u.searchParams.get('v') ?? '')) return { src: `https://www.youtube.com/watch?v=${u.searchParams.get('v')}`, provider: 'youtube' };
  if (host === 'vimeo.com' && /^\/\d+$/.test(u.pathname)) return { src: `https://vimeo.com${u.pathname}`, provider: 'vimeo' };
  return null;
}

/** A placeholder of `type` for a layout or master, with the next free `idx` among `taken` of that type. */
export function newPlaceholder(type: PlaceholderType, box: InsertBox, taken: readonly { type: PlaceholderType; idx?: number }[]): NewElement {
  const used = taken.filter((p) => p.type === type).map((p) => p.idx ?? 0);
  const idx = used.length ? Math.max(...used) + 1 : 0;
  return { type: 'shape', ...box, textBox: true, wrap: true, placeholder: idx ? { type, idx } : { type } };
}
