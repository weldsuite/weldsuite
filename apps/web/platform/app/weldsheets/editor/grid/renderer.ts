import { colToLetters, fitGeneral, formatValue, isError, type BorderSide, type CellStyle, type Chart, type Range, type Scalar, type Sheet } from '@weldsuite/sheets-engine';
import { CHART_HANDLES, chartClip, chartFrameClip, chartRect, handleCenter, HANDLE_RADIUS } from '../charts/chart-geometry';
import { drawChart, type ChartPaint } from '../charts/draw-chart';
import type { SheetController } from '../model/sheet-controller';
import { primaryRange, type Selection } from '../model/selection';
import { colLeft, hiddenMarkers, panes, rangeRect, rowTop, type GridLayout, type Rect, type Segment } from './geometry';
import { defaultTextColor, isBlack, ownTextColor, type GridTheme } from './theme';

const DEFAULT_FONT_FAMILY = 'Arial';
const DEFAULT_FONT_PT = 10;
const CELL_PADDING = 4;
/** How far left of the viewport to look for text that overflows into it. */
const OVERFLOW_LOOKBEHIND = 30;

export type HAlign = 'left' | 'center' | 'right';

/** A formula reference to outline while a formula is being edited. */
export interface RefHighlight {
  range: Range;
  color: string;
}

/** Where someone else is on this sheet. */
export interface RemoteCursor {
  name: string;
  color: string;
  ranges: Range[];
  active: { row: number; col: number };
  /** Draw their name above their cell (briefly after they move, or on hover). */
  showName: boolean;
  /** Outline the whole ranges, not only the active cell (an agent points at all of them). */
  outline?: boolean;
}

export interface RenderState {
  layout: GridLayout;
  controller: SheetController;
  theme: GridTheme;
  selection: Selection;
  /** The cell being edited (its text is drawn by the DOM editor). */
  editing: { row: number; col: number } | null;
  highlights: RefHighlight[];
  /** Other people in a co-edited sheet. */
  remote?: RemoteCursor[];
  /** A chart being moved or resized, drawn where it would land. */
  chartPreview?: Chart | null;
  /** Shown in a chart with nothing to plot. */
  emptyChartLabel?: string;
  /** Where a dragged fill handle or a moved block of cells would land: a dashed outline. */
  dropRange?: Range | null;
  /** What the last cell of a fill being dragged gets, shown next to it. */
  fillHint?: string | null;
  /** The row or column boundary dragged headers would be moved to. */
  dimDrop?: { axis: 'row' | 'col'; at: number } | null;
}

export function fontFor(style: CellStyle | undefined): string {
  const pt = style?.fontSize ?? DEFAULT_FONT_PT;
  const px = (pt * 4) / 3;
  const weight = style?.bold ? 'bold ' : '';
  const italic = style?.italic ? 'italic ' : '';
  return `${italic}${weight}${px}px ${style?.fontFamily ?? DEFAULT_FONT_FAMILY}`;
}

let measureCanvas: HTMLCanvasElement | null = null;

/** Width in CSS pixels of one line of `text` in a cell's font. */
export function measureText(text: string, style: CellStyle | undefined): number {
  measureCanvas ??= document.createElement('canvas');
  const ctx = measureCanvas.getContext('2d');
  if (!ctx) return 0;
  ctx.font = fontFor(style);
  return ctx.measureText(text).width;
}

/** Draws the whole visible grid. The canvas is already scaled for devicePixelRatio. */
export function renderGrid(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, theme } = state;
  ctx.fillStyle = theme.cellBackground;
  ctx.fillRect(0, 0, layout.width, layout.height);

  const rowGroups = splitFrozen(layout.rows, layout.frozenRows);
  const colGroups = splitFrozen(layout.cols, layout.frozenCols);
  for (const rows of rowGroups) {
    for (const cols of colGroups) {
      const clip = paneClip(layout, rows, cols);
      if (!clip) continue;
      withClip(ctx, clip, () => drawPane(ctx, state, rows, cols));
    }
  }
  // Over the cells, but under the selection, its handle and the charts.
  drawFreezeLines(ctx, state);
  for (const clip of panes(layout)) {
    withClip(ctx, clip, () => {
      drawFilterButtons(ctx, state);
      drawFindHits(ctx, state);
      drawRemote(ctx, state, clip);
      drawHighlights(ctx, state);
      drawSelection(ctx, state);
      drawCopied(ctx, state);
      drawDropRange(ctx, state);
    });
  }
  drawFillHandle(ctx, state);
  drawCharts(ctx, state);
  drawHeaders(ctx, state);
  drawChartFrame(ctx, state);
  drawDimDrop(ctx, state);
  drawFillHint(ctx, state);
}

function splitFrozen(segments: Segment[], frozen: number): Segment[][] {
  const head = segments.filter((s) => s.index < frozen);
  const body = segments.filter((s) => s.index >= frozen);
  return head.length ? [head, body] : [body];
}

