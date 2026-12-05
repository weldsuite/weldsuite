/**
 * The value of a chart element (`ElementNode.chart`): a small sheets-engine
 * workbook snapshot that holds the chart's data, with the chart itself on its
 * first sheet (that sheet's only chart, and the workbook's). The chart's
 * references point into the workbook, so the data grid edits the workbook
 * with sheets-engine and the chart follows, and the .pptx writer stores the
 * workbook as the embedded .xlsx PowerPoint opens with "Edit Data".
 *
 * A chart's data is values only: no formulas, no spilled arrays. Values
 * travel to every viewer and to the server's exports, and a formula from a
 * client is never evaluated where a slide is drawn. `chartValueFrom` turns
 * any workbook (one an engine computed, one read from a file) into this form.
 */

import {
  CHART_TYPES,
  ERROR_CODES,
  Engine,
  MAX_CHART_SERIES,
  MAX_CHART_SIZE,
  MAX_COLS,
  MAX_ROWS,
  MIN_CHART_SIZE,
  chartData,
  colToLetters,
  formatValue,
  isDateFormat,
  quoteSheetName,
  resolveRef,
  tokenize,
  type Chart,
  type ChartData,
  type ChartType,
  type Scalar,
  type SheetSnapshot,
  type WorkbookSnapshot,
} from '@weldsuite/sheets-engine';

/** A chart element's value: a workbook whose first sheet holds the chart. */
export type ChartValue = WorkbookSnapshot;

/** One cell of a table of chart data. */
export type ChartCell = string | number | boolean | null;

export const CHART_LIMITS = {
  sheets: 4,
  /** Cells in the whole workbook. */
  cells: 20_000,
  text: 1_000,
  sheetName: 100,
  id: 64,
  /** A reference or a quoted series name. */
  ref: 1_000,
  title: 256,
  /** Entries per row or column size list. */
  axisEntries: 1_000,
  styleKey: 2_000,
} as const;

/** The sheet a chart made here is on. */
export const CHART_SHEET = { id: 'sheet1', name: 'Sheet1' } as const;

const DEFAULT_CHART_PX = { width: 480, height: 300 };

// ---------------------------------------------------------------- checks

type Check = (v: unknown) => boolean;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(v: Record<string, unknown>, keys: readonly string[]): boolean {
  for (const k of Object.keys(v)) if (!keys.includes(k)) return false;
  return true;
}

const int =
  (min: number, max: number): Check =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

const num =
  (min: number, max: number): Check =>
  (v) =>
    typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

const str =
  (max: number, min = 0): Check =>
  (v) =>
    typeof v === 'string' && v.length >= min && v.length <= max;

function optional(v: Record<string, unknown>, key: string, check: Check): boolean {
  return v[key] === undefined || check(v[key]);
}

function isScalar(v: unknown): boolean {
  if (v === null || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v === 'string') return v.length <= CHART_LIMITS.text;
  return (
    isObj(v) &&
    onlyKeys(v, ['kind', 'code', 'message']) &&
    v.kind === 'error' &&
    (ERROR_CODES as readonly unknown[]).includes(v.code) &&
    optional(v, 'message', str(256))
  );
}

/** A style key: the canonical JSON of a cell style (the style table parses it). */
function isStyleKey(v: unknown): boolean {
  if (typeof v !== 'string' || v.length === 0 || v.length > CHART_LIMITS.styleKey) return false;
  try {
    return isObj(JSON.parse(v));
  } catch {
    return false;
  }
}

function isAxis(v: unknown): boolean {
  if (!isObj(v) || !onlyKeys(v, ['defaultSize', 'sizes', 'hidden', 'styles']) || !num(0, 10_000)(v.defaultSize)) return false;
  const list = (key: string, entry: Check) => {
    const l = v[key];
    return l === undefined || (Array.isArray(l) && l.length <= CHART_LIMITS.axisEntries && l.every(entry));
  };
  const index = int(0, MAX_ROWS - 1);
  return (
    list('sizes', (e) => Array.isArray(e) && e.length === 2 && index(e[0]) && num(0, 10_000)(e[1])) &&
    list('hidden', index) &&
    list('styles', (e) => Array.isArray(e) && e.length === 2 && index(e[0]) && isStyleKey(e[1]))
  );
}

