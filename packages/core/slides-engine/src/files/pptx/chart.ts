/**
 * Charts in .pptx, as PowerPoint keeps them: the slide has a graphic frame
 * whose `c:chart` points at a chart part (`ppt/charts/chartN.xml`,
 * DrawingML chart XML with the last values of every series cached), and the
 * chart part points at its data, an embedded workbook
 * (`ppt/embeddings/Microsoft_Excel_WorksheetN.xlsx`), which PowerPoint opens
 * with "Edit Data".
 *
 * Writing stores a chart value's workbook with sheets-engine's .xlsx writer
 * and its chart as chart XML over it. Reading takes the embedded workbook
 * (sheets-engine's .xlsx reader) when the chart's references resolve in it,
 * and otherwise rebuilds the data from the cached values. Column, bar, line,
 * area, pie, doughnut and scatter charts are read; other kinds are not.
 */

import {
  EN_LOCALE,
  MAX_CHART_SERIES,
  MAX_CHART_SIZE,
  MIN_CHART_SIZE,
  chartData,
  formatValue,
  isDateFormat,
  printRef,
  readXlsx,
  styleKey,
  tokenize,
  writeXlsx,
  type Chart,
  type ChartData,
  type ChartSeries,
  type ChartType,
  type WorkbookSnapshot,
} from '@weldsuite/sheets-engine';
import { XML_HEADER, esc, localName, parseXml, type XmlElement, type ZipReader } from '@weldsuite/zip-xml';
import {
  CHART_LIMITS,
  chartDataOf,
  chartEngine,
  chartFromData,
  chartOf,
  chartRefsResolve,
  chartValueFrom,
  isChartRef,
  isChartValue,
  type ChartCell,
  type ChartValue,
} from '../../charts/value';
import type { Color } from '../../model/types';
import { resolveColor, type ColorContext } from '../../resolve/color';
import { NS, attr, kid, kids, relAttr, relsPath, resolvePath } from './xml';

export const CHART_URI = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
export const CHART_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REL_CHART = `${REL}/chart`;
export const REL_PACKAGE = `${REL}/package`;

const CAT_AX = 500000001;
const VAL_AX = 500000002;
/** Pixels per point, for the chart's nominal size inside its workbook. */
const PX_PER_PT = 96 / 72;

// ---------------------------------------------------------------- writing

export interface PptxChartParts {
  /** The chart part (its data relationship is `rId1`). */
  xml: string;
  /** The embedded workbook. */
  xlsx: Uint8Array;
}

/** The chart part and embedded workbook of a chart value; null when it is not one. */
export async function pptxChartParts(value: unknown, opts: { date?: Date } = {}): Promise<PptxChartParts | null> {
  if (!isChartValue(value)) return null;
  const at = chartOf(value)!;
  const data = chartData(chartEngine(value), at.sheetId, at.chart);
  // The workbook holds only the data: the chart lives on the slide.
  const book = chartEngine({ ...value, sheets: value.sheets.map((s) => ({ ...s, charts: undefined })) });
  const xlsx = await writeXlsx(book, opts.date ? { date: opts.date } : {});
  return { xml: chartSpaceXml(at.chart, data, at.sheetName), xlsx };
}

/** The slide's graphic frame content for a chart part related as `rid`. */
export function chartGraphicXml(rid: string): string {
  return `<a:graphic><a:graphicData uri="${CHART_URI}"><c:chart xmlns:c="${CHART_URI}" r:id="${esc(rid)}"/></a:graphicData></a:graphic>`;
}

/** The chart part's relationships: its embedded workbook. */
export function chartRelsXml(workbookTarget: string): string {
  return `${XML_HEADER}<Relationships xmlns="${NS.rels}"><Relationship Id="rId1" Type="${REL_PACKAGE}" Target="${esc(workbookTarget)}"/></Relationships>`;
}

