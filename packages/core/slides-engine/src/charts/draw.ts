/**
 * A chart element as display items: title, legend, axes with round tick
 * values, gridlines, category labels, axis titles, and the marks (bars,
 * lines, areas, slices, points), all as the display list's paths and text
 * runs, so every painter (DOM, SVG, canvas, PDF) draws charts as it draws
 * shapes. Series take the theme's accent colours unless they set their own,
 * and text and lines the theme's text colour, as in PowerPoint.
 */

import type { Rect } from '@weldsuite/board-engine';
import { MetricsMeasurer, type FontSpec, type TextMeasurer } from '@weldsuite/docs-engine';
import { EN_LOCALE, formatValue, type Chart, type ChartData } from '@weldsuite/sheets-engine';
import type { DisplayItem, Matrix, Paint, StrokeSpec } from '../display/display';
import { PathBuilder } from '../geometry/path-builder';
import type { Color, ElementNode } from '../model/types';
import { resolveColor, type ColorContext } from '../resolve/color';
import { chartDataOf, chartOf, hasChartValues } from './value';

export interface ChartDrawOptions {
  /** Measures labels (the display env's measurer); built-in font metrics when left out. */
  measurer?: TextMeasurer;
  /** Font of the chart's text (the theme's body font). */
  font?: string;
}

const FALLBACK_MEASURER = new MetricsMeasurer();

/** Accent `i` of the theme as PowerPoint cycles them: six accents, then darker and lighter variants of each. */
export function accentColor(i: number): Color {
  const slot = `accent${(i % 6) + 1}` as Color['scheme'];
  const variants: Omit<Color, 'scheme' | 'rgb'>[] = [{}, { lumMod: 0.6 }, { lumMod: 0.6, lumOff: 0.4 }, { lumMod: 0.8 }, { lumMod: 0.8, lumOff: 0.2 }, { lumMod: 0.5 }];
  return { scheme: slot, ...variants[Math.floor(i / 6) % variants.length] };
}

/**
 * Draws a chart element's chart into `out`, inside the element's box.
 * Returns false, drawing nothing, when the element holds no chart or its
 * chart has nothing to plot (the caller then draws its placeholder).
 */
export function chartDisplayItems(el: ElementNode, colors: ColorContext, out: DisplayItem[], opts: ChartDrawOptions = {}): boolean {
  const at = chartOf(el.chart);
  const data = chartDataOf(el.chart);
  if (!at || !data || !hasChartValues(data) || el.w <= 0 || el.h <= 0) return false;
  const painter = new ChartPainter(el, at.chart, data, colors, opts, out);
  painter.draw();
  return true;
}

interface Series {
  name: string;
  values: (number | null)[];
  x?: (number | null)[];
  paint: Paint;
  format?: string;
}

interface Scale {
  min: number;
  max: number;
  ticks: number[];
  step: number;
}

interface LegendEntry {
  label: string;
  paint: Paint;
  mark: 'box' | 'line' | 'dot';
}

class ChartPainter {
  private readonly measurer: TextMeasurer;
  private readonly size: number;
  private readonly font: FontSpec;
  private readonly textColor: string;
  private readonly gridStroke: StrokeSpec;
  private readonly axisStroke: StrokeSpec;
  private readonly box: Rect;
  private readonly series: Series[];