/** Formula text that is one reference ('Sales'!$B$2:$B$9): what a chart's data points at. */
export function isChartRef(v: unknown): v is string {
  if (typeof v !== 'string' || v.length === 0 || v.length > CHART_LIMITS.ref) return false;
  try {
    const tokens = tokenize(v.startsWith('=') ? v.slice(1) : v).filter((t) => t.type !== 'ws');
    return tokens.length === 1 && tokens[0]!.type === 'ref';
  } catch {
    return false;
  }
}

/** A series name: a reference to its cell, or a quoted text ("Revenue"). Never a formula to evaluate. */
function isSeriesName(v: unknown): boolean {
  return isChartRef(v) || (typeof v === 'string' && v.length <= CHART_LIMITS.ref && /^"(?:[^"]|"")*"$/.test(v));
}

const isHex: Check = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

function isSeries(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, ['name', 'values', 'x', 'color']) && isChartRef(v.values) && optional(v, 'name', isSeriesName) && optional(v, 'x', isChartRef) && optional(v, 'color', isHex);
}

function isAnchor(v: unknown): boolean {
  return isObj(v) && onlyKeys(v, ['row', 'col', 'dx', 'dy']) && int(0, MAX_ROWS - 1)(v.row) && int(0, MAX_COLS - 1)(v.col) && int(0, 100_000)(v.dx) && int(0, 100_000)(v.dy);
}

/** A sheets-engine chart of the shape this engine draws and writes. */
export function isChart(v: unknown): v is Chart {
  return (
    isObj(v) &&
    onlyKeys(v, ['id', 'type', 'stacking', 'categories', 'series', 'title', 'legend', 'xTitle', 'yTitle', 'anchor', 'width', 'height']) &&
    str(CHART_LIMITS.id, 1)(v.id) &&
    (CHART_TYPES as readonly unknown[]).includes(v.type) &&
    optional(v, 'stacking', (s) => s === 'stacked' || s === 'percent') &&
    optional(v, 'categories', isChartRef) &&
    Array.isArray(v.series) &&
    v.series.length <= MAX_CHART_SERIES &&
    v.series.every(isSeries) &&
    optional(v, 'title', str(CHART_LIMITS.title)) &&
    optional(v, 'legend', (l) => l === 'right' || l === 'bottom' || l === 'top' || l === 'none') &&
    optional(v, 'xTitle', str(CHART_LIMITS.title)) &&
    optional(v, 'yTitle', str(CHART_LIMITS.title)) &&
    isAnchor(v.anchor) &&
    num(MIN_CHART_SIZE, MAX_CHART_SIZE)(v.width) &&
    num(MIN_CHART_SIZE, MAX_CHART_SIZE)(v.height)
  );
}

/**
 * Whether `v` may be stored as a chart element's value: a workbook within
 * `CHART_LIMITS`, values only, with exactly one chart, on its first sheet.
 * The room runs this on every op and snapshot that carries a chart.
 */
export function isChartValue(v: unknown): v is ChartValue {
  if (!isObj(v) || !onlyKeys(v, ['version', 'sheets', 'calculated']) || v.version !== 1) return false;
  if (v.calculated !== undefined && v.calculated !== true) return false;
  const sheets = v.sheets;
  if (!Array.isArray(sheets) || sheets.length < 1 || sheets.length > CHART_LIMITS.sheets) return false;
  const ids = new Set<string>();
  const names = new Set<string>();
  let cells = 0;
  let charts = 0;
  for (const [i, s] of sheets.entries()) {
    if (!isObj(s) || !onlyKeys(s, ['id', 'name', 'rowCount', 'colCount', 'rows', 'cols', 'cells', 'charts'])) return false;
    if (!str(CHART_LIMITS.id, 1)(s.id) || !str(CHART_LIMITS.sheetName, 1)(s.name)) return false;
    const lower = (s.name as string).toLowerCase();
    if (ids.has(s.id as string) || names.has(lower)) return false;
    ids.add(s.id as string);
    names.add(lower);
    if (!int(1, MAX_ROWS)(s.rowCount) || !int(1, MAX_COLS)(s.colCount) || !isAxis(s.rows) || !isAxis(s.cols)) return false;
    if (!Array.isArray(s.cells)) return false;
    cells += s.cells.length;
    if (cells > CHART_LIMITS.cells) return false;
    for (const c of s.cells) {
      if (!Array.isArray(c) || c.length !== 3 || !int(0, MAX_ROWS - 1)(c[0]) || !int(0, MAX_COLS - 1)(c[1])) return false;
      const cell = c[2];
      if (!isObj(cell) || !onlyKeys(cell, ['v', 's']) || !isScalar(cell.v) || !optional(cell, 's', isStyleKey)) return false;
    }
    if (s.charts !== undefined) {
      if (!Array.isArray(s.charts) || (s.charts.length > 0 && i !== 0) || !s.charts.every(isChart)) return false;
      charts += s.charts.length;
    }
  }
  return charts === 1;
}

