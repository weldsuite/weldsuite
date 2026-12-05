/**
 * Vector graphics for PDF writers built on these pieces (WeldSlides' deck
 * export): paths from move, line and curve commands, clipping, axial and
 * radial gradients with any number of stops (translucent stops through a
 * luminosity soft mask), constant alpha, and transparency groups as form
 * XObjects. Coordinates are page coordinates from the top left, flipped by
 * the content stream, as everywhere else in this writer.
 *
 * Gradients are painted with the `sh` operator inside a clip rather than as
 * pattern fills: a shading follows the current transformation, so a
 * gradient stays on its shape inside a rotated group or a scaled slide on a
 * handout page (a pattern would stay fixed to the page).
 */

import { latin1 } from './bytes';
import { ContentStream, type Rgb } from './content';
import { num, ref, type PdfWriter } from './pdf-writer';

/** A path command: move, line, cubic and quadratic curve, close (page coordinates). */
export type PdfPathCmd =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['Z'];

export interface PdfGradientStop {
  /** 0–1 along the gradient. */
  pos: number;
  color: Rgb;
  /** 0–1. */
  alpha: number;
}

/** A gradient in page coordinates: along a line, or out from a centre. */
export type PdfGradient = { kind: 'axial'; x0: number; y0: number; x1: number; y1: number; stops: PdfGradientStop[] } | { kind: 'radial'; cx: number; cy: number; r: number; stops: PdfGradientStop[] };

/** A box in page coordinates. */
export interface PdfBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Writes the path construction operators of `cmds` (nothing is painted yet). */
export function pathOps(c: ContentStream, cmds: readonly PdfPathCmd[]): void {
  let last: [number, number] = [0, 0];
  let start: [number, number] = [0, 0];
  const parts: string[] = [];
  for (const cmd of cmds) {
    switch (cmd[0]) {
      case 'M':
        parts.push(`${num(cmd[1])} ${num(c.y(cmd[2]))} m`);
        last = [cmd[1], cmd[2]];
        start = last;
        break;
      case 'L':
        parts.push(`${num(cmd[1])} ${num(c.y(cmd[2]))} l`);
        last = [cmd[1], cmd[2]];
        break;
      case 'C':
        parts.push(`${num(cmd[1])} ${num(c.y(cmd[2]))} ${num(cmd[3])} ${num(c.y(cmd[4]))} ${num(cmd[5])} ${num(c.y(cmd[6]))} c`);
        last = [cmd[5], cmd[6]];
        break;
      case 'Q': {
        // A quadratic curve as the cubic with the same shape.
        const [x0, y0] = last;
        const c1x = x0 + (2 / 3) * (cmd[1] - x0);
        const c1y = y0 + (2 / 3) * (cmd[2] - y0);
        const c2x = cmd[3] + (2 / 3) * (cmd[1] - cmd[3]);
        const c2y = cmd[4] + (2 / 3) * (cmd[2] - cmd[4]);
        parts.push(`${num(c1x)} ${num(c.y(c1y))} ${num(c2x)} ${num(c.y(c2y))} ${num(cmd[3])} ${num(c.y(cmd[4]))} c`);
        last = [cmd[3], cmd[4]];
        break;
      }
      case 'Z':
        parts.push('h');
        last = start;
        break;
    }
  }
  if (parts.length) c.op(parts.join(' '));
}

/** Clips everything painted after it (until the enclosing `Q`) to the path. */
export function clipPath(c: ContentStream, cmds: readonly PdfPathCmd[], evenOdd = false): void {
  pathOps(c, cmds);
  c.op(evenOdd ? 'W* n' : 'W n');
}

/** Stops sorted, starting at 0 and ending at 1, with strictly increasing positions. */
function normalizeStops(stops: readonly PdfGradientStop[]): PdfGradientStop[] {
  const sorted = [...stops]
    .filter((s) => Number.isFinite(s.pos))
    .map((s) => ({ ...s, pos: Math.min(1, Math.max(0, s.pos)) }))
    .sort((a, b) => a.pos - b.pos);
  if (!sorted.length) return [];
  if (sorted[0]!.pos > 0) sorted.unshift({ ...sorted[0]!, pos: 0 });
  if (sorted[sorted.length - 1]!.pos < 1) sorted.push({ ...sorted[sorted.length - 1]!, pos: 1 });
  // Equal positions (a hard edge) become a hair apart, as stitching functions need increasing bounds.
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.pos <= sorted[i - 1]!.pos) sorted[i]!.pos = Math.min(1, sorted[i - 1]!.pos + 1e-4);
  }
  return sorted;
}

/** A function from 0–1 to colours through the stops: one interpolation, or several stitched together. */
function stopFunction(stops: readonly PdfGradientStop[], value: (s: PdfGradientStop) => number[]): string {
  const segment = (a: PdfGradientStop, b: PdfGradientStop) => `<< /FunctionType 2 /Domain [0 1] /C0 [${value(a).map(num).join(' ')}] /C1 [${value(b).map(num).join(' ')}] /N 1 >>`;
  if (stops.length === 2) return segment(stops[0]!, stops[1]!);
  const fns: string[] = [];
  const bounds: string[] = [];
  const encode: string[] = [];
  for (let i = 0; i < stops.length - 1; i++) {
    fns.push(segment(stops[i]!, stops[i + 1]!));
    encode.push('0 1');
    if (i > 0) bounds.push(num(stops[i]!.pos));
  }
  return `<< /FunctionType 3 /Domain [0 1] /Functions [${fns.join(' ')}] /Bounds [${bounds.join(' ')}] /Encode [${encode.join(' ')}] >>`;
}