function paneClip(layout: GridLayout, rows: Segment[], cols: Segment[]): Rect | null {
  const frozenRows = rows[0] !== undefined && rows[0].index < layout.frozenRows;
  const frozenCols = cols[0] !== undefined && cols[0].index < layout.frozenCols;
  const y = frozenRows ? layout.colHeaderHeight : layout.colHeaderHeight + layout.frozenHeight;
  const x = frozenCols ? layout.rowHeaderWidth : layout.rowHeaderWidth + layout.frozenWidth;
  const h = frozenRows ? layout.frozenHeight : layout.height - y;
  const w = frozenCols ? layout.frozenWidth : layout.width - x;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

function withClip(ctx: CanvasRenderingContext2D, clip: Rect, draw: () => void): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(clip.x, clip.y, clip.w, clip.h);
  ctx.clip();
  draw();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

function drawPane(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  if (rows.length === 0 || cols.length === 0) return;
  const sheet = state.controller.sheet;
  if (sheet.dataTables.length) drawTableBands(ctx, state, rows, cols);
  // Fills go over the gridlines, as in every spreadsheet.
  if (sheet.props.gridlines !== false) drawGridlines(ctx, state.theme, rows, cols);
  drawFills(ctx, state, rows, cols);
  const merges = visibleMerges(sheet, rows, cols);
  for (const m of merges) drawMergeBackground(ctx, state, m);
  drawTexts(ctx, state, rows, cols);
  for (const m of merges) drawCellText(ctx, state, m.r1, m.c1, rangeRect(state.layout, sheet, m), m);
  drawBorders(ctx, state, rows, cols);
  if (sheet.comments.length) drawCommentMarks(ctx, state, rows, cols);
  drawStatusMarks(ctx, state, rows, cols);
  if (sheet.dataTables.length) drawTableLines(ctx, state, rows, cols);
}

/** The visible part of a connected table's columns in this pane: its left and right edge, or null. */
function tableSpan(range: Range, cols: Segment[]): [number, number] | null {
  const inside = cols.filter((c) => c.index >= range.c1 && c.index <= range.c2);
  if (inside.length === 0) return null;
  const last = inside[inside.length - 1]!;
  return [inside[0]!.start, last.start + last.size];
}

/**
 * Connected tables drawn as tables: a tinted header row and every other
 * record banded. A cell's own fill draws over them.
 */
function drawTableBands(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  for (const { range } of state.controller.sheet.dataTables) {
    const span = tableSpan(range, cols);
    if (!span) continue;
    for (const r of rows) {
      const fill = tableRowFill(state.theme, range, r.index);
      if (!fill) continue;
      ctx.fillStyle = fill;
      ctx.fillRect(span[0], r.start, span[1] - span[0], r.size);
    }
  }
}

/** A connected table's fill for one row: its header's, a banded record's, or none. */
function tableRowFill(theme: GridTheme, range: Range, row: number): string | null {
  if (row < range.r1 || row > range.r2) return null;
  if (row === range.r1) return theme.tableHeader;
  return (row - range.r1) % 2 === 0 ? theme.tableBand : null;
}

/** A line under each connected table's header row. */
function drawTableLines(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  ctx.strokeStyle = state.theme.tableLine;
  ctx.lineWidth = 1;
  for (const { range } of state.controller.sheet.dataTables) {
    const header = rows.find((r) => r.index === range.r1);
    const span = header && tableSpan(range, cols);
    if (!header || !span) continue;
    const y = Math.round(header.start + header.size) - 0.5;
    ctx.beginPath();
    ctx.moveTo(span[0], y);
    ctx.lineTo(span[1], y);
    ctx.stroke();
  }
}

/** A corner on cells with a comment thread: orange while one is open, grey when all are resolved. */
function drawCommentMarks(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  for (const r of rows) {
    for (const c of cols) {
      const open = state.controller.commentAt(r.index, c.index);
      if (open === undefined) continue;
      const right = c.start + c.size - 1;
      ctx.fillStyle = open ? '#f29900' : state.theme.headerText;
      ctx.beginPath();
      ctx.moveTo(right - 7, r.start);
      ctx.lineTo(right, r.start);
      ctx.lineTo(right, r.start + 7);
      ctx.closePath();
      ctx.fill();
    }
  }
}

/** The cell's style with any conditional formatting on top. */
function cellStyle(state: RenderState, row: number, col: number): CellStyle | undefined {
  const style = state.controller.cellStyle(row, col);
  const conditional = state.controller.conditionalStyle(row, col);
  return conditional ? { ...style, ...conditional } : style;
}

/** Cell fills, on whole pixels so each covers its own gridlines; a merged cell's is drawn as one (`drawMergeBackground`). */
function drawFills(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  const sheet = state.controller.sheet;
  for (const r of rows) {
    const top = Math.round(r.start);
    const height = Math.round(r.start + r.size) - top;
    for (const c of cols) {
      const fill = cellStyle(state, r.index, c.index)?.fill;
      if (!fill || (sheet.merges.length && sheet.mergeAt(r.index, c.index))) continue;
      const left = Math.round(c.start);
      ctx.fillStyle = fill;
      ctx.fillRect(left, top, Math.round(c.start + c.size) - left, height);
    }
  }
}

function drawGridlines(ctx: CanvasRenderingContext2D, theme: GridTheme, rows: Segment[], cols: Segment[]): void {
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const left = cols[0]!.start;
  const right = cols[cols.length - 1]!.start + cols[cols.length - 1]!.size;
  ctx.strokeStyle = theme.gridline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const r of rows) {
    const y = Math.round(r.start + r.size) - 0.5;
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
  }
  for (const c of cols) {
    const x = Math.round(c.start + c.size) - 0.5;
    ctx.moveTo(x, first.start);
    ctx.lineTo(x, last.start + last.size);
  }
  ctx.stroke();
}

function visibleMerges(sheet: Sheet, rows: Segment[], cols: Segment[]): Range[] {
  if (sheet.merges.length === 0) return [];
  const r1 = rows[0]!.index;
  const r2 = rows[rows.length - 1]!.index;
  const c1 = cols[0]!.index;
  const c2 = cols[cols.length - 1]!.index;
  return sheet.merges.filter((m) => m.r1 <= r2 && m.r2 >= r1 && m.c1 <= c2 && m.c2 >= c1);
}

function drawMergeBackground(ctx: CanvasRenderingContext2D, state: RenderState, m: Range): void {
  const rect = rangeRect(state.layout, state.controller.sheet, m);
  const fill = cellStyle(state, m.r1, m.c1)?.fill;
  // Without a fill the gridlines on its right and bottom edge stay.
  const edge = fill ? 0 : 1;
  ctx.fillStyle = fill ?? state.theme.cellBackground;
  ctx.fillRect(rect.x, rect.y, rect.w - edge, rect.h - edge);
}

function drawTexts(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  const sheet = state.controller.sheet;
  const firstCol = cols[0]!;
  for (const r of rows) {
    drawOverflowFromLeft(ctx, state, r, firstCol);
    for (const c of cols) {
      if (sheet.merges.length && sheet.mergeAt(r.index, c.index)) continue;
      drawCellText(ctx, state, r.index, c.index, { x: c.start, y: r.start, w: c.size, h: r.size });
    }
  }
}