// ---------------------------------------------------------------- reading

export interface ChartAt {
  chart: Chart;
  sheetId: string;
  sheetName: string;
}

/** The chart in a chart value and the sheet it is on; null for anything that is not one. */
export function chartOf(value: unknown): ChartAt | null {
  if (!isObj(value) || !Array.isArray(value.sheets)) return null;
  const sheet = value.sheets[0] as Partial<SheetSnapshot> | undefined;
  const chart = sheet?.charts?.[0];
  if (!sheet || typeof sheet.id !== 'string' || typeof sheet.name !== 'string' || !isObj(chart) || !Array.isArray(chart.series)) return null;
  return { chart, sheetId: sheet.id, sheetName: sheet.name };
}

/** An engine over a chart value's cells (values only, so nothing is evaluated). */
export function chartEngine(value: ChartValue): Engine {
  return Engine.fromSnapshot(valuesOnly(value));
}

const dataCache = new WeakMap<object, ChartData | null>();

/** What a chart value's chart shows: its categories and series values. Null when it is not a chart value. */
export function chartDataOf(value: unknown): ChartData | null {
  if (!isObj(value)) return null;
  if (dataCache.has(value)) return dataCache.get(value)!;
  let data: ChartData | null = null;
  const at = chartOf(value);
  if (at) {
    try {
      data = chartData(chartEngine(value as unknown as ChartValue), at.sheetId, at.chart);
    } catch {
      data = null;
    }
  }
  dataCache.set(value, data);
  return data;
}

/** Whether a chart's data has a number to plot. */
export function hasChartValues(data: ChartData | null): boolean {
  return !!data && data.series.some((s) => s.values.some((v) => v !== null));
}

// ---------------------------------------------------------------- making

/**
 * A workbook as a chart value with `chart` on its first sheet: formulas
 * replaced by their last values, spilled arrays written into their cells,
 * and what a chart has no use for (merges, rules, filters, names) left out.
 * The sheets the chart's references point to are kept, the chart's own
 * first. Null when the result is over `CHART_LIMITS` or not valid.
 */
export function chartValueFrom(workbook: WorkbookSnapshot, chart: Chart): ChartValue | null {
  const byName = new Map(workbook.sheets.map((s) => [s.name.toLowerCase(), s]));
  const refSheets: SheetSnapshot[] = [];
  for (const ref of chartRefs(chart)) {
    const name = refSheetName(ref);
    const sheet = name === null ? workbook.sheets[0] : byName.get(name.toLowerCase());
    if (sheet && !refSheets.includes(sheet)) refSheets.push(sheet);
  }
  const host = refSheets[0] ?? workbook.sheets[0];
  if (!host) return null;
  const kept = [host, ...refSheets.filter((s) => s !== host)].slice(0, CHART_LIMITS.sheets);
  const sheets = kept.map((s, i) => compactSheet(s, i === 0 ? chart : undefined));
  const value: ChartValue = { version: 1, sheets };
  return isChartValue(value) ? value : null;
}

function chartRefs(chart: Chart): string[] {
  const out: string[] = [];
  if (chart.categories) out.push(chart.categories);
  for (const s of chart.series) {
    out.push(s.values);
    if (s.x) out.push(s.x);
    if (s.name && isChartRef(s.name)) out.push(s.name);
  }
  return out;
}

