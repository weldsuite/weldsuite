/**
 * What an element looks like, as a flat list of draw items: paths, text
 * runs and images, in board units. The canvas renderer, the SVG writer and
 * the PDF writer all draw from this list, so an export looks like the board.
 *
 * Live data that is not on the board (people's names, a record's title, an
 * image's address) comes in through `DisplayOptions` resolvers.
 */

import type { FontSpec, TextMeasurer } from '@weldsuite/docs-engine';
import { penPoints } from '../geometry/bounds';
import { capPath, connectorGeometry } from '../geometry/connectors';
import { placePath, roundedRectPath, smoothPath, type PathCmd } from '../geometry/path';
import { shapeOutline, textBox } from '../geometry/shapes';
import type { Board } from '../model/board';
import { DEFAULT_FONT, DEFAULT_FONT_SIZE, DEFAULT_STROKE, DEFAULT_TEXT } from '../model/defaults';
import { plain } from '../model/text';
import type { BoardElement, LiveKind, Marks, RecordRef, RichText } from '../model/types';
import { fitText, layoutText, verticalOffset, wholeWordSize, type LaidLine, type LaidRun, type TextLayout, type TextStyle } from '../text/layout';

export type DisplayItem =
  | {
      kind: 'path';
      cmds: PathCmd[];
      fill?: string;
      stroke?: string;
      width?: number;
      dash?: number[];
      opacity?: number;
      shadow?: boolean;
      round?: boolean;
    }
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      font: FontSpec;
      color: string;
      width: number;
      underline?: boolean;
      strike?: boolean;
      highlight?: { color: string; h: number };
      link?: string;
    }
  | { kind: 'image'; x: number; y: number; w: number; h: number; src: string; crop?: { x: number; y: number; w: number; h: number } | null; radius?: number }
  | { kind: 'group'; rotate: { cx: number; cy: number; angle: number } | null; clip?: PathCmd[]; opacity?: number; items: DisplayItem[] };

export interface RecordView {
  title: string;
  subtitle?: string;
  status?: string;
  color?: string;
  kindLabel?: string;
}

export interface DisplayOptions {
  measurer: TextMeasurer;
  /** A person's display name by user id. */
  name?: (userId: string) => string | null;
  /** A WeldSuite record's current title and status. */
  record?: (ref: RecordRef) => RecordView | null;
  /** What a kind of live data is called, in the reader's language. */
  liveLabel?: (kind: LiveKind) => string;
  /** The address to load an image from (resolves `drive:` sources). */
  imageSrc?: (src: string) => string | null;
  /** Show who wrote each sticky. */
  showAuthors?: boolean;
  /** Text shown in an empty sticky or shape while editing it is off (placeholders are the editor's business). */
  emptyText?: string;
}

function rectItem(x: number, y: number, w: number, h: number, r: number, fill?: string, stroke?: string, width?: number, shadow?: boolean): DisplayItem {
  return { kind: 'path', cmds: roundedRectPath(x, y, w, h, r), fill, stroke, width, shadow };
}

function textStyle(el: BoardElement, fallbackSize: number, align?: TextStyle['align']): TextStyle {
  return {
    fontFamily: el.fontFamily ?? DEFAULT_FONT,
    fontSize: el.fontSize ?? fallbackSize,
    color: el.textColor ?? DEFAULT_TEXT,
    align: align ?? el.textAlign ?? 'left',
  };
}

/** A run's colour: its own, link blue for links and mentions, else the text's. */
function runColor(marks: Marks, color: string): string {
  return marks.c ?? (marks.a || marks.m ? '#2563eb' : color);
}

/** The draw item for one run of a line, placed at (x, y). */
function runItem(run: LaidRun, line: LaidLine, x: number, y: number, color: string): DisplayItem {
  const item: DisplayItem = {
    kind: 'text',
    x: x + line.x + run.x,
    y: y + line.baseline,
    text: run.text,
    font: run.font,
    color: runColor(run.marks, color),
    width: run.width,
  };
  if (run.marks.u || run.marks.a) item.underline = true;
  if (run.marks.s) item.strike = true;
  if (run.marks.h) item.highlight = { color: run.marks.h, h: line.height };
  if (run.marks.a) item.link = run.marks.a;
  return item;
}

/** Draw items for a laid-out text, placed at (x, y). */
export function textItems(layout: TextLayout, x: number, y: number, color: string): DisplayItem[] {
  const out: DisplayItem[] = [];
  for (const line of layout.lines) {
    for (const run of line.runs) {
      if (run.text) out.push(runItem(run, line, x, y, color));
    }
  }
  return out;
}