/** Text in a cell left of the viewport may run into the first visible column. */
function drawOverflowFromLeft(ctx: CanvasRenderingContext2D, state: RenderState, r: Segment, first: Segment): void {
  const sheet = state.controller.sheet;
  if (first.index === 0 || first.index === state.layout.frozenCols) return;
  const engine = state.controller.engine;
  let x = first.start;
  for (let col = first.index - 1; col >= Math.max(0, first.index - OVERFLOW_LOOKBEHIND); col--) {
    x -= sheet.cols.sizeOf(col);
    if (engine.getValue(sheet.id, r.index, col) === null) continue;
    drawCellText(ctx, state, r.index, col, { x, y: r.start, w: sheet.cols.sizeOf(col), h: r.size });
    return;
  }
}

/** Where a cell's text goes: as set, else by its value (numbers right, booleans and errors centred, text left). */
export function horizontalAlign(style: CellStyle | undefined, value: Scalar): HAlign {
  if (style?.hAlign === 'center' || style?.hAlign === 'right' || style?.hAlign === 'left') return style.hAlign;
  if (typeof value === 'number') return 'right';
  if (typeof value === 'boolean' || isError(value)) return 'center';
  return 'left';
}

function drawCellText(ctx: CanvasRenderingContext2D, state: RenderState, row: number, col: number, cell: Rect, merge?: Range): void {
  const editing = state.editing;
  if (editing && editing.row === row && editing.col === col) return;
  const value = state.controller.engine.getValue(state.controller.sheet.id, row, col);
  const decorated = drawValidationDecor(ctx, state, row, col, cell, value);
  if (!decorated || value === null) return;
  const rect = besideFilterButton(state, row, merge?.c2 ?? col, cell, decorated);
  const style = cellStyle(state, row, col);
  const display = state.controller.displayText(row, col);
  if (!display.text) return;

  ctx.font = fontFor(style);
  ctx.fillStyle = ownTextColor(display.color ?? style?.color, style?.fill, state.theme.dark) ?? defaultTextColor(style?.fill, state.theme);
  const align = horizontalAlign(style, value);
  const indent = (style?.indent ?? 0) * 9;

  if (style?.wrap === 'wrap') {
    drawWrapped(ctx, display.text, rect, align, style);
    return;
  }

  let text = display.text;
  const width = ctx.measureText(text).width;
  let clip = rect;
  if (width + CELL_PADDING * 2 + indent > rect.w) {
    if (typeof value === 'number') {
      const room = rect.w - CELL_PADDING * 2 - indent;
      // Without a number format of its own, a number drops decimals to fit; one that still doesn't shows as ###.
      text =
        fitGeneral(value, style?.numFmt, state.controller.options.locale, (s) => ctx.measureText(s).width <= room) ??
        '#'.repeat(Math.max(1, Math.floor(room / ctx.measureText('#').width)));
    } else if (style?.wrap !== 'clip' && !merge && rect === cell) {
      // Beside a dropdown arrow or a filter button (less room than the cell has) text stops there instead.
      const over = overflowRect(state, row, col, rect, align, width + CELL_PADDING * 2 + indent);
      clip = over.rect;
      if (state.controller.sheet.props.gridlines !== false) {
        ctx.save();
        clearGridlines(ctx, state, row, over.crossed, rect);
        ctx.restore();
      }
    }
  }
  const y = textBaseline(rect, style);
  const x = alignedX(ctx, text, rect, align, indent);
  withClip(ctx, { x: clip.x, y: clip.y, w: clip.w - 1, h: clip.h - 1 }, () => {
    ctx.fillText(text, x, y);
    decorate(ctx, style, x, y, ctx.measureText(text).width);
  });
}

/** Takes away the gridlines text runs over: the right edge of each column in `cols` (their cells are empty). */
function clearGridlines(ctx: CanvasRenderingContext2D, state: RenderState, row: number, cols: { col: number; right: number }[], rect: Rect): void {
  const top = Math.round(rect.y);
  const height = Math.round(rect.y + rect.h) - 1 - top;
  const tables = state.controller.sheet.dataTables;
  for (const { col, right } of cols) {
    const x = Math.round(right) - 1;
    const fills = [state.theme.cellBackground];
    for (const { range } of tables) {
      const band = col >= range.c1 && col <= range.c2 ? tableRowFill(state.theme, range, row) : null;
      if (band) fills.push(band);
    }
    const own = cellStyle(state, row, col)?.fill;
    if (own) fills.push(own);
    for (const fill of fills) {
      ctx.fillStyle = fill;
      ctx.fillRect(x, top, 1, height);
    }
  }
}

const CHECKBOX_SIZE = 14;
const DROPDOWN_WIDTH = 16;
/** Size of the filter button in a filter's header cells. */
export const FILTER_BUTTON = 16;

/** Where a cell's checkbox is (centred), for drawing and for clicks. */
export function checkboxRect(cell: Rect): Rect {
  return { x: cell.x + (cell.w - CHECKBOX_SIZE) / 2, y: cell.y + (cell.h - CHECKBOX_SIZE) / 2, w: CHECKBOX_SIZE, h: CHECKBOX_SIZE };
}

/** Where a list cell's dropdown arrow is (right edge), for drawing and for clicks. */
export function dropdownRect(cell: Rect): Rect {
  return { x: cell.x + cell.w - DROPDOWN_WIDTH - 1, y: cell.y, w: DROPDOWN_WIDTH, h: cell.h };
}

/** The part of a cell its text may use next to the filter button, when it has one. */
function besideFilterButton(state: RenderState, row: number, col: number, cell: Rect, rect: Rect): Rect {
  if (!hasFilterButton(state.controller.sheet, row, col)) return rect;
  return { ...rect, w: Math.max(0, Math.min(rect.x + rect.w, filterButtonRect(cell).x) - rect.x) };
}

/** Whether a cell is in the header row of the sheet's filter, where its button is. */
export function hasFilterButton(sheet: Sheet, row: number, col: number): boolean {
  const range = sheet.filter?.range;
  return !!range && row === range.r1 && col >= range.c1 && col <= range.c2;
}

/** Where the filter button of a header cell is (right edge). */
export function filterButtonRect(cell: Rect): Rect {
  return { x: cell.x + cell.w - FILTER_BUTTON - 3, y: cell.y + (cell.h - FILTER_BUTTON) / 2, w: FILTER_BUTTON, h: FILTER_BUTTON };
}