const LEGEND_POS: Record<NonNullable<Chart['legend']>, string | null> = { right: 'r', bottom: 'b', top: 't', none: null };
const GROUPING: Record<string, string> = { stacked: 'stacked', percent: 'percentStacked' };

function chartSpaceXml(chart: Chart, data: ChartData, sheet: string): string {
  const pie = chart.type === 'pie' || chart.type === 'doughnut';
  const labels = categoryTexts(data);
  const series = chart.series.map((_, i) => seriesXml(chart, i, sheet, labels, data)).join('');
  const legendPos = LEGEND_POS[chart.legend ?? 'bottom'];
  return [
    `${XML_HEADER}<c:chartSpace xmlns:c="${CHART_URI}" xmlns:a="${NS.a}" xmlns:r="${NS.r}">`,
    '<c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/><c:chart>',
    chart.title ? titleXml(chart.title) : '',
    `<c:autoTitleDeleted val="${chart.title ? 0 : 1}"/>`,
    `<c:plotArea><c:layout/>${plotXml(chart, series)}${pie ? '' : axesXml(chart)}</c:plotArea>`,
    legendPos ? `<c:legend><c:legendPos val="${legendPos}"/><c:overlay val="0"/></c:legend>` : '',
    '<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>',
    '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>',
    '<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>',
  ].join('');
}

function categoryTexts(data: ChartData): string[] {
  return data.categories.map((v) => formatValue(v, data.categoryFormat, EN_LOCALE).text);
}