  constructor(
    el: ElementNode,
    private readonly chart: Chart,
    private readonly data: ChartData,
    private readonly colors: ColorContext,
    opts: ChartDrawOptions,
    private readonly out: DisplayItem[],
  ) {
    this.measurer = opts.measurer ?? FALLBACK_MEASURER;
    this.box = { x: el.x, y: el.y, w: el.w, h: el.h };
    // Text scales with the chart: about 12 pt on PowerPoint's default 6 × 4.5 inch chart.
    this.size = clamp(Math.min(el.w, el.h) * 0.037, 5, 24);
    this.font = { family: opts.font || 'Inter', size: this.size, bold: false, italic: false };
    this.textColor = resolveColor({ scheme: 'tx1', lumMod: 0.65, lumOff: 0.35 }, colors).hex;
    const line = (color: Color, width: number): StrokeSpec => ({ paint: this.solid(color), width, cap: 'butt', join: 'miter' });
    this.gridStroke = line({ scheme: 'tx1', lumMod: 0.15, lumOff: 0.85 }, Math.max(0.5, this.size * 0.06));
    this.axisStroke = line({ scheme: 'tx1', lumMod: 0.25, lumOff: 0.75 }, Math.max(0.5, this.size * 0.06));
    this.series = data.series.map((s, i) => {
      const own = chart.series[i]?.color;
      const entry: Series = { name: s.name, values: s.values, paint: own ? { kind: 'solid', color: own.toLowerCase(), alpha: 1 } : this.solid(accentColor(i)) };
      if (s.x) entry.x = s.x;
      if (s.format) entry.format = s.format;
      return entry;
    });
  }

  private solid(color: Color): Paint {
    const c = resolveColor(color, this.colors);
    return { kind: 'solid', color: c.hex, alpha: c.alpha };
  }

  draw(): void {
    const pad = this.size * 0.6;
    let box: Rect = { x: this.box.x + pad, y: this.box.y + pad, w: this.box.w - 2 * pad, h: this.box.h - 2 * pad };
    if (this.chart.title) box = this.title(box, this.chart.title);
    const pie = this.chart.type === 'pie' || this.chart.type === 'doughnut';
    const labels = this.categoryLabels();
    const legend: LegendEntry[] = pie
      ? labels.map((label, i) => ({ label, paint: this.solid(accentColor(i)), mark: 'box' }))
      : this.series.map((s) => ({ label: s.name, paint: s.paint, mark: this.chart.type === 'line' ? 'line' : this.chart.type === 'scatter' ? 'dot' : 'box' }));
    box = this.legend(box, this.chart.legend ?? 'bottom', legend);
    if (box.w < this.size * 2 || box.h < this.size * 2) return;
    if (pie) this.pie(box);
    else if (this.chart.type === 'scatter') this.scatter(box);
    else this.cartesian(box, labels);
  }

  // ------------------------------------------------------------ text

  private textFont(scale = 1, bold = false): FontSpec {
    return { ...this.font, size: this.size * scale, bold };
  }

