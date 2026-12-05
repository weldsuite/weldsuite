/**
 * Paints a slide's display list into a PDF content stream: paths with solid,
 * gradient, picture and pattern fills, strokes, pictures with crop, text
 * runs (standard fonts, or embedded subsets), clipping, and opacity (element
 * opacity as a transparency group, so the parts of one element do not show
 * through each other). Shadows are left out: PDF has no blur.
 *
 * The display list is in slide points from the top left; the content stream
 * it paints into flips y. `ctm` maps slide points to page points (top left)
 * for the link annotations, which PDF keeps in page space.
 */

import type { PathCmd, Rect } from '@weldsuite/board-engine';
import {
  ContentStream,
  FIRST_CHAR,
  PdfGraphics,
  clipPath,
  dataUrlBytes,
  literal,
  num,
  parseColor,
  pathOps,
  readImage,
  standardFont,
  winAnsiCode,
  writeImage,
  type EmbeddedFont,
  type PdfWriter,
  type Rgb,
  type TextMeasurer,
} from '@weldsuite/docs-engine';
import { applyMatrix, multiply, type DisplayItem, type Matrix, type Paint, type StrokeSpec } from '../../display/display';
import type { PdfFonts } from './fonts';

/** Fetches a picture's bytes by its source (`drive:<id>`, an address); `data:` URLs are read without it. */
export type PdfImageSource = (src: string) => Promise<{ bytes: Uint8Array; mime?: string } | null>;

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

const PLACEHOLDER: Rgb = [0.898, 0.906, 0.922];
const BLACK: Rgb = [0, 0, 0];
const INVISIBLE = /^[\p{Cc}\p{Cf}]$/u;
const SAFE_LINK = /^(https?:|mailto:)/i;
/** Most tiles a tiled picture fill draws before it is stretched instead. */
const MAX_TILES = 2500;

/** The PDF `cm` matrix of a slide-space matrix, in a stream that flips y against `height`. */
export function pdfMatrix(m: Matrix, height: number): string {
  const [a, b, c, d, e, f] = m;
  return [a, -b, -c, d, c * height + e, height - d * height - f].map(num).join(' ');
}

function hex4(n: number): string {
  return n.toString(16).toUpperCase().padStart(4, '0');
}

interface Glyph {
  font: EmbeddedFont | null;
  /** WinAnsi byte, or four hex digits of a CID. */
  code: string;
  /** Advance, 1/1000 em. */
  width: number;
}

interface RunPart {
  code: string;
  adjust: number;
}

interface PageLink {
  rect: [number, number, number, number];
  action: string;
}

/** A solid colour standing in for a paint where only a solid will do (strokes). */
function solidOf(paint: Paint): { color: Rgb; alpha: number } | null {
  switch (paint.kind) {
    case 'solid': {
      const color = parseColor(paint.color);
      return color ? { color, alpha: paint.alpha } : null;
    }
    case 'linear':
    case 'radial': {
      const stop = paint.stops[0];
      const color = stop ? parseColor(stop.color) : null;
      return color && stop ? { color, alpha: stop.alpha } : null;
    }
    case 'pattern': {
      const color = parseColor(paint.fg);
      return color ? { color, alpha: 1 } : null;
    }
    case 'image':
      return { color: PLACEHOLDER, alpha: paint.alpha };
  }
}

/** The box a list of items covers, in their own coordinates; null when they draw nothing. */
function bounds(items: readonly DisplayItem[]): Rect | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x: number, y: number) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const item of items) {
    if (item.kind === 'path') {
      add(item.box.x, item.box.y);
      add(item.box.x + item.box.w, item.box.y + item.box.h);
    } else if (item.kind === 'image') {
      add(item.x, item.y);
      add(item.x + item.w, item.y + item.h);
    } else if (item.kind === 'text') {
      add(item.x, item.y - item.font.size * 0.8);
      add(item.x + item.width, item.y + item.font.size * 0.2);
    } else {
      const inner = bounds(item.items);
      if (!inner) continue;
      for (const [x, y] of [
        [inner.x, inner.y],
        [inner.x + inner.w, inner.y],
        [inner.x, inner.y + inner.h],
        [inner.x + inner.w, inner.y + inner.h],
      ] as const) {
        const p = applyMatrix(item.transform, x, y);
        add(p.x, p.y);
      }
    }
  }
  return x0 <= x1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