function titleXml(text: string): string {
  return `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="en-US"/><a:t>${esc(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
}

/** A theme accent the way charts cycle them (see charts/draw.ts `accentColor`). */
function accentXml(i: number): string {
  const slot = `accent${(i % 6) + 1}`;
  const mods = [[], [['lumMod', 60000]], [['lumMod', 60000], ['lumOff', 40000]], [['lumMod', 80000]], [['lumMod', 80000], ['lumOff', 20000]], [['lumMod', 50000]]][Math.floor(i / 6) % 6]!;
  if (!mods.length) return `<a:schemeClr val="${slot}"/>`;
  return `<a:schemeClr val="${slot}">${mods.map(([k, v]) => `<a:${k} val="${v}"/>`).join('')}</a:schemeClr>`;
}

function seriesColorXml(color: string | undefined, i: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color ?? '');
  return m ? `<a:srgbClr val="${m[1]!.toUpperCase()}"/>` : accentXml(i);
}

/** A reference with its sheet named, as chart formulas must be. */
function qualified(ref: string, sheet: string): string {
  const text = ref.startsWith('=') ? ref.slice(1) : ref;
  try {
    const tokens = tokenize(text).filter((t) => t.type !== 'ws');
    const only = tokens[0];
    if (tokens.length === 1 && only?.type === 'ref' && only.ref.sheet === null) return printRef({ ...only.ref, sheet });
  } catch {
    // Not a reference: written as it is.
  }
  return text;
}

function strCache(texts: string[]): string {
  return `<c:strCache><c:ptCount val="${texts.length}"/>${texts.map((t, i) => `<c:pt idx="${i}"><c:v>${esc(t)}</c:v></c:pt>`).join('')}</c:strCache>`;
}

function numCache(values: (number | null)[], format = 'General'): string {
  const pts = values.flatMap((v, i) => (v === null ? [] : [`<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`])).join('');
  return `<c:numCache><c:formatCode>${esc(format)}</c:formatCode><c:ptCount val="${values.length}"/>${pts}</c:numCache>`;
}

function seriesXml(chart: Chart, i: number, sheet: string, labels: string[], data: ChartData): string {
  const s = chart.series[i]!;
  const d = data.series[i];
  const ref = (f: string) => esc(qualified(f, sheet));
  let tx = '';
  if (s.name && isChartRef(s.name)) tx = `<c:tx><c:strRef><c:f>${ref(s.name)}</c:f>${strCache([d?.name ?? ''])}</c:strRef></c:tx>`;
  else if (s.name) tx = `<c:tx><c:v>${esc(d?.name ?? '')}</c:v></c:tx>`;
  const head = `<c:idx val="${i}"/><c:order val="${i}"/>${tx}`;
  const values = d?.values ?? [];
  const val = `<c:numRef><c:f>${ref(s.values)}</c:f>${numCache(values, d?.format)}</c:numRef>`;
  const cat = chart.categories ? `<c:cat><c:strRef><c:f>${ref(chart.categories)}</c:f>${strCache(labels)}</c:strRef></c:cat>` : '';
  const color = seriesColorXml(s.color, i);
  switch (chart.type) {
    case 'column':
    case 'bar':
      return `<c:ser>${head}<c:spPr><a:solidFill>${color}</a:solidFill></c:spPr><c:invertIfNegative val="0"/>${cat}<c:val>${val}</c:val></c:ser>`;
    case 'line':
      return `<c:ser>${head}<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill>${color}</a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>${cat}<c:val>${val}</c:val><c:smooth val="0"/></c:ser>`;
    case 'area':
      return `<c:ser>${head}<c:spPr><a:solidFill>${color}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>${cat}<c:val>${val}</c:val></c:ser>`;
    case 'pie':
    case 'doughnut': {
      // Each slice in its own accent, outlined in the background colour.
      const points = values
        .map((_, j) => `<c:dPt><c:idx val="${j}"/><c:bubble3D val="0"/><c:spPr><a:solidFill>${accentXml(j)}</a:solidFill><a:ln w="12700"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln></c:spPr></c:dPt>`)
        .join('');
      return `<c:ser>${head}${points}${cat}<c:val>${val}</c:val></c:ser>`;
    }
    case 'scatter': {
      const xVal = s.x ? `<c:xVal><c:numRef><c:f>${ref(s.x)}</c:f>${numCache(d?.x ?? [])}</c:numRef></c:xVal>` : '';
      const marker = `<c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr><a:solidFill>${color}</a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:marker>`;
      return `<c:ser>${head}<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>${marker}${xVal}<c:yVal>${val}</c:yVal><c:smooth val="0"/></c:ser>`;
    }
  }
}

function plotXml(chart: Chart, series: string): string {
  const axIds = `<c:axId val="${CAT_AX}"/><c:axId val="${VAL_AX}"/>`;
  switch (chart.type) {
    case 'column':
    case 'bar': {
      const grouping = GROUPING[chart.stacking ?? ''] ?? 'clustered';
      const overlap = chart.stacking ? '<c:overlap val="100"/>' : '';
      return `<c:barChart><c:barDir val="${chart.type === 'bar' ? 'bar' : 'col'}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}<c:gapWidth val="150"/>${overlap}${axIds}</c:barChart>`;
    }
    case 'line':
      return `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axIds}</c:lineChart>`;
    case 'area':
      return `<c:areaChart><c:grouping val="${GROUPING[chart.stacking ?? ''] ?? 'standard'}"/><c:varyColors val="0"/>${series}${axIds}</c:areaChart>`;
    case 'pie':
      return `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`;
    case 'doughnut':
      return `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="50"/></c:doughnutChart>`;
    case 'scatter':
      return `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${series}${axIds}</c:scatterChart>`;
  }
}

