/**
 * Draws a slide's display list (from @weldsuite/slides-engine) as SVG.
 * Elements become `<g data-element="…">` nodes keyed by element id, so React
 * keeps them across edits and the player can animate them in place.
 */

import { useId, type CSSProperties, type ReactNode, type SVGProps } from 'react';
import { pathData, rgba, type DisplayItem, type Matrix, type Paint, type SlideDisplay, type StrokeSpec } from '@weldsuite/slides-engine';

export interface SlideViewProps {
  display: SlideDisplay;
  /** CSS width; the height follows the slide's aspect ratio. Default 100%. */
  width?: number | string;
  /** Turns `drive:<id>` and other sources into URLs; null draws a grey box. */
  resolveSrc?: (src: string) => string | null;
  /** Accessible name of the slide (its title, or "Slide 3"). */
  label?: string;
  className?: string;
  style?: CSSProperties;
  /** Stretch text to the measured widths (when fonts may differ from the layout's). */
  fitText?: boolean;
  /** Drawn on top, in slide points: selection, guides, cursors. */
  children?: ReactNode;
  svgProps?: SVGProps<SVGSVGElement>;
}

const SAFE_HREF = /^(https?:|mailto:)/i;

function n(v: number): number {
  return Math.round(v * 100) / 100;
}

function matrix(m: Matrix): string {
  return `matrix(${m.map(n).join(' ')})`;
}

type Box = { x: number; y: number; w: number; h: number };

class Renderer {
  readonly defs: ReactNode[] = [];
  private seq = 0;

  constructor(
    private readonly prefix: string,
    private readonly resolveSrc: SlideViewProps['resolveSrc'],
    private readonly fitText: boolean,
  ) {}

  private id(kind: string): string {
    return `${this.prefix}${kind}${++this.seq}`;
  }

  private stops(stops: { pos: number; color: string; alpha: number }[]): ReactNode[] {
    return stops.map((s, i) => <stop key={i} offset={n(s.pos)} stopColor={s.color} stopOpacity={s.alpha < 1 ? n(s.alpha) : undefined} />);
  }

