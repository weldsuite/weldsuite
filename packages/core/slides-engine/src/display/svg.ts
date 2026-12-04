/**
 * A display list as an SVG document: thumbnails, server-side exports and
 * tests. Every value that reaches the markup is escaped; links are kept only
 * for web and mail addresses, and pictures go through `resolveSrc` (a
 * picture it cannot resolve draws as a grey box).
 */

import type { PathCmd, Rect } from '@weldsuite/board-engine';
import { cssFont } from '@weldsuite/docs-engine';
import { svgPathData } from '../geometry/path-builder';
import { rgba } from '../resolve/color';
import type { DisplayItem, Matrix, Paint, SlideDisplay, StrokeSpec } from './display';

export interface SvgOptions {
  /** Turns `drive:<id>` and other sources into URLs the SVG can load; null draws a placeholder. */
  resolveSrc?: (src: string) => string | null;
  /** Prefix for ids in `<defs>`, unique per SVG on a page. */
  idPrefix?: string;
  /** Stretch each text run to the width the layout measured (when the fonts here may differ). */
  fitText?: boolean;
  /** Width and height attributes; the viewBox is always the slide in points. */
  width?: number;
  height?: number;
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

const SAFE_HREF = /^(https?:|mailto:)/i;

function num(v: number): string {
  return (Math.round(v * 100) / 100).toString();
}

function matrix(m: Matrix): string {
  return `matrix(${m.map(num).join(' ')})`;
}

class SvgWriter {
  private defs: string[] = [];
  private seq = 0;

  constructor(private readonly opts: SvgOptions) {}

  private id(kind: string): string {
    return `${this.opts.idPrefix ?? 's'}-${kind}${++this.seq}`;
  }