/** The axes: `xTitle` names the category axis (the x axis of a scatter chart), `yTitle` the value axis. */
function axesXml(chart: Chart): string {
  const horizontal = chart.type === 'bar';
  const common = (id: number, pos: string, cross: number, grid: boolean, title: string | undefined) =>
    `<c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${grid ? '<c:majorGridlines/>' : ''}${title ? titleXml(title) : ''}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${cross}"/><c:crosses val="autoZero"/>`;
  const between = chart.type === 'area' || chart.type === 'scatter' ? 'midCat' : 'between';
  const valAx = `<c:valAx>${common(VAL_AX, horizontal ? 'b' : 'l', CAT_AX, true, chart.yTitle)}<c:crossBetween val="${between}"/></c:valAx>`;
  if (chart.type === 'scatter') return `<c:valAx>${common(CAT_AX, 'b', VAL_AX, false, chart.xTitle)}<c:crossBetween val="midCat"/></c:valAx>${valAx}`;
  const catAx = `<c:catAx>${common(CAT_AX, horizontal ? 'l' : 'b', VAL_AX, false, chart.xTitle)}<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`;
  return catAx + valAx;
}

// ---------------------------------------------------------------- reading

const CHART_ELEMENTS: Record<string, ChartType> = {
  barChart: 'column',
  bar3DChart: 'column',
  lineChart: 'line',
  line3DChart: 'line',
  areaChart: 'area',
  area3DChart: 'area',
  pieChart: 'pie',
  pie3DChart: 'pie',
  doughnutChart: 'doughnut',
  scatterChart: 'scatter',
};

/** Chart kinds whose series one chart of the first kind can show (a combination chart becomes one type). */
const CARTESIAN: ReadonlySet<ChartType> = new Set(['column', 'bar', 'line', 'area']);

export interface ReadChartContext {
  /** Theme colours of the slide, layout or master the chart is on. */
  colors: ColorContext;
  /** The reader's DrawingML colour reader (a `solidFill` and the like to a colour). */
  readColor: (container: XmlElement | undefined) => Color | undefined;
  /** The graphic frame's size in points. */
  width: number;
  height: number;
}

interface SeriesRead {
  order: number;
  name?: string;
  nameText?: string;
  values?: string;
  x?: string;
  categories?: string;
  valueCache: (number | null)[];
  valueFormat?: string;
  xCache?: (number | null)[];
  categoryCache: ChartCell[];
  categoryFormat?: string;
  color?: string;
}

/**
 * A chart part as a chart value: its embedded workbook with the chart over
 * it, or, when the workbook is missing or the chart's references do not
 * resolve in it, a workbook made from the cached values. Null for a chart
 * of a kind WeldSlides does not draw, or one with no series.
 */
export async function readPptxChart(zip: ZipReader, path: string, ctx: ReadChartContext): Promise<ChartValue | null> {
  const xml = await zip.readText(path);
  if (xml === null) return null;
  const root = parseXml(xml);
  const chartEl = kid(root, 'chart');
  const plot = kid(chartEl, 'plotArea');
  const groups = (plot?.children ?? []).filter((c) => localName(c.name) in CHART_ELEMENTS);
  const first = groups[0];
  if (!first) return null;
  const typeOf = (g: XmlElement): ChartType => {
    const t = CHART_ELEMENTS[localName(g.name)]!;
    return t === 'column' && attr(kid(g, 'barDir'), 'val') === 'bar' ? 'bar' : t;
  };
  const type = typeOf(first);
  const usable = groups.filter((g, i) => i === 0 || (CARTESIAN.has(type) && CARTESIAN.has(typeOf(g))) || (type === 'scatter' && typeOf(g) === 'scatter'));
  const series = usable
    .flatMap((g) => kids(g, 'ser').map((ser) => readSeries(ser, typeOf(g), ctx)))
    .sort((a, b) => a.order - b.order)
    .slice(0, MAX_CHART_SERIES);
  if (!series.length) return null;

  const chart: Chart = {
    id: 'chart1',
    type,
    series: [],
    anchor: { row: 0, col: 0, dx: 0, dy: 0 },
    width: clamp(Math.round(ctx.width * PX_PER_PT), MIN_CHART_SIZE, MAX_CHART_SIZE),
    height: clamp(Math.round(ctx.height * PX_PER_PT), MIN_CHART_SIZE, MAX_CHART_SIZE),
  };
  const grouping = attr(kid(first, 'grouping'), 'val');
  if ((type === 'column' || type === 'bar' || type === 'area') && grouping === 'stacked') chart.stacking = 'stacked';
  if ((type === 'column' || type === 'bar' || type === 'area') && grouping === 'percentStacked') chart.stacking = 'percent';
  // A title without text of its own shows the only series' name, as PowerPoint does.
  const titleEl = kid(chartEl, 'title');
  const title = titleText(titleEl) || (titleEl && series.length === 1 ? (series[0]!.nameText ?? '') : '');
  if (title) chart.title = title.slice(0, CHART_LIMITS.title);
  chart.legend = legendOf(kid(chartEl, 'legend'));
  const titles = axisTitles(plot, type);
  if (titles.x) chart.xTitle = titles.x.slice(0, CHART_LIMITS.title);
  if (titles.y) chart.yTitle = titles.y.slice(0, CHART_LIMITS.title);

  // The data as the chart's own workbook, when its references point into it.
  const workbook = await embeddedWorkbook(zip, path, root);
  if (workbook && series.every((s) => s.values)) {
    const withRefs: Chart = { ...chart, series: series.map((s) => refSeries(s, type)) };
    const categories = series.find((s) => s.categories)?.categories;
    if (categories && type !== 'scatter') withRefs.categories = categories;
    const value = chartValueFrom(workbook, withRefs);
    if (value && chartRefsResolve(value) && matchesCache(chartDataOf(value), series)) return value;
  }
  return fromCache(chart, series);
}