/**
 * What a validation rule draws in a cell: a checkbox (which replaces the
 * text), a dropdown arrow, a mark on an invalid value. Returns the space left
 * for the text, or null when the cell is done.
 */
function drawValidationDecor(ctx: CanvasRenderingContext2D, state: RenderState, row: number, col: number, cell: Rect, value: Scalar): Rect | null {
  const rule = state.controller.validationAt(row, col);
  if (!rule) return cell;
  if (rule.criteria.type === 'checkbox' && (value === null || typeof value === 'boolean')) {
    drawCheckbox(ctx, state, cell, value === true);
    return null;
  }
  let rect = cell;
  if (rule.dropdown && (rule.criteria.type === 'list' || rule.criteria.type === 'listRange')) {
    drawDropdownArrow(ctx, state, cell, cellStyle(state, row, col));
    rect = { ...cell, w: Math.max(0, cell.w - DROPDOWN_WIDTH) };
  }
  return rect;
}

function drawCheckbox(ctx: CanvasRenderingContext2D, state: RenderState, cell: Rect, checked: boolean): void {
  const box = checkboxRect(cell);
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = checked ? state.theme.selectionBorder : state.theme.headerText;
  ctx.fillStyle = checked ? state.theme.selectionBorder : state.theme.cellBackground;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, 2);
  ctx.fill();
  ctx.stroke();
  if (checked) {
    ctx.strokeStyle = state.theme.cellBackground;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(box.x + 3, box.y + 7);
    ctx.lineTo(box.x + 6, box.y + 10);
    ctx.lineTo(box.x + 11, box.y + 4);
    ctx.stroke();
  }
  ctx.restore();
}

/** The middle of a list cell's arrow: beside its text, which in a tall row is at the bottom (or where it is aligned). */
export function dropdownArrowCenter(cell: Rect, style: CellStyle | undefined): [number, number] {
  const r = dropdownRect(cell);
  const px = ((style?.fontSize ?? DEFAULT_FONT_PT) * 4) / 3;
  return [r.x + r.w / 2, textBaseline(cell, style) - px * 0.35];
}

function drawDropdownArrow(ctx: CanvasRenderingContext2D, state: RenderState, cell: Rect, style: CellStyle | undefined): void {
  const [cx, cy] = dropdownArrowCenter(cell, style);
  // On a coloured cell the arrow is as dark or light as the text there.
  ctx.fillStyle = style?.fill ? defaultTextColor(style.fill, state.theme) : state.theme.headerText;
  ctx.beginPath();
  ctx.moveTo(cx - 4, cy - 2);
  ctx.lineTo(cx + 4, cy - 2);
  ctx.lineTo(cx, cy + 3);
  ctx.closePath();
  ctx.fill();
}

/** Size of the red corner marks. */
const MARK_SIZE = 8;

/** A red corner on a value its validation rule refuses (top right, over the dropdown arrow's cell). */
function drawInvalidMark(ctx: CanvasRenderingContext2D, color: string, cell: Rect): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cell.x + cell.w - 1 - MARK_SIZE, cell.y);
  ctx.lineTo(cell.x + cell.w - 1, cell.y);
  ctx.lineTo(cell.x + cell.w - 1, cell.y + MARK_SIZE);
  ctx.closePath();
  ctx.fill();
}

/** A red corner on an error value (top left, so it never meets a comment's or an invalid value's corner at the top right). */
function drawErrorMark(ctx: CanvasRenderingContext2D, color: string, cell: Rect): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(cell.x, cell.y);
  ctx.lineTo(cell.x + MARK_SIZE, cell.y);
  ctx.lineTo(cell.x, cell.y + MARK_SIZE);
  ctx.closePath();
  ctx.fill();
}

/** Corner marks for errors and refused values, drawn over borders so nothing hides them. */
function drawStatusMarks(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  const hasRules = state.controller.sheet.validations.length > 0;
  for (const r of rows) {
    for (const c of cols) drawStatusMark(ctx, state, r, c, hasRules);
  }
}

/** One cell's corner mark, on a merge's top-left cell only (its corner is the merge's). */
function drawStatusMark(ctx: CanvasRenderingContext2D, state: RenderState, r: Segment, c: Segment, hasRules: boolean): void {
  const { controller, theme } = state;
  const sheet = controller.sheet;
  const merge = sheet.merges.length ? sheet.mergeAt(r.index, c.index) : undefined;
  if (merge && (merge.r1 !== r.index || merge.c1 !== c.index)) return;
  const value = controller.engine.getValue(sheet.id, r.index, c.index);
  if (value === null) return;
  const cell = merge ? rangeRect(state.layout, sheet, merge) : { x: c.start, y: r.start, w: c.size, h: r.size };
  if (isError(value)) drawErrorMark(ctx, theme.errorMark, cell);
  else if (hasRules && controller.isInvalid(r.index, c.index)) drawInvalidMark(ctx, theme.errorMark, cell);
}

/** Find: a tint over every match in view, a stronger one on the current match. */
function drawFindHits(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const hits = state.controller.findHits;
  if (!hits) return;
  const { layout, theme } = state;
  for (const r of layout.rows) {
    for (const c of layout.cols) {
      const key = `${r.index}:${c.index}`;
      if (!hits.cells.has(key)) continue;
      ctx.fillStyle = key === hits.current ? theme.findCurrent : theme.findHit;
      ctx.fillRect(c.start, r.start, c.size - 1, r.size - 1);
    }
  }
}