  /** `text` cut to `width` with an ellipsis. */
  private fit(text: string, width: number, font: FontSpec): string {
    if (this.measurer.measure(text, font) <= width) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.measurer.measure(`${text.slice(0, mid)}…`, font) <= width) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? `${text.slice(0, lo)}…` : '';
  }

  /** A text run with its left, centre or right at `x` and its middle at `midY`. */
  private text(text: string, x: number, midY: number, font: FontSpec, align: 'left' | 'center' | 'right', out: DisplayItem[] = this.out, color = this.textColor): number {
    if (!text) return 0;
    const width = this.measurer.measure(text, font);
    const m = this.measurer.metrics(font);
    const left = align === 'left' ? x : align === 'center' ? x - width / 2 : x - width;
    out.push({ kind: 'text', x: left, y: midY + (m.ascent - m.descent) / 2, text, font, color, width });
    return width;
  }

  private lineHeight(font: FontSpec): number {
    const m = this.measurer.metrics(font);
    return (m.ascent + m.descent) * 1.15;
  }

  private title(box: Rect, title: string): Rect {
    const font = this.textFont(1.4);
    const h = this.lineHeight(font);
    this.text(this.fit(title, box.w, font), box.x + box.w / 2, box.y + h / 2, font, 'center');
    const used = h + this.size * 0.5;
    return { ...box, y: box.y + used, h: box.h - used };
  }

  // ------------------------------------------------------------ marks

  private rect(x: number, y: number, w: number, h: number, paint: Paint, stroke?: StrokeSpec): void {
    if (w <= 0 || h <= 0) return;
    const item: DisplayItem = { kind: 'path', d: new PathBuilder().polygon([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]).cmds, box: { x, y, w, h }, fill: paint };
    if (stroke) item.stroke = stroke;
    this.out.push(item);
  }

  private segment(x1: number, y1: number, x2: number, y2: number, stroke: StrokeSpec): void {
    this.out.push({ kind: 'path', d: new PathBuilder().move(x1, y1).line(x2, y2).cmds, box: bounds([[x1, y1], [x2, y2]]), stroke });
  }

  private dot(cx: number, cy: number, r: number, paint: Paint): void {
    this.out.push({ kind: 'path', d: new PathBuilder().ellipse(cx - r, cy - r, 2 * r, 2 * r).cmds, box: { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r }, fill: paint });
  }

  private seriesStroke(paint: Paint): StrokeSpec {
    return { paint, width: Math.max(0.75, this.size * 0.19), cap: 'round', join: 'round' };
  }

  // ------------------------------------------------------------ legend

  private legend(box: Rect, where: NonNullable<Chart['legend']>, entries: LegendEntry[]): Rect {
    if (where === 'none' || !entries.length) return box;
    const font = this.textFont(0.9);
    const lineH = this.lineHeight(font) * 1.1;
    const swatch = this.size * 0.6;
    const gap = this.size * 0.4;
    const maxLabel = Math.max(this.size * 4, box.w * 0.3);
    const labelOf = (e: LegendEntry) => this.fit(e.label, maxLabel, font);
    const widthOf = (e: LegendEntry) => swatch + gap + this.measurer.measure(labelOf(e), font) + this.size;
    const entry = (e: LegendEntry, x: number, midY: number) => {
      if (e.mark === 'line') this.segment(x, midY, x + swatch, midY, this.seriesStroke(e.paint));
      else if (e.mark === 'dot') this.dot(x + swatch / 2, midY, swatch * 0.35, e.paint);
      else this.rect(x, midY - swatch / 2, swatch, swatch, e.paint);
      this.text(labelOf(e), x + swatch + gap, midY, font, 'left');
    };
    if (where === 'right') {
      const width = Math.min(box.w * 0.4, Math.max(...entries.map(widthOf)));
      const shown = entries.slice(0, Math.max(1, Math.floor(box.h / lineH)));
      const top = box.y + Math.max(0, (box.h - shown.length * lineH) / 2);
      shown.forEach((e, i) => entry(e, box.x + box.w - width, top + (i + 0.5) * lineH));
      const used = width + this.size * 0.5;
      return { ...box, w: box.w - used };
    }
    // Top or bottom: as many rows as it takes (three at most), each centred.
    const rows: LegendEntry[][] = [[]];
    let used = 0;
    for (const e of entries) {
      const w = widthOf(e);
      if (used + w > box.w && rows[rows.length - 1]!.length) {
        rows.push([]);
        used = 0;
      }
      rows[rows.length - 1]!.push(e);
      used += w;
    }
    const shown = rows.slice(0, 3);
    const height = shown.length * lineH;
    const y0 = where === 'top' ? box.y : box.y + box.h - height;
    shown.forEach((row, r) => {
      const total = row.reduce((n, e) => n + widthOf(e), 0) - this.size;
      let x = box.x + Math.max(0, (box.w - total) / 2);
      for (const e of row) {
        entry(e, x, y0 + (r + 0.5) * lineH);
        x += widthOf(e);
      }
    });
    const space = height + this.size * 0.5;
    return where === 'top' ? { ...box, y: box.y + space, h: box.h - space } : { ...box, h: box.h - space };
  }

  // ------------------------------------------------------------ scales and labels

  /** The points' labels: the categories as they show, else 1, 2, 3, … */
  private categoryLabels(): string[] {
    const count = Math.max(this.data.categories.length, ...this.series.map((s) => s.values.length), 0);
    return Array.from({ length: count }, (_, i) => {
      const v = this.data.categories[i];
      return v === undefined || v === null ? String(i + 1) : formatValue(v, this.data.categoryFormat, EN_LOCALE).text;
    });
  }

  private valueLabel(v: number, scale: Scale, format: string | undefined): string {
    if (format && format !== 'General') return formatValue(v, format, EN_LOCALE).text;
    const decimals = fractionDigits(scale.step);
    return formatValue(v, decimals ? `#,##0.${'0'.repeat(decimals)}` : '#,##0', EN_LOCALE).text;
  }

  private ticksFor(length: number): number {
    return clamp(Math.floor(length / (this.size * 2.6)), 2, 10);
  }

  // ------------------------------------------------------------ column, bar, line, area

  private cartesian(box: Rect, labels: string[]): void {
    const chart = this.chart;
    const horizontal = chart.type === 'bar';
    const count = labels.length;
    const stack = chart.stacking && chart.type !== 'line' ? stackSeries(chart.stacking, this.series, count) : null;
    const percent = !!stack && chart.stacking === 'percent';
    const all = stack ? [...stack.lo.flat(), ...stack.hi.flat()] : this.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const zero = chart.type !== 'line';
    const scale = niceScale(all, this.ticksFor(horizontal ? box.w : box.h), zero);
    const format = percent ? '0%' : this.series[0]?.format;
    const tickTexts = scale.ticks.map((t) => this.valueLabel(t, scale, format));
    const font = this.textFont(0.9);
    const lineH = this.lineHeight(font);
    const gap = this.size * 0.4;
    // `xTitle` names the category axis and `yTitle` the value axis, whichever way they run (as in sheets-engine).
    const valueTitle = chart.yTitle;
    const categoryTitle = chart.xTitle;
    const titleFont = this.textFont(1);
    const titleH = this.lineHeight(titleFont);
    const tickW = Math.max(0, ...tickTexts.map((t) => this.measurer.measure(t, font)));
    const labelW = Math.min(box.w * 0.3, Math.max(0, ...labels.map((l) => this.measurer.measure(l, font))));
    // Left: the vertical axis' labels (values, or categories for bar charts) and its title.
    const leftTitle = horizontal ? categoryTitle : valueTitle;
    const bottomTitle = horizontal ? valueTitle : categoryTitle;
    const left = box.x + (leftTitle ? titleH + gap : 0) + (horizontal ? labelW : tickW) + gap;
    const right = box.x + box.w - (horizontal ? Math.max(this.size * 0.5, this.measurer.measure(tickTexts[tickTexts.length - 1] ?? '', font) / 2) : this.size * 0.5);
    const top = box.y + (horizontal ? this.size * 0.3 : lineH / 2);
    const bottom = box.y + box.h - (bottomTitle ? titleH + gap : 0) - lineH - gap;
    const plot: Rect = { x: left, y: top, w: right - left, h: bottom - top };
    if (plot.w <= 0 || plot.h <= 0) return;

    const span = scale.max - scale.min || 1;
    const at = horizontal ? (v: number) => plot.x + ((v - scale.min) / span) * plot.w : (v: number) => plot.y + plot.h - ((v - scale.min) / span) * plot.h;
    const along = horizontal ? plot.h : plot.w;
    const band = along / Math.max(1, count);
    // Bar charts list categories bottom up, as PowerPoint does.
    const mid = (i: number) => (horizontal ? plot.y + plot.h - band * (i + 0.5) : plot.x + band * (i + 0.5));
    // Areas run from the first category's tick to the last one's.
    const edge = (i: number) => (count > 1 ? plot.x + (plot.w * i) / (count - 1) : plot.x + plot.w / 2);

    // Gridlines and value labels.
    scale.ticks.forEach((t, i) => {
      const p = at(t);
      if (horizontal) {
        this.segment(p, plot.y, p, plot.y + plot.h, this.gridStroke);
        this.text(tickTexts[i]!, p, plot.y + plot.h + gap + lineH / 2, font, 'center');
      } else {
        this.segment(plot.x, p, plot.x + plot.w, p, this.gridStroke);
        this.text(tickTexts[i]!, plot.x - gap, p, font, 'right');
      }
    });

    // Marks.
    if (chart.type === 'column' || chart.type === 'bar') this.bars(horizontal, count, band, mid, at, stack);
    else this.lines(chart.type === 'area', count, chart.type === 'area' ? edge : mid, at, stack);

    // The category axis, where values cross zero.
    const base = at(clamp(0, scale.min, scale.max));
    if (horizontal) this.segment(base, plot.y, base, plot.y + plot.h, this.axisStroke);
    else this.segment(plot.x, base, plot.x + plot.w, base, this.axisStroke);

    // Category labels: each in its band, or every k-th when bands are too narrow.
    if (horizontal) {
      const every = Math.max(1, Math.ceil(lineH / Math.max(1, band)));
      labels.forEach((label, i) => {
        if (i % every === 0) this.text(this.fit(label, labelW, font), plot.x - gap, mid(i), font, 'right');
      });
    } else {
      const widest = Math.max(this.size * 2, ...labels.map((l) => this.measurer.measure(l, font) + this.size * 0.5));
      const every = Math.max(1, Math.ceil(Math.min(widest, this.size * 8) / Math.max(1, band)));
      const pos = chart.type === 'area' ? edge : mid;
      labels.forEach((label, i) => {
        if (i % every !== 0) return;
        const x = pos(i);
        const room = Math.max(0, Math.min(band * every - this.size * 0.3, 2 * (x - box.x), 2 * (box.x + box.w - x)));
        this.text(this.fit(label, room, font), x, plot.y + plot.h + gap + lineH / 2, font, 'center');
      });
    }
    this.axisTitles(box, plot, bottomTitle, leftTitle, titleFont, titleH);
  }

  private axisTitles(box: Rect, plot: Rect, bottom: string | undefined, left: string | undefined, font: FontSpec, h: number): void {
    if (bottom) this.text(this.fit(bottom, plot.w, font), plot.x + plot.w / 2, box.y + box.h - h / 2, font, 'center');
    if (left) {
      // Turned a quarter to the left, reading upwards.
      const cx = box.x + h / 2;
      const cy = plot.y + plot.h / 2;
      const items: DisplayItem[] = [];
      this.text(this.fit(left, plot.h, font), cx, cy, font, 'center', items);
      const turn: Matrix = [0, -1, 1, 0, cx - cy, cy + cx];
      this.out.push({ kind: 'group', transform: turn, items });
    }
  }

  private bars(horizontal: boolean, count: number, band: number, mid: (i: number) => number, at: (v: number) => number, stack: Stack | null): void {
    // PowerPoint's default gap between clusters: 150% of a bar.
    const k = stack ? 1 : Math.max(1, this.series.length);
    const bar = band / (k + 1.5);
    for (let i = 0; i < count; i++) {
      const start = mid(i) + (horizontal ? (k * bar) / 2 : -(k * bar) / 2);
      this.series.forEach((s, j) => {
        const v = s.values[i];
        if (v === null || v === undefined) return;
        const from = at(stack ? stack.lo[j]![i]! : 0);
        const to = at(stack ? stack.hi[j]![i]! : v);
        const slot = stack ? 0 : j;
        if (horizontal) this.rect(Math.min(from, to), start - (slot + 1) * bar, Math.abs(to - from), bar, s.paint);
        else this.rect(start + slot * bar, Math.min(from, to), bar, Math.abs(to - from), s.paint);
      });
    }
  }

  private lines(area: boolean, count: number, pos: (i: number) => number, at: (v: number) => number, stack: Stack | null): void {
    this.series.forEach((s, j) => {
      const point = (i: number): [number, number] | null => {
        const v = s.values[i];
        if (v === null || v === undefined) return null;
        return [pos(i), at(stack ? stack.hi[j]![i]! : v)];
      };
      if (area) {
        const base = (i: number) => at(stack ? stack.lo[j]![i]! : 0);
        // Gaps count as zero in an area, as PowerPoint draws them.
        const top: [number, number][] = Array.from({ length: count }, (_, i) => point(i) ?? [pos(i), base(i)]);
        if (top.length === 1) top.push([top[0]![0] + 0.01, top[0]![1]]);
        const bottom = top.map(([x], i): [number, number] => [x, base(Math.min(i, count - 1))]).reverse();
        const pts = [...top, ...bottom];
        if (pts.length >= 3) this.out.push({ kind: 'path', d: new PathBuilder().polygon(pts).cmds, box: bounds(pts), fill: s.paint });
        return;
      }
      // A line breaks where a value is missing; a point on its own shows as a dot.
      const runs: [number, number][][] = [];
      let run: [number, number][] = [];
      for (let i = 0; i < count; i++) {
        const p = point(i);
        if (p) run.push(p);
        else if (run.length) {
          runs.push(run);
          run = [];
        }
      }
      if (run.length) runs.push(run);
      for (const r of runs) {
        if (r.length === 1) {
          this.dot(r[0]![0], r[0]![1], this.size * 0.2, s.paint);
          continue;
        }
        const b = new PathBuilder().move(r[0]![0], r[0]![1]);
        for (const [x, y] of r.slice(1)) b.line(x, y);
        this.out.push({ kind: 'path', d: b.cmds, box: bounds(r), stroke: this.seriesStroke(s.paint) });
      }
    });
  }

  // ------------------------------------------------------------ pie and doughnut

  private pie(box: Rect): void {
    const s = this.series[0];
    if (!s) return;
    const values = s.values.map((v) => (v !== null && v > 0 ? v : 0));
    const total = values.reduce((a, b) => a + b, 0);
    if (total <= 0) return;
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const r = Math.max(1, (Math.min(box.w, box.h) / 2) * 0.95);
    const doughnut = this.chart.type === 'doughnut';
    const hole = doughnut ? r * 0.5 : 0;
    const border: StrokeSpec = { paint: this.solid({ scheme: 'lt1' }), width: Math.max(0.5, this.size * 0.08), cap: 'butt', join: 'round' };
    const bbox = { x: cx - r, y: cy - r, w: 2 * r, h: 2 * r };
    let angle = -90;
    values.forEach((v, i) => {
      if (v <= 0) return;
      const sweep = (v / total) * 360;
      const paint = this.solid(accentColor(i));
      const b = new PathBuilder();
      if (sweep >= 359.999) {
        b.ellipse(cx - r, cy - r, 2 * r, 2 * r);
        if (hole) b.ellipse(cx - hole, cy - hole, 2 * hole, 2 * hole, true);
      } else {
        const rad = (d: number) => (d * Math.PI) / 180;
        b.move(cx + r * Math.cos(rad(angle)), cy + r * Math.sin(rad(angle))).arc(r, r, angle, sweep);
        if (hole) b.line(cx + hole * Math.cos(rad(angle + sweep)), cy + hole * Math.sin(rad(angle + sweep))).arc(hole, hole, angle + sweep, -sweep);
        else b.line(cx, cy);
        b.close();
      }
      this.out.push({ kind: 'path', d: b.cmds, box: bbox, fill: paint, stroke: border, evenOdd: true });
      angle += sweep;
    });
  }

  // ------------------------------------------------------------ scatter

  private scatter(box: Rect): void {
    const chart = this.chart;
    const xOf = (s: Series, i: number) => (s.x ? s.x[i] : i + 1);
    const xs = this.series.flatMap((s) => s.values.map((_, i) => xOf(s, i)).filter((v): v is number => typeof v === 'number'));
    const ys = this.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    const font = this.textFont(0.9);
    const lineH = this.lineHeight(font);
    const gap = this.size * 0.4;
    const titleFont = this.textFont(1);
    const titleH = this.lineHeight(titleFont);
    const yScale = niceScale(ys, this.ticksFor(box.h), false);
    const xScale = niceScale(xs, this.ticksFor(box.w * 0.6), false);
    const yTexts = yScale.ticks.map((t) => this.valueLabel(t, yScale, this.series[0]?.format));
    const xTexts = xScale.ticks.map((t) => this.valueLabel(t, xScale, undefined));
    const tickW = Math.max(0, ...yTexts.map((t) => this.measurer.measure(t, font)));
    const left = box.x + (chart.yTitle ? titleH + gap : 0) + tickW + gap;
    const right = box.x + box.w - Math.max(this.size * 0.5, this.measurer.measure(xTexts[xTexts.length - 1] ?? '', font) / 2);
    const top = box.y + lineH / 2;
    const bottom = box.y + box.h - (chart.xTitle ? titleH + gap : 0) - lineH - gap;
    const plot: Rect = { x: left, y: top, w: right - left, h: bottom - top };
    if (plot.w <= 0 || plot.h <= 0) return;
    const xAt = (v: number) => plot.x + ((v - xScale.min) / (xScale.max - xScale.min || 1)) * plot.w;
    const yAt = (v: number) => plot.y + plot.h - ((v - yScale.min) / (yScale.max - yScale.min || 1)) * plot.h;
    yScale.ticks.forEach((t, i) => {
      this.segment(plot.x, yAt(t), plot.x + plot.w, yAt(t), this.gridStroke);
      this.text(yTexts[i]!, plot.x - gap, yAt(t), font, 'right');
    });
    xScale.ticks.forEach((t, i) => {
      this.segment(xAt(t), plot.y, xAt(t), plot.y + plot.h, this.gridStroke);
      this.text(xTexts[i]!, xAt(t), plot.y + plot.h + gap + lineH / 2, font, 'center');
    });
    const base = yAt(clamp(0, yScale.min, yScale.max));
    this.segment(plot.x, base, plot.x + plot.w, base, this.axisStroke);
    const r = Math.max(0.75, this.size * 0.28);
    for (const s of this.series) {
      s.values.forEach((y, i) => {
        const x = xOf(s, i);
        if (y === null || typeof x !== 'number') return;
        this.dot(xAt(x), yAt(y), r, s.paint);
      });
    }
    this.axisTitles(box, plot, chart.xTitle, chart.yTitle, titleFont, titleH);
  }
}