/**
 * Whether the workbook gives the values PowerPoint cached, where it cached
 * any. PowerPoint draws the cache, so a workbook that disagrees (edited
 * elsewhere, or not the chart's own) loses to it.
 */
function matchesCache(data: ChartData | null, series: SeriesRead[]): boolean {
  if (!data) return false;
  return series.every((s, i) => {
    const got = data.series[i]?.values ?? [];
    return s.valueCache.every((v, j) => {
      const g = got[j];
      return v === null || (typeof g === 'number' && Math.abs(g - v) <= 1e-9 * Math.max(1, Math.abs(v)));
    });
  });
}

function refSeries(s: SeriesRead, type: ChartType): ChartSeries {
  const out: ChartSeries = { values: s.values! };
  if (s.name) out.name = s.name;
  else if (s.nameText !== undefined) out.name = `"${s.nameText.slice(0, CHART_LIMITS.ref - 2).replaceAll('"', '""')}"`;
  if (type === 'scatter' && s.x) out.x = s.x;
  if (s.color) out.color = s.color;
  return out;
}

/** The data rebuilt from the values PowerPoint cached: categories (or x values) in column A, a series per column. */
function fromCache(chart: Chart, series: SeriesRead[]): ChartValue | null {
  const scatter = chart.type === 'scatter';
  const count = Math.max(0, ...series.map((s) => Math.max(s.valueCache.length, s.categoryCache.length, s.xCache?.length ?? 0)));
  const labels: ChartCell[] = scatter ? (series[0]?.xCache ?? []) : (series.find((s) => s.categoryCache.length)?.categoryCache ?? []);
  const rows: ChartCell[][] = [['', ...series.map((s, i) => s.nameText ?? `Series ${i + 1}`)]];
  for (let i = 0; i < count; i++) rows.push([labels[i] ?? (scatter ? i + 1 : null), ...series.map((s) => s.valueCache[i] ?? null)]);
  const value = chartFromData(chart.type, rows, {
    title: chart.title,
    legend: chart.legend,
    stacking: chart.stacking,
    xTitle: chart.xTitle,
    yTitle: chart.yTitle,
    colors: series.map((s) => s.color),
  });
  // Number formats of the cached values, so dates and currencies show as they did.
  const sheet = value.sheets[0]!;
  const formats = new Map<number, string>();
  const catFormat = series.find((s) => s.categoryFormat)?.categoryFormat;
  if (catFormat && isDateFormat(catFormat)) formats.set(0, catFormat);
  series.forEach((s, i) => {
    if (s.valueFormat && s.valueFormat !== 'General') formats.set(i + 1, s.valueFormat);
  });
  if (formats.size) {
    sheet.cells = sheet.cells.map(([r, c, cell]) => {
      const f = r > 0 ? formats.get(c) : undefined;
      const s = f ? styleKey({ numFmt: f.slice(0, 200) }) : undefined;
      return s ? [r, c, { ...cell, s }] : [r, c, cell];
    });
  }
  return isChartValue(value) ? value : null;
}