/** Filter buttons in the header row of the sheet's filter; a column that filters gets a filled one. */
function drawFilterButtons(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const sheet = state.controller.sheet;
  const filter = sheet.filter;
  if (!filter) return;
  const row = filter.range.r1;
  for (const c of state.layout.cols) {
    if (c.index < filter.range.c1 || c.index > filter.range.c2) continue;
    const cell = rangeRect(state.layout, sheet, { r1: row, c1: c.index, r2: row, c2: c.index });
    if (cell.h <= 0) continue;
    const b = filterButtonRect(cell);
    const active = filter.columns.some((fc) => fc.col === c.index && (fc.hiddenValues?.length || fc.condition));
    ctx.fillStyle = active ? state.theme.selectionBorder : state.theme.headerBackground;
    ctx.strokeStyle = active ? state.theme.selectionBorder : state.theme.headerBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(b.x, b.y, b.w, b.h, 3);
    ctx.fill();
    ctx.stroke();
    // A funnel: three lines, each shorter than the one above.
    ctx.strokeStyle = active ? state.theme.cellBackground : state.theme.headerText;
    ctx.lineWidth = 1.5;
    for (const [i, half] of [4.5, 3, 1.5].entries()) {
      const y = b.y + 5 + i * 3;
      ctx.beginPath();
      ctx.moveTo(b.x + b.w / 2 - half, y);
      ctx.lineTo(b.x + b.w / 2 + half, y);
      ctx.stroke();
    }
  }
}

function alignedX(ctx: CanvasRenderingContext2D, text: string, rect: Rect, align: HAlign, indent: number): number {
  const width = ctx.measureText(text).width;
  if (align === 'right') return rect.x + rect.w - CELL_PADDING - width - indent;
  if (align === 'center') return rect.x + (rect.w - width) / 2;
  return rect.x + CELL_PADDING + indent;
}

/** The baseline of one line of text in a cell (the cell editor puts its text there too). */
export function textBaseline(rect: Pick<Rect, 'y' | 'h'>, style: CellStyle | undefined): number {
  const px = ((style?.fontSize ?? DEFAULT_FONT_PT) * 4) / 3;
  if (style?.vAlign === 'top') return rect.y + CELL_PADDING + px * 0.85;
  if (style?.vAlign === 'middle') return rect.y + rect.h / 2 + px * 0.35;
  // Large text hangs further below its baseline than the padding has room for.
  return rect.y + rect.h - Math.max(CELL_PADDING, px * 0.22) - 1;
}

/** Underline and strikethrough, which canvas text has no setting for. */
function decorate(ctx: CanvasRenderingContext2D, style: CellStyle | undefined, x: number, y: number, width: number): void {
  if (!style?.underline && !style?.strike) return;
  const px = ((style.fontSize ?? DEFAULT_FONT_PT) * 4) / 3;
  ctx.strokeStyle = ctx.fillStyle as string;
  ctx.lineWidth = Math.max(1, px / 14);
  ctx.beginPath();
  if (style.underline) {
    ctx.moveTo(x, y + 2);
    ctx.lineTo(x + width, y + 2);
  }
  if (style.strike) {
    ctx.moveTo(x, y - px * 0.3);
    ctx.lineTo(x + width, y - px * 0.3);
  }
  ctx.stroke();
}

/**
 * Text spills over empty neighbours in the direction it is aligned, as in
 * Excel: the space it gets, and the columns whose right edge it crosses.
 */
function overflowRect(
  state: RenderState,
  row: number,
  col: number,
  rect: Rect,
  align: string,
  needed: number,
): { rect: Rect; crossed: { col: number; right: number }[] } {
  const sheet = state.controller.sheet;
  const engine = state.controller.engine;
  const free = (c: number) => c >= 0 && c < sheet.colCount && engine.getValue(sheet.id, row, c) === null && !sheet.mergeAt(row, c);
  let left = rect.x;
  let right = rect.x + rect.w;
  const crossed: { col: number; right: number }[] = [];
  const grow = (dir: 1 | -1) => {
    let c = col + dir;
    while (right - left < needed && free(c)) {
      const size = sheet.cols.sizeOf(c);
      if (dir > 0) {
        if (size > 0) crossed.push({ col: c - 1, right });
        right += size;
      } else {
        if (size > 0) crossed.push({ col: c, right: left });
        left -= size;
      }
      c += dir;
    }
  };
  if (align === 'left') grow(1);
  else if (align === 'right') grow(-1);
  else {
    grow(1);
    grow(-1);
  }
  return { rect: { x: left, y: rect.y, w: right - left, h: rect.h }, crossed };
}

function drawWrapped(ctx: CanvasRenderingContext2D, text: string, rect: Rect, align: HAlign, style: CellStyle | undefined): void {
  const lines = wrapLines(ctx, text, rect.w - CELL_PADDING * 2);
  const { px, lineHeight, top } = wrappedBox(rect.h, lines.length, style);
  let y = rect.y + top + px * 0.85;
  withClip(ctx, { x: rect.x, y: rect.y, w: rect.w - 1, h: rect.h - 1 }, () => {
    for (const line of lines) {
      ctx.fillText(line, alignedX(ctx, line, rect, align, 0), y);
      y += lineHeight;
    }
  });
}

/** The font size, line height and top of `lines` lines of wrapped text in a cell `height` tall (the cell editor puts its text there too). */
export function wrappedBox(height: number, lines: number, style: CellStyle | undefined): { px: number; lineHeight: number; top: number } {
  const px = ((style?.fontSize ?? DEFAULT_FONT_PT) * 4) / 3;
  const lineHeight = px * 1.25;
  if (style?.vAlign === 'top') return { px, lineHeight, top: CELL_PADDING };
  const spare = height - lines * lineHeight;
  return { px, lineHeight, top: Math.max(CELL_PADDING, style?.vAlign === 'middle' ? spare / 2 : spare - CELL_PADDING) };
}

interface TextMeasurer {
  measureText(t: string): { width: number };
}

/** Text broken into lines of at most `width`: at spaces, and inside a word that is wider than a line itself (a link). */
export function wrapLines(ctx: TextMeasurer, text: string, width: number): string[] {
  const fits = (t: string) => ctx.measureText(t).width <= width;
  return text.split('\n').flatMap((paragraph) => wrapParagraph(paragraph, fits));
}

function wrapParagraph(paragraph: string, fits: (t: string) => boolean): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of paragraph.split(' ')) {
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) out.push(line);
    const pieces = breakWord(word, fits);
    line = pieces.pop()!;
    out.push(...pieces);
  }
  out.push(line);
  return out;
}