export class SlidePainter {
  readonly graphics: PdfGraphics;
  private readonly images = new Map<string, Promise<string | null>>();
  private readonly imageRefs = new Map<string, number>();
  private links: PageLink[] = [];
  private pageHeight = 0;
  /** What a link on the slide being drawn does (a PDF action), or null to leave it out. */
  linkAction: (link: string) => string | null = (link) => (SAFE_LINK.test(link) ? `<< /S /URI /URI ${literal(uriBytes(link))} >>` : null);

  constructor(
    private readonly pdf: PdfWriter,
    resources: number,
    private readonly fonts: PdfFonts,
    private readonly measurer: TextMeasurer,
    private readonly imageSource?: PdfImageSource,
  ) {
    this.graphics = new PdfGraphics(pdf, resources);
  }

  /** Starts collecting the link annotations of a page `height` points tall. */
  beginPage(height: number): void {
    this.pageHeight = height;
    this.links = [];
  }

  /** The page's link annotations, as dictionaries. */
  endPage(): string[] {
    return this.links.map((l) => `<< /Type /Annot /Subtype /Link /Rect [${l.rect.map(num).join(' ')}] /Border [0 0 0] /A ${l.action} >>`);
  }

  async draw(c: ContentStream, items: readonly DisplayItem[], ctm: Matrix = IDENTITY): Promise<void> {
    for (const item of items) {
      switch (item.kind) {
        case 'path':
          if (item.fill) await this.fill(c, item.d, item.fill, item.box, !!item.evenOdd);
          if (item.stroke) this.stroke(c, item.d, item.stroke);
          break;
        case 'image':
          await this.picture(c, item);
          break;
        case 'text':
          this.text(c, item);
          if (item.link) this.addLink(item.link, { x: item.x, y: item.y - item.font.size * 0.8, w: item.width, h: item.font.size }, ctm);
          break;
        case 'group':
          await this.group(c, item, ctm);
          break;
      }
    }
  }

  private async group(c: ContentStream, item: Extract<DisplayItem, { kind: 'group' }>, ctm: Matrix): Promise<void> {
    const inner = item.transform ? multiply(ctm, item.transform) : ctm;
    const body = async (cc: ContentStream) => {
      cc.op('q');
      if (item.transform) cc.op(`${pdfMatrix(item.transform, cc.pageHeight)} cm`);
      if (item.clip) clipPath(cc, item.clip);
      await this.draw(cc, item.items, inner);
      cc.op('Q');
    };
    if (item.opacity !== undefined && item.opacity < 0.999) await this.graphics.group(c, Math.max(0, item.opacity), body);
    else await body(c);
    if (item.link) {
      const box = bounds(item.items);
      if (box) this.addLink(item.link, box, inner);
    }
  }

  // ---------------------------------------------------------------- fills and strokes

  private async fill(c: ContentStream, d: PathCmd[], paint: Paint, box: Rect, evenOdd: boolean): Promise<void> {
    if (paint.kind === 'solid') {
      const color = parseColor(paint.color);
      if (!color || paint.alpha <= 0) return;
      c.op('q');
      if (paint.alpha < 0.999) c.op(`/${this.graphics.alpha(paint.alpha, 1)} gs`);
      c.fillColor(color);
      pathOps(c, d);
      c.op(evenOdd ? 'f*' : 'f');
      c.op('Q');
      return;
    }
    c.op('q');
    clipPath(c, d, evenOdd);
    switch (paint.kind) {
      case 'linear': {
        const a = (paint.angle * Math.PI) / 180;
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        const len = (Math.abs(box.w * Math.cos(a)) + Math.abs(box.h * Math.sin(a))) / 2;
        await this.graphics.paintGradient(
          c,
          { kind: 'axial', x0: cx - Math.cos(a) * len, y0: cy - Math.sin(a) * len, x1: cx + Math.cos(a) * len, y1: cy + Math.sin(a) * len, stops: this.stops(paint.stops) },
          box,
        );
        break;
      }
      case 'radial':
        await this.graphics.paintGradient(c, { kind: 'radial', cx: box.x + box.w / 2, cy: box.y + box.h / 2, r: Math.hypot(box.w, box.h) / 2, stops: this.stops(paint.stops) }, box);
        break;
      case 'image':
        await this.pictureFill(c, paint, box);
        break;
      case 'pattern':
        this.hatch(c, paint, box);
        break;
    }
    c.op('Q');
  }

  private stops(stops: readonly { pos: number; color: string; alpha: number }[]): { pos: number; color: Rgb; alpha: number }[] {
    return stops.map((s) => ({ pos: s.pos, color: parseColor(s.color) ?? BLACK, alpha: s.alpha }));
  }