async function embeddedWorkbook(zip: ZipReader, path: string, root: XmlElement): Promise<WorkbookSnapshot | null> {
  const rid = relAttr(kid(root, 'externalData'), 'id');
  if (!rid) return null;
  const relXml = await zip.readText(relsPath(path));
  if (!relXml) return null;
  const rel = kids(parseXml(relXml), 'Relationship').find((r) => attr(r, 'Id') === rid);
  const target = attr(rel, 'Target');
  if (!rel || !target || attr(rel, 'TargetMode') === 'External' || !/\.xlsx$/i.test(target)) return null;
  const bytes = await zip.read(resolvePath(path, target));
  if (!bytes) return null;
  try {
    const result = await readXlsx(bytes, { maxCells: CHART_LIMITS.cells, limits: { maxEntrySize: 32 * 1024 * 1024, maxTotalSize: 64 * 1024 * 1024 } });
    return result.workbook;
  } catch {
    return null;
  }
}

function readSeries(ser: XmlElement, type: ChartType, ctx: ReadChartContext): SeriesRead {
  const out: SeriesRead = { order: Number(attr(kid(ser, 'order'), 'val') ?? attr(kid(ser, 'idx'), 'val') ?? 0) || 0, valueCache: [], categoryCache: [] };
  const tx = kid(ser, 'tx');
  const nameRef = kid(tx, 'strRef');
  const name = ref(kid(nameRef, 'f')?.text);
  if (name) out.name = name;
  const cachedName = kid(kid(kid(nameRef, 'strCache'), 'pt'), 'v')?.text ?? kid(tx, 'v')?.text;
  if (cachedName !== undefined) out.nameText = cachedName.slice(0, CHART_LIMITS.text);
  const valEl = kid(ser, type === 'scatter' ? 'yVal' : 'val');
  const values = readData(valEl);
  if (values.ref) out.values = values.ref;
  out.valueCache = values.cache.map((v) => (typeof v === 'number' ? v : null));
  if (values.format) out.valueFormat = values.format;
  if (type === 'scatter') {
    const x = readData(kid(ser, 'xVal'));
    if (x.ref) out.x = x.ref;
    out.xCache = x.cache.map((v) => (typeof v === 'number' ? v : null));
  } else {
    const cat = readData(kid(ser, 'cat'));
    if (cat.ref) out.categories = cat.ref;
    out.categoryCache = cat.cache;
    if (cat.format) out.categoryFormat = cat.format;
  }
  const color = seriesColor(ser, type, ctx);
  if (color) out.color = color;
  return out;
}

/** A `c:f` formula as a reference, when it is one. */
function ref(f: string | undefined): string | undefined {
  if (!f) return undefined;
  const text = f.trim().replace(/^=/, '');
  return isChartRef(text) ? text : undefined;
}