/** A word in pieces that each fit on a line: the word itself when it does. */
function breakWord(word: string, fits: (t: string) => boolean): string[] {
  const pieces: string[] = [];
  let rest = word;
  while (rest.length > 1 && !fits(rest)) {
    const at = breakAt(rest, fits);
    if (at >= rest.length) break;
    pieces.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  pieces.push(rest);
  return pieces;
}

/** How many characters of a too wide word fit on a line: one at least, and never half of a pair (an emoji). */
function breakAt(word: string, fits: (t: string) => boolean): number {
  let lo = 1;
  let hi = word.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(word.slice(0, mid))) lo = mid;
    else hi = mid - 1;
  }
  const splitsPair = /[\uD800-\uDBFF]/.test(word[lo - 1]!) && /[\uDC00-\uDFFF]/.test(word[lo] ?? '');
  if (!splitsPair) return lo;
  return lo > 1 ? lo - 1 : lo + 1;
}

const BORDER_WIDTH: Record<BorderSide['style'], number> = { thin: 1, dashed: 1, dotted: 1, medium: 2, thick: 3, double: 3 };
const BORDER_DASH: Record<BorderSide['style'], number[]> = {
  thin: [],
  dashed: [4, 2],
  dotted: [1, 2],
  medium: [],
  thick: [],
  double: [],
};

function drawBorders(ctx: CanvasRenderingContext2D, state: RenderState, rows: Segment[], cols: Segment[]): void {
  for (const r of rows) {
    for (const c of cols) drawCellBorders(ctx, state, r, c);
  }
}

function drawCellBorders(ctx: CanvasRenderingContext2D, state: RenderState, r: Segment, c: Segment): void {
  const style = cellStyle(state, r.index, c.index);
  if (!style || !(style.borderTop || style.borderRight || style.borderBottom || style.borderLeft)) return;
  const sheet = state.controller.sheet;
  const { start: x, size: w } = c;
  const { start: y, size: h } = r;
  const sides = outerSides(sheet.merges.length ? sheet.mergeAt(r.index, c.index) : undefined, r.index, c.index);
  if (sides.top) strokeSide(ctx, state, style.borderTop, x, y, x + w, y);
  if (sides.bottom) strokeSide(ctx, state, style.borderBottom, x, y + h, x + w, y + h);
  if (sides.left) strokeSide(ctx, state, style.borderLeft, x, y, x, y + h);
  if (sides.right) strokeSide(ctx, state, style.borderRight, x + w, y, x + w, y + h);
}

/** The sides of a cell that can carry a border: all of them, or in a merged cell only those on its outline. */
export function outerSides(merge: Range | undefined, row: number, col: number): { top: boolean; right: boolean; bottom: boolean; left: boolean } {
  if (!merge) return { top: true, right: true, bottom: true, left: true };
  return { top: row === merge.r1, right: col === merge.c2, bottom: row === merge.r2, left: col === merge.c1 };
}

/** A border's colour; the default (none, or black) is the theme's text colour, so it shows on a dark background. */
export function borderColor(color: string | undefined, theme: GridTheme): string {
  if (!color) return theme.text;
  if (theme.dark && isBlack(color)) return theme.text;
  return color;
}

function strokeSide(ctx: CanvasRenderingContext2D, state: RenderState, side: BorderSide | undefined, x1: number, y1: number, x2: number, y2: number): void {
  if (!side) return;
  ctx.strokeStyle = borderColor(side.color, state.theme);
  ctx.lineWidth = BORDER_WIDTH[side.style];
  ctx.setLineDash(BORDER_DASH[side.style]);
  ctx.beginPath();
  ctx.moveTo(Math.round(x1) - 0.5, Math.round(y1) - 0.5);
  ctx.lineTo(Math.round(x2) - 0.5, Math.round(y2) - 0.5);
  ctx.stroke();
  ctx.setLineDash([]);
}

// ---------------------------------------------------------------------------
// Selection, highlights, headers
// ---------------------------------------------------------------------------

function drawSelection(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, theme, selection } = state;
  const sheet = state.controller.sheet;
  const active = selection.active;
  const activeRange = sheet.mergeAt(active.row, active.col) ?? { r1: active.row, c1: active.col, r2: active.row, c2: active.col };
  const activeRect = rangeRect(layout, sheet, activeRange);

  // Tint the selection, leaving the active cell clear (even-odd clip around it).
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, layout.width, layout.height);
  ctx.rect(activeRect.x, activeRect.y, activeRect.w, activeRect.h);
  ctx.clip('evenodd');
  ctx.fillStyle = theme.selectionFill;
  for (const range of selection.ranges) {
    const rect = rangeRect(layout, sheet, range);
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.restore();

  ctx.strokeStyle = theme.selectionBorder;
  ctx.lineWidth = 1;
  for (const range of selection.ranges) {
    const rect = rangeRect(layout, sheet, range);
    ctx.strokeRect(rect.x - 0.5, rect.y - 0.5, rect.w, rect.h);
  }
  ctx.lineWidth = 2;
  ctx.strokeRect(activeRect.x, activeRect.y, activeRect.w - 1, activeRect.h - 1);
}

/** The fill handle on a single range, while it can be dragged. Drawn past the edge of its pane, so it stays whole against a freeze line. */
function drawFillHandle(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, theme, selection } = state;
  if (state.controller.readOnly || state.editing || selection.ranges.length !== 1) return;
  const range = primaryRange(selection);
  const [hx, hy] = fillHandleCenter(rangeRect(layout, state.controller.sheet, range));
  const x = layout.rowHeaderWidth + (range.c2 < layout.frozenCols ? 0 : layout.frozenWidth);
  const y = layout.colHeaderHeight + (range.r2 < layout.frozenRows ? 0 : layout.frozenHeight);
  withClip(ctx, { x, y, w: Math.max(0, layout.width - x), h: Math.max(0, layout.height - y) }, () => {
    ctx.fillStyle = theme.cellBackground;
    ctx.fillRect(hx - 4, hy - 4, 8, 8);
    ctx.fillStyle = theme.selectionBorder;
    ctx.fillRect(hx - 3, hy - 3, 6, 6);
  });
}

/** The middle of the fill handle on a range's rectangle (its bottom-right corner). */
export function fillHandleCenter(rect: Rect): [number, number] {
  return [rect.x + rect.w - 1, rect.y + rect.h - 1];
}