/** The sheet a reference names, or null when it names none. */
function refSheetName(ref: string): string | null {
  try {
    const tok = tokenize(ref.startsWith('=') ? ref.slice(1) : ref).find((t) => t.type === 'ref');
    return tok?.type === 'ref' ? tok.ref.sheet : null;
  } catch {
    return null;
  }
}

function compactSheet(s: SheetSnapshot, chart: Chart | undefined): SheetSnapshot {
  const cells = new Map<number, [number, number, { v: Scalar; s?: string }]>();
  const key = (r: number, c: number) => r * MAX_COLS + c;
  for (const [r, c, cell] of s.cells) {
    const out: { v: Scalar; s?: string } = { v: cleanScalar(cell.v) };
    if (cell.s) out.s = cell.s;
    cells.set(key(r, c), [r, c, out]);
  }
  for (const [r, c, data] of s.spills ?? []) {
    data.forEach((row, i) =>
      row.forEach((v, j) => {
        if (r + i >= MAX_ROWS || c + j >= MAX_COLS) return;
        const k = key(r + i, c + j);
        const existing = cells.get(k);
        if (existing) existing[2].v = cleanScalar(v);
        else cells.set(k, [r + i, c + j, { v: cleanScalar(v) }]);
      }),
    );
  }
  const axis = (a: SheetSnapshot['rows']): SheetSnapshot['rows'] => {
    const out: SheetSnapshot['rows'] = { defaultSize: a.defaultSize };
    if (a.sizes?.length) out.sizes = a.sizes.slice(0, CHART_LIMITS.axisEntries);
    if (a.hidden?.length) out.hidden = a.hidden.slice(0, CHART_LIMITS.axisEntries);
    if (a.styles?.length) out.styles = a.styles.slice(0, CHART_LIMITS.axisEntries);
    return out;
  };
  const out: SheetSnapshot = {
    id: s.id.slice(0, CHART_LIMITS.id),
    name: s.name.slice(0, CHART_LIMITS.sheetName),
    rowCount: s.rowCount,
    colCount: s.colCount,
    rows: axis(s.rows),
    cols: axis(s.cols),
    cells: [...cells.values()].filter(([, , c]) => c.v !== null || c.s).sort((a, b) => a[0] - b[0] || a[1] - b[1]),
  };
  if (chart) out.charts = [chart];
  return out;
}

function cleanScalar(v: Scalar): Scalar {
  if (typeof v === 'string') return v.slice(0, CHART_LIMITS.text);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v !== null && typeof v === 'object') return { kind: 'error', code: v.code };
  return v;
}

/** A copy whose formula cells keep only their values, with spills written into cells (for an engine that evaluates nothing). */
function valuesOnly(value: ChartValue): WorkbookSnapshot {
  return { version: 1, sheets: value.sheets.map((s, i) => compactSheet(s, i === 0 ? s.charts?.[0] : undefined)) };
}

export interface ChartOptions {
  title?: string;
  legend?: Chart['legend'];
  stacking?: Chart['stacking'];
  xTitle?: string;
  yTitle?: string;
  /** Series colours (#rrggbb) by position; the theme's accents where left out. */
  colors?: (string | undefined)[];
  /** The chart's id inside the workbook (default `chart1`). */
  id?: string;
}

const MAX_TABLE_COLS = MAX_CHART_SERIES + 1;

/**
 * A chart of a small table: the first row names the series (its first cell
 * heads the category column), the first column holds the categories (for a
 * scatter chart, the x values) and every other column is a series. The data
 * goes into a new workbook at A1.
 */
export function chartFromData(type: ChartType, rows: readonly (readonly ChartCell[])[], opts: ChartOptions = {}): ChartValue {
  const width = Math.min(MAX_TABLE_COLS, Math.max(1, ...rows.map((r) => r.length)));
  const maxRows = Math.max(1, Math.floor(CHART_LIMITS.cells / width));
  const table = rows.slice(0, maxRows).map((r) => Array.from({ length: width }, (_, c) => r[c] ?? null));
  if (!table.length) table.push(Array.from({ length: width }, () => null));
  const cells: SheetSnapshot['cells'] = [];
  table.forEach((row, r) =>
    row.forEach((v, c) => {
      const cell = toScalar(v);
      if (cell !== null) cells.push([r, c, { v: cell }]);
    }),
  );
  const chart = layoutChart(type, table.length, width, opts);
  const sheet: SheetSnapshot = {
    id: CHART_SHEET.id,
    name: CHART_SHEET.name,
    rowCount: Math.max(100, table.length + 1),
    colCount: Math.max(26, width + 1),
    rows: { defaultSize: 21 },
    cols: { defaultSize: 100 },
    cells,
    charts: [chart],
  };
  return { version: 1, sheets: [sheet] };
}