  private paint(paint: Paint | undefined, box: Rect): string {
    if (!paint) return 'none';
    switch (paint.kind) {
      case 'solid':
        return paint.alpha >= 1 ? paint.color : rgba(paint.color, paint.alpha);
      case 'linear': {
        const id = this.id('g');
        const a = (paint.angle * Math.PI) / 180;
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        const len = (Math.abs(box.w * Math.cos(a)) + Math.abs(box.h * Math.sin(a))) / 2;
        const stops = paint.stops.map((s) => `<stop offset="${num(s.pos)}" stop-color="${s.color}"${s.alpha < 1 ? ` stop-opacity="${num(s.alpha)}"` : ''}/>`).join('');
        this.defs.push(
          `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${num(cx - Math.cos(a) * len)}" y1="${num(cy - Math.sin(a) * len)}" x2="${num(cx + Math.cos(a) * len)}" y2="${num(cy + Math.sin(a) * len)}">${stops}</linearGradient>`,
        );
        return `url(#${id})`;
      }
      case 'radial': {
        const id = this.id('g');
        const stops = paint.stops.map((s) => `<stop offset="${num(s.pos)}" stop-color="${s.color}"${s.alpha < 1 ? ` stop-opacity="${num(s.alpha)}"` : ''}/>`).join('');
        this.defs.push(`<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${num(box.x + box.w / 2)}" cy="${num(box.y + box.h / 2)}" r="${num(Math.hypot(box.w, box.h) / 2)}">${stops}</radialGradient>`);
        return `url(#${id})`;
      }
      case 'image': {
        const href = this.opts.resolveSrc?.(paint.src);
        if (!href) return '#d1d5db';
        const id = this.id('p');
        const tile = paint.mode === 'tile' ? Math.max(8, Math.min(box.w, box.h) / 4) : 0;
        const [px, py, pw, ph] = tile ? [box.x, box.y, tile, tile] : [box.x, box.y, box.w, box.h];
        this.defs.push(
          `<pattern id="${id}" patternUnits="userSpaceOnUse" x="${num(px)}" y="${num(py)}" width="${num(pw)}" height="${num(ph)}"><image href="${escapeXml(href)}" width="${num(pw)}" height="${num(ph)}" preserveAspectRatio="${tile ? 'xMidYMid slice' : 'none'}"${paint.alpha < 1 ? ` opacity="${num(paint.alpha)}"` : ''}/></pattern>`,
        );
        return `url(#${id})`;
      }
      case 'pattern': {
        const id = this.id('p');
        this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="6" height="6"><rect width="6" height="6" fill="${paint.bg}"/><path d="M0 6L6 0" stroke="${paint.fg}" stroke-width="1"/></pattern>`);
        return `url(#${id})`;
      }
    }
  }

  private stroke(stroke: StrokeSpec | undefined, box: Rect): string {
    if (!stroke) return ' stroke="none"';
    let out = ` stroke="${this.paint(stroke.paint, box)}" stroke-width="${num(stroke.width)}" stroke-linecap="${stroke.cap}" stroke-linejoin="${stroke.join}"`;
    if (stroke.dash) out += ` stroke-dasharray="${stroke.dash.map(num).join(' ')}"`;
    return out;
  }

  item(item: DisplayItem): string {
    switch (item.kind) {
      case 'path': {
        const d = svgPathData(item.d);
        return `<path d="${d}" fill="${this.paint(item.fill, item.box)}"${item.evenOdd ? ' fill-rule="evenodd"' : ''}${this.stroke(item.stroke, item.box)}/>`;
      }
      case 'image': {
        const href = this.opts.resolveSrc?.(item.src);
        if (!href) return `<rect x="${num(item.x)}" y="${num(item.y)}" width="${num(item.w)}" height="${num(item.h)}" fill="#e5e7eb"/>`;
        const crop = item.crop;
        if (!crop || (!crop.l && !crop.t && !crop.r && !crop.b)) {
          return `<image href="${escapeXml(href)}" x="${num(item.x)}" y="${num(item.y)}" width="${num(item.w)}" height="${num(item.h)}" preserveAspectRatio="none"${item.alpha !== undefined && item.alpha < 1 ? ` opacity="${num(item.alpha)}"` : ''}/>`;
        }
        const sw = Math.max(0.01, 1 - crop.l - crop.r);
        const sh = Math.max(0.01, 1 - crop.t - crop.b);
        const fw = item.w / sw;
        const fh = item.h / sh;
        const id = this.id('c');
        this.defs.push(`<clipPath id="${id}"><rect x="${num(item.x)}" y="${num(item.y)}" width="${num(item.w)}" height="${num(item.h)}"/></clipPath>`);
        return `<image href="${escapeXml(href)}" clip-path="url(#${id})" x="${num(item.x - fw * crop.l)}" y="${num(item.y - fh * crop.t)}" width="${num(fw)}" height="${num(fh)}" preserveAspectRatio="none"/>`;
      }
      case 'text': {
        const deco = [item.underline ? 'underline' : '', item.strike ? 'line-through' : ''].filter(Boolean).join(' ');
        const family = escapeXml(cssFont(item.font).replace(/^(italic )?(bold )?[\d.]+px /, ''));
        let attrs = ` x="${num(item.x)}" y="${num(item.y)}" font-family="${family}" font-size="${num(item.font.size)}"`;
        if (item.font.bold) attrs += ' font-weight="bold"';
        if (item.font.italic) attrs += ' font-style="italic"';
        attrs += ` fill="${item.alpha !== undefined && item.alpha < 1 ? rgba(item.color, item.alpha) : item.color}"`;
        if (deco) attrs += ` text-decoration="${deco}"`;
        if (item.spacing) attrs += ` letter-spacing="${num(item.spacing)}"`;
        if (item.wordSpacing) attrs += ` word-spacing="${num(item.wordSpacing)}"`;
        if (this.opts.fitText && item.width > 0 && item.text.trim()) attrs += ` textLength="${num(item.width)}" lengthAdjust="spacingAndGlyphs"`;
        const text = `<text${attrs} xml:space="preserve">${escapeXml(item.text)}</text>`;
        return item.link && SAFE_HREF.test(item.link) ? `<a href="${escapeXml(item.link)}">${text}</a>` : text;
      }
      case 'group': {
        let attrs = '';
        if (item.id) attrs += ` data-id="${escapeXml(item.id)}"`;
        if (item.transform) attrs += ` transform="${matrix(item.transform)}"`;
        if (item.opacity !== undefined) attrs += ` opacity="${num(item.opacity)}"`;
        if (item.decorative) attrs += ' aria-hidden="true"';
        else if (item.alt) attrs += ` role="img" aria-label="${escapeXml(item.alt)}"`;
        if (item.clip) {
          const id = this.id('c');
          this.defs.push(`<clipPath id="${id}"><path d="${svgPathData(item.clip)}"/></clipPath>`);
          attrs += ` clip-path="url(#${id})"`;
        }
        if (item.shadow) {
          const id = this.id('f');
          const s = item.shadow;
          this.defs.push(
            `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="${num(s.dx)}" dy="${num(s.dy)}" stdDeviation="${num(s.blur / 2)}" flood-color="${s.color}" flood-opacity="${num(s.alpha)}"/></filter>`,
          );
          attrs += ` filter="url(#${id})"`;
        }
        const inner = item.items.map((i) => this.item(i)).join('');
        const group = `<g${attrs}>${inner}</g>`;
        return item.link && SAFE_HREF.test(item.link) ? `<a href="${escapeXml(item.link)}">${group}</a>` : group;
      }
    }
  }

  document(display: SlideDisplay): string {
    const body = display.items.map((i) => this.item(i)).join('');
    const size = this.opts.width ? ` width="${num(this.opts.width)}" height="${num(this.opts.height ?? (this.opts.width * display.height) / display.width)}"` : '';
    const defs = this.defs.length ? `<defs>${this.defs.join('')}</defs>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${num(display.width)} ${num(display.height)}"${size}>${defs}${body}</svg>`;
  }
}

export function displayToSvg(display: SlideDisplay, opts: SvgOptions = {}): string {
  return new SvgWriter(opts).document(display);
}

/** Path data of commands, re-exported for renderers. */
export function pathData(cmds: readonly PathCmd[]): string {
  return svgPathData(cmds);
}