/**
 * Lays out an element's text for its text box (the same layout the editor
 * edits). A sticky's text is at most its size and shrinks to fit. Pass
 * `showAuthors` as the board shows it: a sticky keeps room for its author's
 * name then.
 */
export function elementTextLayout(el: BoardElement, options: Pick<DisplayOptions, 'measurer' | 'showAuthors'>): { layout: TextLayout; x: number; y: number; style: TextStyle } | null {
  const box = elementTextBox(el, options.showAuthors);
  if (!box) return null;
  const text = el.text ?? plain();
  const style = textStyle(el, el.type === 'sticky' ? 22 : DEFAULT_FONT_SIZE, el.type === 'sticky' ? (el.textAlign ?? 'center') : undefined);
  const layout =
    el.autoFit || el.type === 'sticky'
      ? fitText(text, style, box.w, box.h, options.measurer)
      : layoutText(text, style, box.w, options.measurer);
  const vAlign = el.vAlign ?? (el.type === 'shape' || el.type === 'sticky' ? 'middle' : 'top');
  return { layout, x: box.x, y: box.y + verticalOffset(layout, box.h, vAlign), style };
}

/**
 * How tall a sticky must be for its whole text at `fontSize` without
 * shrinking it, and never less than it is now: picking a size grows the
 * sticky rather than leaving the text squeezed.
 */
export function stickyHeightFor(el: BoardElement, fontSize: number, options: Pick<DisplayOptions, 'measurer' | 'showAuthors'>): number {
  const box = elementTextBox(el, options.showAuthors);
  if (!box || !el.text?.text) return el.h;
  const style = textStyle({ ...el, fontSize }, fontSize, el.textAlign ?? 'center');
  // A word too wide for the sticky at that size shrinks the text anyway: grow only for the size it gets.
  const size = wholeWordSize(el.text, style, box.w, options.measurer);
  const layout = layoutText(el.text, style, box.w, options.measurer, size);
  return Math.max(el.h, Math.ceil(layout.height + (el.h - box.h)));
}

/**
 * The height a text box should have for its text: as tall as its lines, so
 * the box (and the selection round it) follows the text as lines come and
 * go. A box aligned to the middle or bottom keeps any room it was given and
 * only grows. Null for anything but a text box: stickies and shapes keep
 * their size, and so does text that fits itself to its box.
 */
export function fittedTextHeight(el: BoardElement, options: Pick<DisplayOptions, 'measurer' | 'showAuthors'>): number | null {
  if (el.type !== 'text' || el.autoFit) return null;
  const laid = elementTextLayout(el, options);
  if (!laid) return null;
  const needed = Math.ceil(laid.layout.height);
  return (el.vAlign ?? 'top') === 'top' ? needed : Math.max(el.h, needed);
}

/** Room under a sticky's text for its author's name, while names are shown. */
export const STICKY_AUTHOR_SPACE = 14;

/** The box text goes in, in board units (unrotated); a sticky keeps room for its author's name when names are shown. */
export function elementTextBox(el: BoardElement, showAuthors = false): { x: number; y: number; w: number; h: number } | null {
  switch (el.type) {
    case 'sticky': {
      const pad = Math.max(10, el.w * 0.08);
      return { x: el.x + pad, y: el.y + pad, w: el.w - pad * 2, h: el.h - pad * 2 - (showAuthors && el.createdBy ? STICKY_AUTHOR_SPACE : 0) };
    }
    case 'shape': {
      const b = textBox(el.shape, el.w, el.h);
      return { x: el.x + b.x, y: el.y + b.y, w: b.w, h: b.h };
    }
    case 'text':
      return { x: el.x, y: el.y, w: el.w, h: el.h };
    case 'card':
      return { x: el.x + 16, y: el.y + 12, w: el.w - 32, h: Math.min(44, el.h - 24) };
    default:
      return null;
  }
}

export function elementDisplay(board: Board, el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const items = rawDisplay(board, el, options);
  const needsGroup = (el.rotation && el.type !== 'connector' && el.type !== 'pen') || (el.opacity !== undefined && el.opacity < 1);
  if (!needsGroup) return items;
  return [
    {
      kind: 'group',
      rotate: el.rotation && el.type !== 'connector' && el.type !== 'pen' ? { cx: el.x + el.w / 2, cy: el.y + el.h / 2, angle: el.rotation } : null,
      ...(el.opacity !== undefined && el.opacity < 1 ? { opacity: el.opacity } : {}),
      items,
    },
  ];
}