  paint(paint: Paint | undefined, box: Box): string {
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
        this.defs.push(
          <linearGradient key={id} id={id} gradientUnits="userSpaceOnUse" x1={n(cx - Math.cos(a) * len)} y1={n(cy - Math.sin(a) * len)} x2={n(cx + Math.cos(a) * len)} y2={n(cy + Math.sin(a) * len)}>
            {this.stops(paint.stops)}
          </linearGradient>,
        );
        return `url(#${id})`;
      }
      case 'radial': {
        const id = this.id('g');
        this.defs.push(
          <radialGradient key={id} id={id} gradientUnits="userSpaceOnUse" cx={n(box.x + box.w / 2)} cy={n(box.y + box.h / 2)} r={n(Math.hypot(box.w, box.h) / 2)}>
            {this.stops(paint.stops)}
          </radialGradient>,
        );
        return `url(#${id})`;
      }
      case 'image': {
        const href = this.resolveSrc?.(paint.src);
        if (!href) return '#d1d5db';
        const id = this.id('p');
        const tile = paint.mode === 'tile' ? Math.max(8, Math.min(box.w, box.h) / 4) : 0;
        const w = tile || box.w;
        const h = tile || box.h;
        this.defs.push(
          <pattern key={id} id={id} patternUnits="userSpaceOnUse" x={n(box.x)} y={n(box.y)} width={n(w)} height={n(h)}>
            <image href={href} width={n(w)} height={n(h)} preserveAspectRatio={tile ? 'xMidYMid slice' : 'none'} opacity={paint.alpha < 1 ? paint.alpha : undefined} />
          </pattern>,
        );
        return `url(#${id})`;
      }
      case 'pattern': {
        const id = this.id('p');
        this.defs.push(
          <pattern key={id} id={id} patternUnits="userSpaceOnUse" width={6} height={6}>
            <rect width={6} height={6} fill={paint.bg} />
            <path d="M0 6L6 0" stroke={paint.fg} strokeWidth={1} />
          </pattern>,
        );
        return `url(#${id})`;
      }
    }
  }

  stroke(stroke: StrokeSpec | undefined, box: Box): SVGProps<SVGPathElement> {
    if (!stroke) return { stroke: 'none' };
    return {
      stroke: this.paint(stroke.paint, box),
      strokeWidth: n(stroke.width),
      strokeLinecap: stroke.cap,
      strokeLinejoin: stroke.join,
      strokeDasharray: stroke.dash?.map(n).join(' '),
    };
  }

  node(item: DisplayItem, key: string | number): ReactNode {
    switch (item.kind) {
      case 'path':
        return <path key={key} d={pathData(item.d)} fill={this.paint(item.fill, item.box)} fillRule={item.evenOdd ? 'evenodd' : undefined} {...this.stroke(item.stroke, item.box)} />;
      case 'image': {
        const href = this.resolveSrc?.(item.src);
        if (!href) return <rect key={key} x={n(item.x)} y={n(item.y)} width={n(item.w)} height={n(item.h)} fill="#e5e7eb" />;
        const crop = item.crop;
        if (!crop || (!crop.l && !crop.t && !crop.r && !crop.b)) {
          return <image key={key} href={href} x={n(item.x)} y={n(item.y)} width={n(item.w)} height={n(item.h)} preserveAspectRatio="none" opacity={item.alpha} />;
        }
        const fw = item.w / Math.max(0.01, 1 - crop.l - crop.r);
        const fh = item.h / Math.max(0.01, 1 - crop.t - crop.b);
        const id = this.id('c');
        this.defs.push(
          <clipPath key={id} id={id}>
            <rect x={n(item.x)} y={n(item.y)} width={n(item.w)} height={n(item.h)} />
          </clipPath>,
        );
        return <image key={key} href={href} clipPath={`url(#${id})`} x={n(item.x - fw * crop.l)} y={n(item.y - fh * crop.t)} width={n(fw)} height={n(fh)} preserveAspectRatio="none" />;
      }
      case 'text': {
        const deco = [item.underline ? 'underline' : '', item.strike ? 'line-through' : ''].filter(Boolean).join(' ');
        const text = (
          <text
            key={key}
            x={n(item.x)}
            y={n(item.y)}
            fontFamily={`"${item.font.family.replace(/["\\]/g, '')}", sans-serif`}
            fontSize={n(item.font.size)}
            fontWeight={item.font.bold ? 'bold' : undefined}
            fontStyle={item.font.italic ? 'italic' : undefined}
            fill={item.alpha !== undefined && item.alpha < 1 ? rgba(item.color, item.alpha) : item.color}
            textDecoration={deco || undefined}
            letterSpacing={item.spacing ? n(item.spacing) : undefined}
            wordSpacing={item.wordSpacing ? n(item.wordSpacing) : undefined}
            textLength={this.fitText && item.width > 0 && item.text.trim() ? n(item.width) : undefined}
            lengthAdjust={this.fitText ? 'spacingAndGlyphs' : undefined}
            style={{ whiteSpace: 'pre' }}
          >
            {item.text}
          </text>
        );
        return item.link && SAFE_HREF.test(item.link) ? (
          <a key={key} href={item.link} target="_blank" rel="noreferrer noopener">
            {text}
          </a>
        ) : (
          text
        );
      }
      case 'group': {
        let clipPath: string | undefined;
        let filter: string | undefined;
        if (item.clip) {
          const id = this.id('c');
          this.defs.push(
            <clipPath key={id} id={id}>
              <path d={pathData(item.clip)} />
            </clipPath>,
          );
          clipPath = `url(#${id})`;
        }
        if (item.shadow) {
          const id = this.id('f');
          const s = item.shadow;
          this.defs.push(
            <filter key={id} id={id} x="-50%" y="-50%" width="200%" height="200%">
              <feDropShadow dx={n(s.dx)} dy={n(s.dy)} stdDeviation={n(s.blur / 2)} floodColor={s.color} floodOpacity={n(s.alpha)} />
            </filter>,
          );
          filter = `url(#${id})`;
        }
        const g = (
          <g
            key={item.id ?? key}
            data-element={item.id}
            data-role={item.role}
            transform={item.transform ? matrix(item.transform) : undefined}
            opacity={item.opacity}
            clipPath={clipPath}
            filter={filter}
            aria-hidden={item.decorative || item.role === 'prompt' ? true : undefined}
            role={item.alt && !item.decorative ? 'img' : undefined}
            aria-label={item.alt && !item.decorative ? item.alt : undefined}
          >
            {item.items.map((child, i) => this.node(child, i))}
          </g>
        );
        return item.link && SAFE_HREF.test(item.link) ? (
          <a key={item.id ?? key} href={item.link} target="_blank" rel="noreferrer noopener">
            {g}
          </a>
        ) : (
          g
        );
      }
    }
  }
}

export function SlideView({ display, width = '100%', resolveSrc, label, className, style, fitText = false, children, svgProps }: SlideViewProps) {
  const prefix = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const renderer = new Renderer(`${prefix}-`, resolveSrc, fitText);
  const body = display.items.map((item, i) => renderer.node(item, i));
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${display.width} ${display.height}`}
      width={width}
      className={className}
      style={{ display: 'block', aspectRatio: `${display.width} / ${display.height}`, height: 'auto', ...style }}
      role={label ? 'img' : undefined}
      aria-label={label}
      {...svgProps}
    >
      {renderer.defs.length ? <defs>{renderer.defs}</defs> : null}
      {body}
      {children}
    </svg>
  );
}