/**
 * The graphics resources a page set shares: alpha states, shadings, soft
 * masks and transparency groups. Form XObjects it writes use the writer's
 * shared resource dictionary (`resources`), so `entries()` must end up in
 * that dictionary.
 */
export class PdfGraphics {
  private readonly states = new Map<string, string>();
  private readonly stateRefs = new Map<string, string>();
  private readonly shadings = new Map<string, number>();
  private readonly forms = new Map<string, number>();

  constructor(
    private readonly pdf: PdfWriter,
    /** The object number of the resource dictionary pages and forms share. */
    private readonly resources: number,
  ) {}

  /** The ExtGState resource that sets fill (and stroke) alpha. */
  alpha(fill: number, stroke = fill): string {
    const f = Math.min(1, Math.max(0, fill));
    const s = Math.min(1, Math.max(0, stroke));
    const key = `${f.toFixed(3)}|${s.toFixed(3)}`;
    let res = this.states.get(key);
    if (!res) {
      res = `GS${this.states.size + 1}`;
      this.states.set(key, res);
      this.stateRefs.set(res, `<< /Type /ExtGState /ca ${num(f)} /CA ${num(s)} >>`);
    }
    return res;
  }

  /**
   * Paints a gradient over the current clip (clip to the shape first).
   * `box` is the area it covers, which bounds the soft mask of translucent
   * stops.
   */
  async paintGradient(c: ContentStream, gradient: PdfGradient, box: PdfBox): Promise<void> {
    const stops = normalizeStops(gradient.stops);
    if (!stops.length) return;
    const coords =
      gradient.kind === 'axial'
        ? `/ShadingType 2 /Coords [${num(gradient.x0)} ${num(c.y(gradient.y0))} ${num(gradient.x1)} ${num(c.y(gradient.y1))}]`
        : `/ShadingType 3 /Coords [${num(gradient.cx)} ${num(c.y(gradient.cy))} 0 ${num(gradient.cx)} ${num(c.y(gradient.cy))} ${num(Math.max(0.01, gradient.r))}]`;
    const shading = this.shading(`${coords} /ColorSpace /DeviceRGB /Function ${stopFunction(stops, (s) => [...s.color])} /Extend [true true]`);
    c.op('q');
    if (stops.some((s) => s.alpha < 0.999)) {
      const mask = this.shading(`${coords} /ColorSpace /DeviceGray /Function ${stopFunction(stops, (s) => [s.alpha])} /Extend [true true]`);
      c.op(`/${await this.softMask(c, mask, box)} gs`);
    }
    c.op(`/${shading} sh`);
    c.op('Q');
  }

  /**
   * A transparency group: what `draw` paints is composed on its own, then
   * laid on the page at `opacity`, so overlapping parts of one element do
   * not show through each other.
   */
  async group(c: ContentStream, opacity: number, draw: (inner: ContentStream) => Promise<void>): Promise<void> {
    const inner = new ContentStream(c.pageHeight);
    await draw(inner);
    if (!inner.text) return;
    const n = await this.pdf.stream(`/Type /XObject /Subtype /Form /BBox [-20000 -20000 40000 40000] /Group << /S /Transparency >> /Resources ${ref(this.resources)}`, latin1(inner.text));
    const name = `Fm${this.forms.size + 1}`;
    this.forms.set(name, n);
    c.op(`q /${this.alpha(opacity)} gs /${name} Do Q`);
  }

  private shading(dict: string): string {
    const name = `Sh${this.shadings.size + 1}`;
    this.shadings.set(name, this.pdf.add(`<< ${dict} >>`));
    return name;
  }

  /** An ExtGState whose luminosity soft mask is a grey shading over `box`. */
  private async softMask(c: ContentStream, shading: string, box: PdfBox): Promise<string> {
    const x0 = box.x - 1;
    const x1 = box.x + box.w + 1;
    const y0 = c.y(box.y + box.h) - 1;
    const y1 = c.y(box.y) + 1;
    const form = await this.pdf.stream(
      `/Type /XObject /Subtype /Form /BBox [${num(x0)} ${num(y0)} ${num(x1)} ${num(y1)}] /Group << /S /Transparency /CS /DeviceGray >> /Resources ${ref(this.resources)}`,
      latin1(`/${shading} sh\n`),
    );
    const res = `GS${this.states.size + 1}`;
    this.states.set(`mask|${res}`, res);
    this.stateRefs.set(res, `<< /Type /ExtGState /SMask << /Type /Mask /S /Luminosity /G ${ref(form)} >> >>`);
    return res;
  }

  /** `/ExtGState`, `/Shading` and `/XObject` entries for the shared resource dictionary (forms only; add images yourself). */
  entries(): { extGState: string[]; shading: string[]; xobject: string[] } {
    const extGState = [...this.stateRefs].map(([res, body]) => `/${res} ${body}`);
    const shading = [...this.shadings].map(([res, n]) => `/${res} ${ref(n)}`);
    const xobject = [...this.forms].map(([res, n]) => `/${res} ${ref(n)}`);
    return { extGState, shading, xobject };
  }
}