function rawDisplay(board: Board, el: BoardElement, options: DisplayOptions): DisplayItem[] {
  switch (el.type) {
    case 'sticky':
      return stickyDisplay(el, options);
    case 'shape':
      return shapeDisplay(el, options);
    case 'text':
      return textDisplay(el, options);
    case 'connector':
      return connectorDisplay(board, el, options);
    case 'pen':
      return penDisplay(el);
    case 'image':
      return imageDisplay(el, options);
    case 'file':
      return fileDisplay(el, options);
    case 'frame':
      return frameDisplay(el, options);
    case 'group':
      return [];
    case 'card':
      return cardDisplay(el, options);
    case 'record':
      return recordDisplay(el, options);
    case 'live':
      return liveDisplay(el, options);
    case 'link':
      return cardLike(el, options, el.title || el.link || 'Link', [el.siteName, el.description].filter(Boolean).join(' · '), '#0ea5e9');
    case 'comment':
      return commentDisplay(el);
  }
}

function textDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const t = elementTextLayout(el, options);
  const out: DisplayItem[] = [];
  if (el.fill && el.fill !== 'transparent') out.push(rectItem(el.x, el.y, el.w, el.h, 4, el.fill));
  if (t) out.push(...textItems(t.layout, t.x, t.y, t.style.color));
  return out;
}

function penDisplay(el: BoardElement): DisplayItem[] {
  const pts = penPoints(el);
  const highlighter = el.pen === 'highlighter';
  return [
    {
      kind: 'path',
      cmds: smoothPath(pts),
      stroke: el.stroke ?? (highlighter ? '#fde047' : DEFAULT_STROKE),
      width: el.strokeWidth ?? (highlighter ? 16 : 3),
      opacity: highlighter ? 0.45 : undefined,
      round: true,
    },
  ];
}

/** The address an image loads from, or null when it has none. */
function imageSource(el: BoardElement, options: DisplayOptions): string | null {
  if (!el.src) return null;
  return options.imageSrc ? options.imageSrc(el.src) : el.src;
}

function imageDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const src = imageSource(el, options);
  const out: DisplayItem[] = [];
  if (src) out.push({ kind: 'image', x: el.x, y: el.y, w: el.w, h: el.h, src, crop: el.crop ?? null, radius: el.radius });
  else out.push(rectItem(el.x, el.y, el.w, el.h, el.radius ?? 0, '#f3f4f6', '#d1d5db', 1));
  if (el.stroke && el.strokeWidth) out.push(rectItem(el.x, el.y, el.w, el.h, el.radius ?? 0, undefined, el.stroke, el.strokeWidth));
  return out;
}

function fileDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  return cardLike(el, options, el.fileName ?? 'File', [el.mime, el.size ? formatSize(el.size) : undefined].filter(Boolean).join(' · '), '#64748b');
}

function recordDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const view = el.record ? options.record?.(el.record) : null;
  const title = view?.title ?? (el.record ? `${el.record.kind}` : 'Record');
  const subtitle = [view?.kindLabel ?? el.record?.kind, view?.subtitle, view?.status].filter(Boolean).join(' · ');
  return cardLike(el, options, title, subtitle, view?.color ?? '#6366f1');
}

const LIVE_LABELS: Record<LiveKind, string> = { crmList: 'CRM list', panelChart: 'WeldPanel chart', liveTable: 'Live table' };

/**
 * Where live data goes: an empty panel that says what kind it is. The data
 * itself is only ever drawn by the editor, with the viewer's own access, so a
 * thumbnail or an export made for someone else never holds any.
 */
function liveDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const kind = el.live?.type ?? 'liveTable';
  const label = options.liveLabel?.(kind) ?? LIVE_LABELS[kind];
  const out: DisplayItem[] = [rectItem(el.x, el.y, el.w, el.h, 8, '#ffffff', '#d1d5db', 1, true)];
  const style: TextStyle = { fontFamily: DEFAULT_FONT, fontSize: 14, color: '#6b7280', align: 'center' };
  const layout = layoutText(plain(label), style, Math.max(1, el.w - 24), options.measurer);
  if (layout.height <= el.h) out.push(...textItems(layout, el.x + 12, el.y + (el.h - layout.height) / 2, style.color));
  return out;
}