/** The range last copied or cut, in a dashed outline in the selection colour (until Escape, a paste of a cut or an edit). */
function drawCopied(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const copied = state.controller.copied;
  const sheet = state.controller.sheet;
  if (!copied || copied.sheetId !== sheet.id) return;
  const rect = rangeRect(state.layout, sheet, copied.range);
  ctx.strokeStyle = state.theme.selectionBorder;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(rect.x - 0.5, rect.y - 0.5, rect.w, rect.h);
  ctx.setLineDash([]);
}

function drawDropRange(ctx: CanvasRenderingContext2D, state: RenderState): void {
  if (!state.dropRange) return;
  const rect = rangeRect(state.layout, state.controller.sheet, state.dropRange);
  ctx.strokeStyle = state.theme.headerText;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(rect.x - 0.5, rect.y - 0.5, rect.w, rect.h);
  ctx.setLineDash([]);
}

/** A small label under the bottom-right of a fill being dragged. */
function drawFillHint(ctx: CanvasRenderingContext2D, state: RenderState): void {
  if (!state.fillHint || !state.dropRange) return;
  const rect = rangeRect(state.layout, state.controller.sheet, state.dropRange);
  ctx.font = `11px ${DEFAULT_FONT_FAMILY}`;
  const text = state.fillHint.length > 40 ? `${state.fillHint.slice(0, 39)}…` : state.fillHint;
  const w = ctx.measureText(text).width + 10;
  const x = Math.min(rect.x + rect.w + 4, state.layout.width - w - 2);
  const y = Math.min(rect.y + rect.h + 4, state.layout.height - 20);
  ctx.fillStyle = state.theme.text;
  ctx.fillRect(x, y, w, 18);
  ctx.fillStyle = state.theme.cellBackground;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 5, y + 9);
  ctx.textBaseline = 'alphabetic';
}

/** A thick line where dragged rows or columns would be put. */
function drawDimDrop(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const drop = state.dimDrop;
  if (!drop) return;
  const { layout } = state;
  const sheet = state.controller.sheet;
  ctx.fillStyle = state.theme.selectionBorder;
  if (drop.axis === 'col') ctx.fillRect(colLeft(layout, sheet, drop.at) - 2, 0, 4, layout.height);
  else ctx.fillRect(0, rowTop(layout, sheet, drop.at) - 2, layout.width, 4);
}

/** Other people: a tint over their selection, their active cell outlined, their name above it. */
function drawRemote(ctx: CanvasRenderingContext2D, state: RenderState, pane: Rect): void {
  const sheet = state.controller.sheet;
  for (const cursor of state.remote ?? []) {
    ctx.fillStyle = `${cursor.color}1f`;
    for (const range of cursor.ranges) {
      const rect = rangeRect(state.layout, sheet, range);
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    }
    const { row, col } = cursor.active;
    const cell = rangeRect(state.layout, sheet, sheet.mergeAt(row, col) ?? { r1: row, c1: col, r2: row, c2: col });
    const outlined = cursor.outline ? cursor.ranges.map((range) => rangeRect(state.layout, sheet, range)) : [cell];
    const rect = outlined[0] ?? cell;
    ctx.strokeStyle = cursor.color;
    ctx.lineWidth = 2;
    for (const box of outlined) ctx.strokeRect(box.x, box.y, box.w - 1, box.h - 1);
    if (cursor.showName) drawNameFlag(ctx, cursor, rect, pane.y);
  }
}

const FLAG_HEIGHT = 14;

function drawNameFlag(ctx: CanvasRenderingContext2D, cursor: RemoteCursor, cell: Rect, paneTop: number): void {
  ctx.font = `10px ${DEFAULT_FONT_FAMILY}`;
  const width = ctx.measureText(cursor.name).width + 8;
  // Above the cell, or inside its top when the cell is at the top of its pane.
  const y = cell.y - FLAG_HEIGHT >= paneTop ? cell.y - FLAG_HEIGHT : cell.y;
  const x = cell.x + cell.w - width;
  ctx.fillStyle = cursor.color;
  ctx.fillRect(x, y, width, FLAG_HEIGHT);
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(cursor.name, x + 4, y + FLAG_HEIGHT / 2);
  ctx.restore();
}

function drawHighlights(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const sheet = state.controller.sheet;
  for (const h of state.highlights) {
    const rect = rangeRect(state.layout, sheet, h.range);
    ctx.fillStyle = `${h.color}22`;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
    ctx.strokeStyle = h.color;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(rect.x, rect.y, rect.w - 1, rect.h - 1);
    ctx.setLineDash([]);
  }
}

// ---------------------------------------------------------------------------
// Charts
// ---------------------------------------------------------------------------

/** Charts float over the cells, in drawing order; the picked one gets a frame with handles. */
function drawCharts(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, controller, theme } = state;
  const sheet = controller.sheet;
  if (sheet.charts.length === 0) return;
  const paint: ChartPaint = {
    background: theme.cellBackground,
    text: theme.text,
    muted: theme.headerText,
    grid: theme.gridline,
    border: theme.headerBorder,
    format: (value, numFmt) => formatValue(value, numFmt, controller.options.locale).text,
    emptyLabel: state.emptyChartLabel ?? '',
  };
  for (const stored of sheet.charts) {
    const chart = state.chartPreview?.id === stored.id ? state.chartPreview : stored;
    const rect = chartRect(layout, sheet, chart);
    const clip = chartClip(layout, chart);
    if (rect.x > clip.x + clip.w || rect.y > clip.y + clip.h || rect.x + rect.w < clip.x || rect.y + rect.h < clip.y) continue;
    withClip(ctx, clip, () => drawChart(ctx, rect, chart, controller.chartData(stored), paint));
  }
}