  private stroke(c: ContentStream, d: PathCmd[], stroke: StrokeSpec): void {
    const solid = solidOf(stroke.paint);
    if (!solid || stroke.width <= 0 || solid.alpha <= 0) return;
    c.op('q');
    if (solid.alpha < 0.999) c.op(`/${this.graphics.alpha(1, solid.alpha)} gs`);
    c.strokeColor(solid.color);
    const cap = { butt: 0, round: 1, square: 2 }[stroke.cap];
    const join = { miter: 0, round: 1, bevel: 2 }[stroke.join];
    c.op(`${num(stroke.width)} w ${cap} J ${join} j ${stroke.dash?.length ? `[${stroke.dash.map(num).join(' ')}]` : '[]'} 0 d`);
    pathOps(c, d);
    c.op('S');
    c.op('Q');
  }

  /** A pattern fill: the background colour with the foreground's diagonal hatching. */
  private hatch(c: ContentStream, paint: Extract<Paint, { kind: 'pattern' }>, box: Rect): void {
    const bg = parseColor(paint.bg);
    const fg = parseColor(paint.fg);
    if (bg) c.fillRect(box.x, box.y, box.w, box.h, bg);
    if (!fg) return;
    const step = Math.max(6, (box.w + box.h) / 2000);
    c.strokeColor(fg);
    c.op('1 w 0 J [] 0 d');
    const lines: string[] = [];
    for (let t = -box.h; t < box.w; t += step) {
      lines.push(`${num(box.x + t)} ${num(c.y(box.y + box.h))} m ${num(box.x + t + box.h)} ${num(c.y(box.y))} l`);
    }
    if (lines.length) c.op(`${lines.join(' ')} S`);
  }

  /** A picture fill, inside the shape's clip: stretched over the box, or tiled. */
  private async pictureFill(c: ContentStream, paint: Extract<Paint, { kind: 'image' }>, box: Rect): Promise<void> {
    const res = await this.image(paint.src);
    if (!res) {
      c.fillRect(box.x, box.y, box.w, box.h, PLACEHOLDER);
      return;
    }
    if (paint.alpha < 0.999) c.op(`/${this.graphics.alpha(paint.alpha)} gs`);
    const tile = paint.mode === 'tile' ? Math.max(8, Math.min(box.w, box.h) / 4) : 0;
    if (tile && Math.ceil(box.w / tile) * Math.ceil(box.h / tile) <= MAX_TILES) {
      for (let y = box.y; y < box.y + box.h; y += tile) {
        for (let x = box.x; x < box.x + box.w; x += tile) c.image(res, x, y, tile, tile);
      }
      return;
    }
    const crop = paint.crop;
    c.image(res, box.x, box.y, box.w, box.h, crop ? { left: crop.l, top: crop.t, right: crop.r, bottom: crop.b } : undefined);
  }

  private async picture(c: ContentStream, item: Extract<DisplayItem, { kind: 'image' }>): Promise<void> {
    const res = await this.image(item.src);
    if (!res) {
      c.fillRect(item.x, item.y, item.w, item.h, PLACEHOLDER);
      return;
    }
    const alpha = item.alpha ?? 1;
    if (alpha <= 0) return;
    c.op('q');
    if (alpha < 0.999) c.op(`/${this.graphics.alpha(alpha)} gs`);
    const crop = item.crop;
    const cropped = crop && (crop.l || crop.t || crop.r || crop.b);
    c.image(res, item.x, item.y, item.w, item.h, cropped ? { left: crop.l, top: crop.t, right: crop.r, bottom: crop.b } : undefined);
    c.op('Q');
  }

  // ---------------------------------------------------------------- text

  private glyph(cp: number, family: string, bold: boolean, italic: boolean, widths: number[]): Glyph {
    const own = this.fonts.embedded(family, bold, italic);
    const ownCid = own?.cid(cp);
    if (own && ownCid !== null && ownCid !== undefined) return { font: own, code: hex4(ownCid), width: own.width(ownCid) };
    const code = winAnsiCode(cp);
    if (code !== null) return { font: null, code: String.fromCodePoint(code), width: widths[code - FIRST_CHAR] ?? 500 };
    for (const fb of [this.fonts.embedded('fallback', bold, italic), this.fonts.embedded('fallback', false, false)]) {
      const cid = fb?.cid(cp);
      if (fb && cid !== null && cid !== undefined) return { font: fb, code: hex4(cid), width: fb.width(cid) };
    }
    return { font: null, code: '?', width: widths[63 - FIRST_CHAR] ?? 500 };
  }