/** The sticky's text colour at three quarters, for the author's name under the text. */
function authorColor(text: string | undefined): string {
  return text && /^#[0-9a-f]{6}$/i.test(text) ? `${text}bf` : 'rgba(17, 24, 39, 0.75)';
}

function stickyDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const out: DisplayItem[] = [rectItem(el.x, el.y, el.w, el.h, 2, el.fill ?? '#fff9b1', undefined, undefined, true)];
  const t = elementTextLayout(el, options);
  if (t) out.push(...textItems(t.layout, t.x, t.y, t.style.color));
  if (options.showAuthors && el.createdBy) {
    const name = options.name?.(el.createdBy);
    if (name) {
      // In the sticky's own text colour, a little lighter: readable on every sticky colour (a fixed grey
      // was not on orange or the darker ones), and large enough to read at a normal zoom.
      const size = Math.max(11, el.w * 0.06);
      const font = { family: DEFAULT_FONT, size, bold: false, italic: false };
      const color = authorColor(t?.style.color);
      out.push({ kind: 'text', x: el.x + el.w * 0.06, y: el.y + el.h - el.w * 0.05, text: name, font, color, width: options.measurer.measure(name, font) });
    }
  }
  return out;
}

function shapeDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const outline = placePath(shapeOutline(el.shape ?? 'rectangle', el.w, el.h, el.radius ?? 0), el.x, el.y, el.w, el.h);
  const out: DisplayItem[] = [
    {
      kind: 'path',
      cmds: outline,
      fill: el.fill === 'transparent' ? undefined : el.fill,
      stroke: el.stroke === 'transparent' ? undefined : (el.stroke ?? DEFAULT_STROKE),
      width: el.strokeWidth ?? 2,
      dash: dashFor(el),
    },
  ];
  const t = elementTextLayout(el, options);
  if (t) out.push(...textItems(t.layout, t.x, t.y, t.style.color));
  return out;
}

function dashFor(el: BoardElement): number[] | undefined {
  const w = el.strokeWidth ?? 2;
  if (el.strokeStyle === 'dashed') return [w * 4, w * 3];
  if (el.strokeStyle === 'dotted') return [w, w * 2];
  return undefined;
}

function connectorDisplay(board: Board, el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const g = connectorGeometry(board, el);
  const stroke = el.stroke ?? DEFAULT_STROKE;
  const width = el.strokeWidth ?? 2;
  const out: DisplayItem[] = [{ kind: 'path', cmds: g.cmds, stroke, width, dash: dashFor(el), round: el.route !== 'elbow' }];
  const end = el.endCap ? capPath(el.endCap, g.end.p, g.endAngle, width) : null;
  const start = el.startCap ? capPath(el.startCap, g.start.p, g.startAngle, width) : null;
  for (const cap of [end, start]) {
    if (!cap) continue;
    out.push({ kind: 'path', cmds: cap.cmds, stroke, width, fill: cap.filled ? stroke : undefined, round: true });
  }
  if (el.text?.text) {
    const style: TextStyle = { fontFamily: el.fontFamily ?? DEFAULT_FONT, fontSize: el.fontSize ?? 14, color: el.textColor ?? DEFAULT_TEXT, align: 'center' };
    const layout = layoutText(el.text, style, 220, options.measurer);
    const w = layout.width + 12;
    const h = layout.height + 6;
    out.push(rectItem(g.label.x - w / 2, g.label.y - h / 2, w, h, 4, '#ffffff'));
    out.push(...textItems(layout, g.label.x - 110, g.label.y - layout.height / 2, style.color));
  }
  return out;
}

const FRAME_TITLE_SIZE = 14;

function frameDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const out: DisplayItem[] = [rectItem(el.x, el.y, el.w, el.h, el.radius ?? 0, el.fill ?? '#ffffff', el.stroke ?? '#d1d5db', 1)];
  const title = el.name || '';
  if (title) {
    const font = { family: DEFAULT_FONT, size: FRAME_TITLE_SIZE, bold: true, italic: false };
    out.push({ kind: 'text', x: el.x, y: el.y - 8, text: title, font, color: '#4b5563', width: options.measurer.measure(title, font) });
  }
  return out;
}