// ---------------------------------------------------------------- helpers

interface Stack {
  lo: number[][];
  hi: number[][];
}

/** Stacked charts: each series' value on top of the ones before it (shares of the total for 100%). */
function stackSeries(stacking: NonNullable<Chart['stacking']>, series: Series[], count: number): Stack {
  const lo = series.map(() => new Array<number>(count).fill(0));
  const hi = series.map(() => new Array<number>(count).fill(0));
  for (let i = 0; i < count; i++) {
    const total = series.reduce((n, s) => n + Math.abs(s.values[i] ?? 0), 0) || 1;
    let up = 0;
    let down = 0;
    series.forEach((s, k) => {
      const raw = s.values[i] ?? 0;
      const v = stacking === 'percent' ? raw / total : raw;
      const base = v >= 0 ? up : down;
      lo[k]![i] = base;
      hi[k]![i] = base + v;
      if (v >= 0) up += v;
      else down += v;
    });
  }
  return { lo, hi };
}

/**
 * Round tick values covering `values`: steps of 1, 2, 2.5 or 5 times a power
 * of ten. With `zero` the axis always takes in zero; otherwise only when the
 * values sit close enough to it (Excel's rule: the low end within a sixth).
 */
export function niceScale(values: readonly number[], count: number, zero: boolean): Scale {
  let min = values.length ? Math.min(...values) : 0;
  let max = values.length ? Math.max(...values) : 1;
  if (!Number.isFinite(min) || !Number.isFinite(max)) [min, max] = [0, 1];
  if (zero || (min >= 0 && min < (max * 5) / 6)) min = Math.min(0, min);
  if (zero || (max <= 0 && max > (min * 5) / 6)) max = Math.max(0, max);
  if (min === max) {
    const pad = Math.abs(min) || 1;
    if (min >= 0 && zero) max = min + pad;
    else {
      min -= pad;
      max += pad;
    }
  }
  const step = niceStep((max - min) / Math.max(1, count));
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let n = 0, v = lo; v <= hi + step / 2 && n < 100; n++, v = lo + n * step) ticks.push(Number(v.toPrecision(12)));
  return { min: lo, max: hi, ticks, step };
}

function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const f = raw / power;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * power;
}

/** Decimal places a tick step needs (0.25 → 2). */
function fractionDigits(step: number): number {
  const text = String(Number(step.toPrecision(12)));
  if (/e-/.test(text)) return Math.min(10, Number(text.split('e-')[1]) + (text.split('e')[0]!.split('.')[1]?.length ?? 0));
  return Math.min(10, text.split('.')[1]?.length ?? 0);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function bounds(pts: readonly [number, number][]): Rect {
  if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