  /**
   * Draws a text run glyph by glyph where the layout put each character:
   * every glyph's advance is corrected (TJ) to the measured width, so text
   * fits its box whatever font ends up drawing it.
   */
  text(c: ContentStream, item: Extract<DisplayItem, { kind: 'text' }>): void {
    const font = item.font;
    const size = font.size;
    if (!item.text || !Number.isFinite(size) || size <= 0) return;
    const alpha = item.alpha ?? 1;
    if (alpha <= 0) return;
    const color = parseColor(item.color) ?? BLACK;
    const spacing = item.spacing ?? 0;
    const ws = item.wordSpacing ?? 0;
    const std = standardFont(font);
    const widths = this.fonts.widths(std);
    c.op('q');
    if (alpha < 0.999) c.op(`/${this.graphics.alpha(alpha)} gs`);
    c.fillColor(color);

    let run: { font: EmbeddedFont | null; x: number; parts: RunPart[] } | null = null;
    const flush = () => {
      const r = run;
      run = null;
      if (!r?.parts.length) return;
      const res = r.font ? r.font.resource : this.fonts.standardResource(std);
      const shown = (s: string) => (r.font ? `<${s}>` : literal(s));
      let tj = '';
      let str = '';
      for (const p of r.parts) {
        str += p.code;
        // TJ numbers are thousandths of an em; positive moves left.
        if (Math.abs(p.adjust) > 0.05) {
          tj += `${shown(str)} ${num(p.adjust)} `;
          str = '';
        }
      }
      if (str) tj += shown(str);
      c.op(`BT /${res} ${num(size)} Tf ${num(spacing)} Tc 0 Tw 1 0 0 1 ${num(r.x)} ${num(c.y(item.y))} Tm [${tj.trim()}] TJ ET`);
    };

    let x = item.x;
    for (const ch of item.text) {
      const target = this.measurer.measure(ch, font) + spacing + (ch === ' ' ? ws : 0);
      if (INVISIBLE.test(ch)) {
        flush();
        x += target;
        continue;
      }
      const g = this.glyph(ch.codePointAt(0)!, font.family, font.bold, font.italic, widths);
      if (!run || run.font !== g.font) {
        flush();
        run = { font: g.font, x, parts: [] };
      }
      const natural = (g.width / 1000) * size + spacing;
      run.parts.push({ code: g.code, adjust: (-(target - natural) * 1000) / size });
      x += target;
    }
    flush();

    const thickness = Math.max(0.4, size * 0.05);
    if (item.underline) c.fillRect(item.x, item.y + size * 0.1, item.width, thickness, color);
    if (item.strike) c.fillRect(item.x, item.y - size * 0.3, item.width, thickness, color);
    c.op('Q');
  }

  // ---------------------------------------------------------------- links

  private addLink(link: string, box: Rect, ctm: Matrix): void {
    const action = this.linkAction(link);
    if (!action || !this.pageHeight) return;
    const pts = [applyMatrix(ctm, box.x, box.y), applyMatrix(ctm, box.x + box.w, box.y), applyMatrix(ctm, box.x, box.y + box.h), applyMatrix(ctm, box.x + box.w, box.y + box.h)];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    this.links.push({ rect: [Math.min(...xs), this.pageHeight - Math.max(...ys), Math.max(...xs), this.pageHeight - Math.min(...ys)], action });
  }

  // ---------------------------------------------------------------- pictures

  /** The XObject resource of a picture, null when it cannot be had or read (PNG and JPEG only). */
  private image(src: string): Promise<string | null> {
    let p = this.images.get(src);
    if (!p) {
      p = (async () => {
        try {
          const bytes = dataUrlBytes(src) ?? (src.startsWith('data:') ? null : (await this.imageSource?.(src))?.bytes);
          const image = bytes ? await readImage(bytes) : null;
          if (!image) return null;
          const res = `Im${this.imageRefs.size + 1}`;
          this.imageRefs.set(res, await writeImage(this.pdf, image));
          return res;
        } catch {
          return null;
        }
      })();
      this.images.set(src, p);
    }
    return p;
  }

  /** `/XObject` entries: pictures and transparency groups. */
  xobjects(): string[] {
    return [...[...this.imageRefs].map(([res, n]) => `/${res} ${n} 0 R`), ...this.graphics.entries().xobject];
  }
}

/** A URI as 7-bit ASCII bytes: anything else percent-encoded as UTF-8. */
export function uriBytes(uri: string): string {
  let out = '';
  for (const ch of uri) {
    const cp = ch.codePointAt(0)!;
    if (cp > 0x20 && cp < 0x7f) out += ch;
    else for (const b of new TextEncoder().encode(ch)) out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}