function cardDisplay(el: BoardElement, options: DisplayOptions): DisplayItem[] {
  const accent = el.stroke ?? '#3b82f6';
  const out: DisplayItem[] = [
    rectItem(el.x, el.y, el.w, el.h, el.radius ?? 8, el.fill ?? '#ffffff', '#e5e7eb', 1, true),
    { kind: 'path', cmds: roundedRectPath(el.x, el.y, 6, el.h, 3), fill: accent },
  ];
  const t = elementTextLayout({ ...el, fontSize: el.fontSize ?? 16, text: el.text ?? plain() }, options);
  if (t) {
    const bold = { ...t.layout, lines: t.layout.lines.map((l) => ({ ...l, runs: l.runs.map((r) => ({ ...r, font: { ...r.font, bold: true } })) })) };
    out.push(...textItems(bold, t.x, t.y, t.style.color));
  }
  const meta: string[] = [];
  if (el.assignee) meta.push(options.name?.(el.assignee) ?? '');
  if (el.due) meta.push(el.due);
  if (el.tags?.length) meta.push(el.tags.map((x) => `#${x}`).join(' '));
  if (el.description) {
    const style: TextStyle = { fontFamily: DEFAULT_FONT, fontSize: 13, color: '#4b5563', align: 'left' };
    const layout = layoutText(plain(el.description), style, el.w - 32, options.measurer);
    const maxLines = Math.max(0, Math.floor((el.h - 76) / (13 * 1.3)));
    const clipped = { ...layout, lines: layout.lines.slice(0, maxLines) };
    out.push(...textItems(clipped, el.x + 16, el.y + 56, style.color));
  }
  const metaText = meta.filter(Boolean).join('  ·  ');
  if (metaText) {
    const font = { family: DEFAULT_FONT, size: 12, bold: false, italic: false };
    out.push({ kind: 'text', x: el.x + 16, y: el.y + el.h - 12, text: metaText, font, color: '#6b7280', width: options.measurer.measure(metaText, font) });
  }
  return out;
}

function cardLike(el: BoardElement, options: DisplayOptions, title: string, subtitle: string, accent: string): DisplayItem[] {
  const out: DisplayItem[] = [
    rectItem(el.x, el.y, el.w, el.h, 8, el.fill ?? '#ffffff', '#e5e7eb', 1, true),
    { kind: 'path', cmds: roundedRectPath(el.x, el.y, 6, el.h, 3), fill: accent },
  ];
  const titleStyle: TextStyle = { fontFamily: DEFAULT_FONT, fontSize: 15, color: DEFAULT_TEXT, align: 'left' };
  const tl = layoutText({ text: title, marks: [[title.length, { b: true }]] } as RichText, titleStyle, el.w - 32, options.measurer);
  out.push(...textItems({ ...tl, lines: tl.lines.slice(0, 2) }, el.x + 16, el.y + 14, DEFAULT_TEXT));
  if (subtitle) {
    const style: TextStyle = { fontFamily: DEFAULT_FONT, fontSize: 12, color: '#6b7280', align: 'left' };
    const sl = layoutText(plain(subtitle), style, el.w - 32, options.measurer);
    out.push(...textItems({ ...sl, lines: sl.lines.slice(0, 2) }, el.x + 16, el.y + Math.min(el.h - 36, 14 + Math.min(2, tl.lines.length) * 20 + 6), '#6b7280'));
  }
  return out;
}

function commentDisplay(el: BoardElement): DisplayItem[] {
  const s = 28;
  const x = el.x;
  const y = el.y - s;
  const color = el.resolved ? '#9ca3af' : '#f59e0b';
  return [
    {
      kind: 'path',
      cmds: [
        ['M', x, y + s],
        ['L', x, y + s * 0.35],
        ['C', x, y + s * 0.15, x + s * 0.15, y, x + s * 0.35, y],
        ['L', x + s * 0.65, y],
        ['C', x + s * 0.85, y, x + s, y + s * 0.15, x + s, y + s * 0.35],
        ['L', x + s, y + s * 0.65],
        ['C', x + s, y + s * 0.85, x + s * 0.85, y + s, x + s * 0.65, y + s],
        ['Z'],
      ],
      fill: color,
      stroke: '#ffffff',
      width: 2,
      shadow: true,
    },
  ];
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** The whole board (or the elements given), in paint order. */
export function boardDisplay(board: Board, options: DisplayOptions, only?: ReadonlySet<string>): DisplayItem[] {
  const out: DisplayItem[] = [];
  for (const el of board.paintOrder()) {
    if (only && !only.has(el.id)) continue;
    out.push(...elementDisplay(board, el, options));
  }
  return out;
}