function toScalar(v: ChartCell): Scalar {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') return v === '' ? null : v.slice(0, CHART_LIMITS.text);
  return v;
}

/** The chart over a table of `rows` × `cols` at A1 of the chart sheet. */
function layoutChart(type: ChartType, rows: number, cols: number, opts: ChartOptions): Chart {
  const sheet = quoteSheetName(CHART_SHEET.name);
  const last = Math.max(2, rows);
  const column = (c: number) => `${sheet}!$${colToLetters(c)}$2:$${colToLetters(c)}$${last}`;
  const series: Chart['series'] = [];
  for (let c = 1; c < cols; c++) {
    const s: Chart['series'][number] = { name: `${sheet}!$${colToLetters(c)}$1`, values: column(c) };
    if (type === 'scatter') s.x = column(0);
    const color = opts.colors?.[c - 1];
    if (color && /^#[0-9a-fA-F]{6}$/.test(color)) s.color = color.toLowerCase();
    series.push(s);
  }
  const chart: Chart = { id: opts.id ?? 'chart1', type, series, anchor: { row: 0, col: 0, dx: 0, dy: 0 }, ...DEFAULT_CHART_PX };
  if (type !== 'scatter') chart.categories = column(0);
  return withOptions(chart, opts);
}

function withOptions(chart: Chart, opts: ChartOptions): Chart {
  const out: Chart = { ...chart };
  const text = (v: string | undefined) => (v ? v.slice(0, CHART_LIMITS.title) : undefined);
  const title = text(opts.title);
  const xTitle = text(opts.xTitle);
  const yTitle = text(opts.yTitle);
  if (title) out.title = title;
  if (xTitle) out.xTitle = xTitle;
  if (yTitle) out.yTitle = yTitle;
  if (opts.legend) out.legend = opts.legend;
  if (opts.stacking && (chart.type === 'column' || chart.type === 'bar' || chart.type === 'area')) out.stacking = opts.stacking;
  return out;
}

/**
 * The table a chart value shows, in `chartFromData`'s layout: series names
 * across the first row, categories (or x values) down the first column. For
 * the data grid, which edits it and writes it back with `setChartData`.
 */
export function chartRows(value: ChartValue): ChartCell[][] {
  const at = chartOf(value);
  const data = chartDataOf(value);
  if (!at || !data) return [['']];
  const count = Math.max(data.categories.length, ...data.series.map((s) => Math.max(s.values.length, s.x?.length ?? 0)), 0);
  const scatter = at.chart.type === 'scatter';
  const label = (i: number): ChartCell => {
    if (scatter) return data.series[0]?.x?.[i] ?? null;
    const v = data.categories[i];
    if (v === undefined || v === null) return null;
    if (typeof v === 'number' && isDateFormat(data.categoryFormat)) return formatValue(v, data.categoryFormat).text;
    return typeof v === 'object' ? null : v;
  };
  const rows: ChartCell[][] = [['', ...data.series.map((s) => s.name)]];
  for (let i = 0; i < count; i++) rows.push([label(i), ...data.series.map((s) => s.values[i] ?? null)]);
  return rows;
}

/**
 * A chart value with new data (as `chartFromData` takes it): the table goes
 * to A1 of the chart's sheet, replacing what was there, and the chart reads
 * it; its type, titles, legend and series colours (by position) stay, and
 * so do the number formats of cells that keep their place.
 */
export function setChartData(value: ChartValue, rows: readonly (readonly ChartCell[])[]): ChartValue {
  const at = chartOf(value);
  if (!at) return chartFromData('column', rows);
  const { chart } = at;
  const next = chartFromData(chart.type, rows, {
    id: chart.id,
    title: chart.title,
    legend: chart.legend,
    stacking: chart.stacking,
    xTitle: chart.xTitle,
    yTitle: chart.yTitle,
    colors: chart.series.map((s) => s.color),
  });
  const old = value.sheets[0]!;
  const sheet = next.sheets[0]!;
  const styles = new Map(old.cells.filter(([, , c]) => c.s).map(([r, c, cell]) => [r * MAX_COLS + c, cell.s!]));
  sheet.cells = sheet.cells.map(([r, c, cell]) => {
    const s = styles.get(r * MAX_COLS + c);
    return s ? [r, c, { ...cell, s }] : [r, c, cell];
  });
  sheet.id = old.id;
  sheet.name = old.name;
  sheet.rows = old.rows;
  sheet.cols = old.cols;
  // References name the chart's own sheet.
  if (old.name !== CHART_SHEET.name) sheet.charts = [renameRefs(sheet.charts![0]!, CHART_SHEET.name, old.name)];
  const out: ChartValue = { version: 1, sheets: [sheet] };
  return isChartValue(out) ? out : next;
}

function renameRefs(chart: Chart, from: string, to: string): Chart {
  const prefix = `${quoteSheetName(from)}!`;
  const swap = (ref: string) => (ref.startsWith(prefix) ? `${quoteSheetName(to)}!${ref.slice(prefix.length)}` : ref);
  const out: Chart = { ...chart, series: chart.series.map((s) => ({ ...s, values: swap(s.values), ...(s.name ? { name: swap(s.name) } : {}), ...(s.x ? { x: swap(s.x) } : {}) })) };
  if (chart.categories) out.categories = swap(chart.categories);
  return out;
}

export interface ChartPatch {
  type?: ChartType;
  stacking?: Chart['stacking'] | null;
  title?: string | null;
  legend?: Chart['legend'];
  xTitle?: string | null;
  yTitle?: string | null;
  /** Series colours by position; null goes back to the theme's accent. */
  colors?: (string | null)[];
}

/** A chart value with its chart's look changed (type, stacking, titles, legend, series colours); the data stays. */
export function setChartOptions(value: ChartValue, patch: ChartPatch): ChartValue {
  const at = chartOf(value);
  if (!at) return value;
  const chart: Chart = { ...at.chart, series: at.chart.series.map((s) => ({ ...s })) };
  if (patch.type) chart.type = patch.type;
  if (patch.legend) chart.legend = patch.legend;
  for (const key of ['title', 'xTitle', 'yTitle'] as const) {
    const v = patch[key];
    if (v === null || v === '') delete chart[key];
    else if (v !== undefined) chart[key] = v.slice(0, CHART_LIMITS.title);
  }
  if (patch.stacking === null) delete chart.stacking;
  else if (patch.stacking) chart.stacking = patch.stacking;
  if (chart.stacking && chart.type !== 'column' && chart.type !== 'bar' && chart.type !== 'area') delete chart.stacking;
  patch.colors?.forEach((c, i) => {
    const s = chart.series[i];
    if (!s) return;
    if (c && /^#[0-9a-fA-F]{6}$/.test(c)) s.color = c.toLowerCase();
    else if (c === null) delete s.color;
  });
  // Scatter needs x values, and the others categories: both are the first column of the data.
  if (chart.type === 'scatter' && !chart.series.some((s) => s.x) && chart.categories) {
    for (const s of chart.series) s.x = chart.categories;
    delete chart.categories;
  } else if (chart.type !== 'scatter' && !chart.categories && chart.series[0]?.x) {
    chart.categories = chart.series[0].x;
    for (const s of chart.series) delete s.x;
  }
  const out: ChartValue = { ...value, sheets: value.sheets.map((s, i) => (i === 0 ? { ...s, charts: [chart] } : s)) };
  return isChartValue(out) ? out : value;
}

/** Whether every data reference of a chart value's chart resolves inside its workbook. */
export function chartRefsResolve(value: ChartValue): boolean {
  const at = chartOf(value);
  if (!at) return false;
  const engine = chartEngine(value);
  return at.chart.series.length > 0 && chartRefs(at.chart).filter((r) => !/^"/.test(r)).every((r) => resolveRef(engine, r, at.sheetId) !== null);
}