/** The picked chart's frame and handles, over the headers: on a chart against them, the handles stay whole. */
function drawChartFrame(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, controller, theme } = state;
  const stored = controller.sheet.charts.find((c) => c.id === controller.selectedChart);
  if (!stored) return;
  const chart = state.chartPreview?.id === stored.id ? state.chartPreview : stored;
  const rect = chartRect(layout, controller.sheet, chart);
  withClip(ctx, chartFrameClip(layout, rect, chart), () => {
    ctx.strokeStyle = theme.selectionBorder;
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
    ctx.fillStyle = theme.cellBackground;
    ctx.lineWidth = 1.5;
    for (const handle of CHART_HANDLES) {
      const [x, y] = handleCenter(rect, handle);
      ctx.fillRect(x - HANDLE_RADIUS, y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
      ctx.strokeRect(x - HANDLE_RADIUS, y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
    }
  });
}

/** The lines under frozen rows and beside frozen columns, as far as the cells go (not through the add-rows bar). */
function drawFreezeLines(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, theme } = state;
  const sheet = state.controller.sheet;
  ctx.fillStyle = theme.freezeLine;
  if (layout.frozenRows > 0) {
    const right = Math.min(layout.width, colLeft(layout, sheet, sheet.colCount));
    ctx.fillRect(0, layout.colHeaderHeight + layout.frozenHeight - 2, right, 3);
  }
  if (layout.frozenCols > 0) {
    const bottom = Math.min(layout.height, rowTop(layout, sheet, sheet.rowCount));
    ctx.fillRect(layout.rowHeaderWidth + layout.frozenWidth - 2, 0, 3, bottom);
  }
}

function drawHeaders(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, theme, selection } = state;
  const selectedCols = (c: number) => selection.ranges.some((r) => c >= r.c1 && c <= r.c2);
  const selectedRows = (r: number) => selection.ranges.some((s) => r >= s.r1 && r <= s.r2);

  ctx.fillStyle = theme.headerBackground;
  ctx.fillRect(0, 0, layout.width, layout.colHeaderHeight);
  ctx.fillRect(0, 0, layout.rowHeaderWidth, layout.height);
  ctx.font = `12px ${DEFAULT_FONT_FAMILY}`;
  ctx.textAlign = 'center';

  // Scrolled headers are clipped to the area past the frozen ones, so a row
  // sliding under the frozen rows doesn't draw over their numbers.
  const colsStart = layout.rowHeaderWidth + layout.frozenWidth;
  const rowsStart = layout.colHeaderHeight + layout.frozenHeight;
  for (const c of layout.cols) {
    const frozen = c.index < layout.frozenCols;
    const clip = frozen
      ? { x: layout.rowHeaderWidth, y: 0, w: layout.frozenWidth, h: layout.colHeaderHeight }
      : { x: colsStart, y: 0, w: layout.width - colsStart, h: layout.colHeaderHeight };
    const rect = { x: c.start, y: 0, w: c.size, h: layout.colHeaderHeight };
    withClip(ctx, clip, () => drawHeaderCell(ctx, theme, rect, colToLetters(c.index), selectedCols(c.index)));
  }
  for (const r of layout.rows) {
    const frozen = r.index < layout.frozenRows;
    const clip = frozen
      ? { x: 0, y: layout.colHeaderHeight, w: layout.rowHeaderWidth, h: layout.frozenHeight }
      : { x: 0, y: rowsStart, w: layout.rowHeaderWidth, h: layout.height - rowsStart };
    const rect = { x: 0, y: r.start, w: layout.rowHeaderWidth, h: r.size };
    withClip(ctx, clip, () => drawHeaderCell(ctx, theme, rect, String(r.index + 1), selectedRows(r.index)));
  }
  ctx.textAlign = 'start';

  // Corner and header edges.
  ctx.fillStyle = theme.headerBackground;
  ctx.fillRect(0, 0, layout.rowHeaderWidth, layout.colHeaderHeight);
  ctx.strokeStyle = theme.headerBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, layout.colHeaderHeight - 0.5);
  ctx.lineTo(layout.width, layout.colHeaderHeight - 0.5);
  ctx.moveTo(layout.rowHeaderWidth - 0.5, 0);
  ctx.lineTo(layout.rowHeaderWidth - 0.5, layout.height);
  ctx.stroke();
  drawHiddenMarkers(ctx, state);
}

/** Two small triangles on the header boundary where rows or columns are hidden; clicking them shows the rows or columns again. */
function drawHiddenMarkers(ctx: CanvasRenderingContext2D, state: RenderState): void {
  const { layout, theme } = state;
  ctx.fillStyle = theme.headerText;
  for (const m of hiddenMarkers(layout, state.controller.sheet)) {
    const cx = layout.rowHeaderWidth / 2;
    const cy = layout.colHeaderHeight / 2;
    ctx.beginPath();
    if (m.axis === 'col') {
      if (m.pos < layout.rowHeaderWidth || m.pos > layout.width) continue;
      ctx.moveTo(m.pos - 1, cy - 4);
      ctx.lineTo(m.pos - 1, cy + 4);
      ctx.lineTo(m.pos - 5, cy);
      ctx.moveTo(m.pos + 1, cy - 4);
      ctx.lineTo(m.pos + 1, cy + 4);
      ctx.lineTo(m.pos + 5, cy);
    } else {
      if (m.pos < layout.colHeaderHeight || m.pos > layout.height) continue;
      ctx.moveTo(cx - 4, m.pos - 1);
      ctx.lineTo(cx + 4, m.pos - 1);
      ctx.lineTo(cx, m.pos - 5);
      ctx.moveTo(cx - 4, m.pos + 1);
      ctx.lineTo(cx + 4, m.pos + 1);
      ctx.lineTo(cx, m.pos + 5);
    }
    ctx.fill();
  }
}

function drawHeaderCell(ctx: CanvasRenderingContext2D, theme: GridTheme, rect: Rect, label: string, selected: boolean): void {
  if (selected) {
    ctx.fillStyle = theme.headerSelected;
    ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  }
  ctx.strokeStyle = theme.headerBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(Math.round(rect.x + rect.w) - 0.5, rect.y);
  ctx.lineTo(Math.round(rect.x + rect.w) - 0.5, rect.y + rect.h);
  ctx.moveTo(rect.x, Math.round(rect.y + rect.h) - 0.5);
  ctx.lineTo(rect.x + rect.w, Math.round(rect.y + rect.h) - 0.5);
  ctx.stroke();
  if (rect.w < 8 || rect.h < 8) return;
  ctx.fillStyle = selected ? theme.headerSelectedText : theme.headerText;
  ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 4);
}