/** The reference and cached points of a `cat`, `val`, `xVal` or `yVal`. */
function readData(el: XmlElement | undefined): { ref?: string; cache: ChartCell[]; format?: string } {
  const source = kid(el, 'numRef') ?? kid(el, 'strRef');
  const literal = kid(el, 'numLit') ?? kid(el, 'strLit');
  const cacheEl = kid(source, 'numCache') ?? kid(source, 'strCache') ?? literal;
  const numeric = !!(kid(source, 'numCache') ?? kid(el, 'numLit'));
  const count = Math.min(10_000, Math.max(0, Number(attr(kid(cacheEl, 'ptCount'), 'val') ?? 0) || 0));
  const pts = kids(cacheEl, 'pt');
  const size = Math.min(10_000, Math.max(count, ...pts.map((p) => (Number(attr(p, 'idx')) || 0) + 1)));
  const cache: ChartCell[] = new Array(size).fill(null);
  for (const p of pts) {
    const i = Number(attr(p, 'idx'));
    if (!Number.isInteger(i) || i < 0 || i >= size) continue;
    const text = kid(p, 'v')?.text ?? '';
    const n = Number(text);
    cache[i] = numeric && text.trim() !== '' && Number.isFinite(n) ? n : text.slice(0, CHART_LIMITS.text);
  }
  const out: { ref?: string; cache: ChartCell[]; format?: string } = { cache };
  const r = ref(kid(source, 'f')?.text);
  if (r) out.ref = r;
  const format = kid(cacheEl, 'formatCode')?.text;
  if (format) out.format = format;
  return out;
}

/** A series' own colour, unless it is the theme accent PowerPoint gives that series anyway. */
function seriesColor(ser: XmlElement, type: ChartType, ctx: ReadChartContext): string | undefined {
  if (type === 'pie' || type === 'doughnut') return undefined;
  const spPr = kid(ser, 'spPr');
  const owner =
    type === 'line'
      ? kid(kid(spPr, 'ln'), 'solidFill')
      : type === 'scatter'
        ? (kid(kid(kid(ser, 'marker'), 'spPr'), 'solidFill') ?? kid(kid(spPr, 'ln'), 'solidFill'))
        : kid(spPr, 'solidFill');
  const color = ctx.readColor(owner);
  if (!color) return undefined;
  const index = Number(attr(kid(ser, 'idx'), 'val')) || 0;
  const plain = color.lumMod === undefined && color.lumOff === undefined && color.tint === undefined && color.shade === undefined;
  if (plain && index < 6 && color.scheme === `accent${index + 1}`) return undefined;
  return resolveColor(color, ctx.colors).hex;
}

/** The text of a title: its rich text, or the cached value of its reference. */
function titleText(title: XmlElement | undefined): string {
  if (!title) return '';
  const tx = kid(title, 'tx');
  const rich = kid(tx, 'rich');
  if (rich) {
    return kids(rich, 'p')
      .map((p) => kids(p, 'r').map((r) => kid(r, 't')?.text ?? '').join(''))
      .join(' ')
      .trim();
  }
  return (kid(kid(kid(kid(tx, 'strRef'), 'strCache'), 'pt'), 'v')?.text ?? '').trim();
}

function legendOf(el: XmlElement | undefined): Chart['legend'] {
  if (!el || attr(kid(el, 'delete'), 'val') === '1') return 'none';
  const pos = attr(kid(el, 'legendPos'), 'val');
  if (pos === 't') return 'top';
  if (pos === 'r' || pos === 'l' || pos === 'tr') return 'right';
  return 'bottom';
}

/** Titles of the category (x) and value (y) axes. */
function axisTitles(plot: XmlElement | undefined, type: ChartType): { x?: string; y?: string } {
  const axes = (plot?.children ?? []).filter((c) => ['catAx', 'valAx', 'dateAx', 'serAx'].includes(localName(c.name)));
  const out: { x?: string; y?: string } = {};
  for (const ax of axes) {
    const text = titleText(kid(ax, 'title'));
    if (!text) continue;
    const name = localName(ax.name);
    const pos = attr(kid(ax, 'axPos'), 'val');
    const isX = type === 'scatter' ? pos === 'b' || pos === 't' : name === 'catAx' || name === 'dateAx';
    if (isX) out.x ??= text;
    else if (name === 'valAx') out.y ??= text;
  }
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
}
