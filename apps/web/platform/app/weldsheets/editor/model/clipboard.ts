import {
  delocalizeFormula,
  MAX_COLS,
  MAX_ROWS,
  parseInput,
  rewriteRefs,
  translateFormula,
  type CellContent,
  type CellPatch,
  type Op,
  type Range,
  type Scalar,
  type Workbook,
} from '@weldsuite/sheets-engine';
import { clampToGrid, primaryRange } from './selection';
import { shownRows, shownRowsFrom } from './shown-rows';
import type { SheetController } from './sheet-controller';

/** What a copy remembers so a paste inside WeldSheets keeps formulas and formatting. */
interface InternalClip {
  text: string;
  /** The spreadsheet copied from: a cut only moves cells within it. */
  workbook: Workbook;
  sheetId: string;
  range: Range;
  /** The sheet's row each line of `cells` was read from: not every row of `range` when a filter hides some. */
  rows: number[];
  cells: { content: CellContent | null; style: string | null; value: Scalar }[][];
  cut: boolean;
}

/** How many rows and columns a sheet has. */
interface GridSize {
  rowCount: number;
  colCount: number;
}

let lastCopy: InternalClip | null = null;

export interface ClipboardPayload {
  text: string;
  html: string;
}

/** Copies (or cuts) the primary selection range: the rows a filter hides are left out. */
export function copySelection(ctl: SheetController, cut = false): ClipboardPayload {
  const sheet = ctl.sheet;
  const used = ctl.engine.usedRange(sheet.id);
  let range = clampToGrid(primaryRange(ctl.selection), sheet.rowCount, sheet.colCount);
  if (used) range = { ...range, r2: Math.min(range.r2, Math.max(used.r2, range.r1)), c2: Math.min(range.c2, Math.max(used.c2, range.c1)) };
  const clip = readClip(ctl, range, cut, shownRows(sheet.rows, range.r1, range.r2));
  lastCopy = clip;
  ctl.setCopied({ sheetId: sheet.id, range, cut });
  return { text: clip.text, html: clip.html };
}

/** `rows` of a range of the active sheet as a copy holds them: displayed text and HTML, contents, styles and values. */
function readClip(ctl: SheetController, range: Range, cut: boolean, rows: number[]): InternalClip & { html: string } {
  const sheet = ctl.sheet;
  const lines: string[] = [];
  const htmlRows: string[] = [];
  const cells: InternalClip['cells'] = [];
  for (const row of rows) {
    const texts: string[] = [];
    const tds: string[] = [];
    const clipRow: InternalClip['cells'][number] = [];
    for (let col = range.c1; col <= range.c2; col++) {
      const display = ctl.displayText(row, col).text;
      texts.push(tsvField(display));
      tds.push(`<td>${escapeHtml(display).replace(/\n/g, '<br>')}</td>`);
      const cell = sheet.cells.get(row, col);
      clipRow.push({ content: contentOf(cell), style: cell?.s ?? null, value: ctl.engine.getValue(sheet.id, row, col) });
    }
    lines.push(texts.join('\t'));
    htmlRows.push(`<tr>${tds.join('')}</tr>`);
    cells.push(clipRow);
  }
  const text = lines.join('\n');
  return { text, html: `<table>${htmlRows.join('')}</table>`, workbook: ctl.engine.workbook, sheetId: sheet.id, range, rows, cells, cut };
}

/**
 * Drops a block of cells dragged by its border at (top, left): moved (its
 * place emptied, formulas unchanged) or, with `copy`, copied (formulas move
 * relatively), contents and formatting both. The block is selected where it lands.
 */
export function moveCells(ctl: SheetController, source: Range, top: number, left: number, copy: boolean): void {
  if (top === source.r1 && left === source.c1) return;
  // The whole block moves, with the rows a filter hides in it.
  const rows = Array.from({ length: source.r2 - source.r1 + 1 }, (_, i) => source.r1 + i);
  const clip = readClip(ctl, source, !copy, rows);
  const target = { r1: top, c1: left, r2: top + source.r2 - source.r1, c2: left + source.c2 - source.c1 };
  ctl.apply(internalPaste(ctl, clip, rows.map((_, i) => top + i), left, target.c2 - left + 1, false, ctl.sheet));
  const active = { row: top + ctl.selection.active.row - source.r1, col: left + ctl.selection.active.col - source.c1 };
  ctl.select({ ranges: [target], active, anchor: { row: top, col: left } });
}

function contentOf(cell: { v: unknown; f?: string } | undefined): CellContent | null {
  if (!cell) return null;
  if (cell.f !== undefined) return { f: cell.f };
  return cell.v === null ? null : ({ v: cell.v } as CellContent);
}

function tsvField(s: string): string {
  return /[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Pastes clipboard contents at the selection, into the rows that show: the
 * ones a filter hides are passed over. A block repeats to fill a selection it
 * fits into a whole number of times. `valuesOnly` (Ctrl+Shift+V) pastes what
 * cells show, without formulas or formatting. What was pasted is selected
 * afterwards.
 */
export function pasteInto(ctl: SheetController, text: string, html: string | null, valuesOnly = false): void {
  const target = primaryRange(ctl.selection);
  const origin = ctl.selection.active;
  const top = Math.min(target.r1, origin.row);
  const left = Math.min(target.c1, origin.col);
  const internal = matchingClip(ctl, text);
  const grid = (html ? parseHtmlTable(html) : null) ?? parseTsv(text);
  const height = internal ? internal.cells.length : grid.length;
  const width = internal ? (internal.cells[0]?.length ?? 0) : grid.reduce((n, line) => Math.max(n, line.length), 0);
  if (height === 0 || width === 0) return;
  const tiled = tiles(ctl, target, height, width, internal?.cut === true);
  const into = tiled ? tiled.rows : shownRowsFrom(ctl.sheet.rows, top, height);
  const cols = tiled ? tiled.cols : width;
  const bottom = into.at(-1)!;
  const right = left + cols - 1;
  const size = grownGrid(ctl, bottom + 1, right + 1);
  const op = internal ? internalPaste(ctl, internal, into, left, cols, valuesOnly, size) : externalPaste(ctl, grid, into, left, cols, size);
  // Pasting a copy leaves its outline up (a cut is spent); any other edit clears it.
  const kept = internal?.cut && !valuesOnly ? null : ctl.copied;
  ctl.apply(withGrowth(ctl, op, size));
  ctl.copied = kept;
  ctl.select({
    ranges: [{ r1: top, c1: left, r2: Math.min(Math.max(bottom, target.r2), MAX_ROWS - 1), c2: Math.min(Math.max(right, target.c2), MAX_COLS - 1) }],
    active: { row: into[0]!, col: left },
    anchor: { row: into[0]!, col: left },
  });
  if (internal?.cut && !valuesOnly) lastCopy = null;
}

/**
 * The rows and the number of columns a copied block repeats over in the
 * selection, as in Excel and Google Sheets: along a side it fits into a whole
 * number of times, or that is one cell long. Null when it is pasted once: it
 * does not fit both ways, or was cut. Along whole rows and columns only a
 * single row or cell repeats, because the copy of a whole column holds no more
 * than its used part.
 */
function tiles(ctl: SheetController, target: Range, height: number, width: number, cut: boolean): { rows: number[]; cols: number } | null {
  const single = height === 1 && width === 1;
  if (cut && !single) return null;
  const { rowCount, colCount } = ctl.sheet;
  const wholeColumns = target.r1 === 0 && target.r2 >= rowCount - 1;
  const wholeRows = target.c1 === 0 && target.c2 >= colCount - 1;
  const rows = shownRows(ctl.sheet.rows, target.r1, Math.min(target.r2, rowCount - 1));
  const cols = Math.min(target.c2, colCount - 1) - target.c1 + 1;
  if (rows.length === 0) return null;
  const fits = (selected: number, copied: number, whole: boolean) => selected % copied === 0 && (copied === 1 || !whole);
  const down = fits(rows.length, height, wholeColumns);
  const across = fits(cols, width, wholeRows);
  if (!(down || rows.length === 1) || !(across || cols === 1)) return null;
  return {
    rows: down ? rows : shownRowsFrom(ctl.sheet.rows, target.r1, height),
    cols: across ? cols : width,
  };
}

/** The active sheet's size grown to hold `rows` rows and `cols` columns: a paste past the edge grows the sheet. */
function grownGrid(ctl: SheetController, rows: number, cols: number): GridSize {
  return {
    rowCount: Math.min(MAX_ROWS, Math.max(ctl.sheet.rowCount, rows)),
    colCount: Math.min(MAX_COLS, Math.max(ctl.sheet.colCount, cols)),
  };
}

/** `op`, after growing the active sheet to `size` when that is bigger, so both undo together. */
function withGrowth(ctl: SheetController, op: Op, size: GridSize): Op {
  const { rowCount, colCount } = ctl.sheet;
  if (size.rowCount === rowCount && size.colCount === colCount) return op;
  const grow: Op = {
    type: 'setGridSize',
    sheetId: ctl.activeSheetId,
    ...(size.rowCount !== rowCount && { rowCount: size.rowCount }),
    ...(size.colCount !== colCount && { colCount: size.colCount }),
  };
  return { type: 'batch', ops: [grow, op] };
}

/**
 * The remembered copy, when the pasted text is what it put on the clipboard. A
 * cut whose source is no longer here (another spreadsheet, or a deleted tab)
 * pastes as a copy: there is nothing left to clear.
 */
function matchingClip(ctl: SheetController, text: string): InternalClip | null {
  if (!lastCopy || normalizeNewlines(lastCopy.text) !== normalizeNewlines(text)) return null;
  const sourceHere = lastCopy.workbook === ctl.engine.workbook && !!ctl.engine.workbook.getSheet(lastCopy.sheetId);
  return lastCopy.cut && !sourceHere ? { ...lastCopy, cut: false } : lastCopy;
}

function normalizeNewlines(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(/\n$/, '');
}

/**
 * A copy put down in the rows `into` and `cols` columns from `left`, repeated
 * where they are more than it holds. Formulas move relatively. Values only:
 * what the cells showed, no formulas or styles, and a cut leaves its source.
 */
function internalPaste(ctl: SheetController, clip: InternalClip, into: number[], left: number, cols: number, valuesOnly: boolean, grid: GridSize): Op {
  const sheetId = ctl.activeSheetId;
  const height = clip.cells.length;
  const width = clip.cells[0]?.length ?? 0;
  const top = into[0]!;
  const rows = into.filter((row) => row < grid.rowCount);
  const c2 = left + cols - 1;
  const contents: CellPatch[] = [];
  const styles: [number, number, string | null][] = [];
  // A cut within one sheet moves cells: references to them follow. Not when hidden rows split the block up, on either side.
  const whole = inOneRun(clip.rows) && inOneRun(rows);
  const move = clip.cut && !valuesOnly && clip.sheetId === sheetId && whole ? { range: { ...clip.range, r1: clip.rows[0]!, r2: clip.rows.at(-1)! }, dRow: top - clip.rows[0]!, dCol: left - clip.range.c1 } : null;
  rows.forEach((row, i) => {
    for (let col = left; col <= Math.min(c2, grid.colCount - 1); col++) {
      const src = clip.cells[i % height]![(col - left) % width]!;
      const dRow = row - clip.rows[i % height]!;
      const dCol = col - (clip.range.c1 + ((col - left) % width));
      contents.push([row, col, valuesOnly ? valueOf(src) : pastedContent(src.content, clip.cut, move, ctl.sheet.name, dRow, dCol)]);
      styles.push([row, col, src.style]);
    }
  });
  if (valuesOnly) return { type: 'setCells', sheetId, cells: contents };
  const ops: Op[] = [];
  if (clip.cut) ops.push(clearSource(ctl, clip));
  ops.push({ type: 'setCells', sheetId, cells: contents }, { type: 'setStyles', sheetId, cells: styles });
  if (move) ops.push(...readersFollow(ctl, move, { r1: top, c1: left, r2: rows.at(-1) ?? top, c2 }));
  return { type: 'batch', ops };
}

/** Whether rows follow each other without a gap. */
function inOneRun(rows: number[]): boolean {
  return rows.length < 2 || rows.at(-1)! - rows[0]! === rows.length - 1;
}

/** What a copied cell showed, as a plain value (paste values only). */
function valueOf(src: InternalClip['cells'][number][number]): CellContent | null {
  return src.value === null ? null : { v: src.value };
}

/**
 * A copied cell's content where it is pasted, `dRow`/`dCol` from where it
 * was: a copied formula moves relatively, a moved one keeps its references
 * except to cells that moved with it, a cut to another sheet stays as it was.
 */
function pastedContent(content: CellContent | null, cut: boolean, move: Move | null, sheetName: string, dRow: number, dCol: number): CellContent | null {
  if (content?.f === undefined) return content;
  if (move) return { f: followMove(content.f, sheetName, sheetName, move) };
  return cut ? content : { f: translateFormula(content.f, dRow, dCol) };
}

interface Move {
  range: Range;
  dRow: number;
  dCol: number;
}

/**
 * A formula with its references to cells inside a moved block (on the
 * active sheet) moved with them, as Excel does when cells are cut and pasted
 * or dragged. References only partly inside, or to whole rows or columns, stay.
 */
function followMove(formula: string, hostSheet: string, movedSheet: string, move: Move): string {
  const { range: r, dRow, dCol } = move;
  return rewriteRefs(formula, (ref) => {
    if ((ref.sheet ?? hostSheet).toLowerCase() !== movedSheet.toLowerCase()) return undefined;
    if (ref.kind !== 'cell' && ref.kind !== 'range') return undefined;
    if (ref.r1 < r.r1 || ref.r2 > r.r2 || ref.c1 < r.c1 || ref.c2 > r.c2) return undefined;
    return { ...ref, r1: ref.r1 + dRow, r2: ref.r2 + dRow, c1: ref.c1 + dCol, c2: ref.c2 + dCol };
  });
}

/** The other formulas of the workbook that read moved cells, rewritten to read them where they went. */
function readersFollow(ctl: SheetController, move: Move, target: Range): Op[] {
  const movedSheet = ctl.sheet.name;
  const inside = (r: Range, row: number, col: number) => row >= r.r1 && row <= r.r2 && col >= r.c1 && col <= r.c2;
  const ops: Op[] = [];
  for (const sheet of ctl.engine.workbook.sheets) {
    const own = sheet.id === ctl.activeSheetId;
    const cells: CellPatch[] = [];
    sheet.cells.forEachInRange({ r1: 0, c1: 0, r2: sheet.rowCount - 1, c2: sheet.colCount - 1 }, (row, col, cell) => {
      if (cell.f === undefined || (own && (inside(move.range, row, col) || inside(target, row, col)))) return;
      const f = followMove(cell.f, sheet.name, movedSheet, move);
      if (f !== cell.f) cells.push([row, col, { f }]);
    });
    if (cells.length) ops.push({ type: 'setCells', sheetId: sheet.id, cells });
  }
  return ops;
}

/** A cut empties its source first (the paste then fills the target). */
function clearSource(ctl: SheetController, clip: InternalClip): Op {
  const cells: CellPatch[] = [];
  const styles: [number, number, string | null][] = [];
  const sheet = ctl.engine.workbook.getSheet(clip.sheetId);
  const cut = new Set(clip.rows);
  sheet?.cells.forEachInRange(clip.range, (row, col) => {
    if (!cut.has(row)) return;
    cells.push([row, col, null]);
    styles.push([row, col, null]);
  });
  return {
    type: 'batch',
    ops: [
      { type: 'setCells', sheetId: clip.sheetId, cells },
      { type: 'setStyles', sheetId: clip.sheetId, cells: styles },
    ],
  };
}

/** Text from elsewhere, in the rows `into` and `cols` columns from `left`, repeated where they are more than it holds. */
function externalPaste(ctl: SheetController, grid: string[][], into: number[], left: number, cols: number, size: GridSize): Op {
  const cells: CellPatch[] = [];
  const formats: Op[] = [];
  const width = grid.reduce((n, line) => Math.max(n, line.length), 0);
  into.forEach((row, i) => {
    const line = grid[i % grid.length]!;
    for (let j = 0; j < cols; j++) {
      const raw = line[j % width];
      const col = left + j;
      if (raw === undefined || row >= size.rowCount || col >= size.colCount) continue;
      const parsed = parseInput(raw, { locale: ctl.options.locale });
      if (parsed.kind === 'formula') {
        cells.push([row, col, { f: delocalizeFormula(parsed.formula, ctl.options.formulaLocale) }]);
        continue;
      }
      cells.push([row, col, parsed.value === null ? null : { v: parsed.value }]);
      if (parsed.numFmt) {
        formats.push({ type: 'formatRanges', sheetId: ctl.activeSheetId, ranges: [{ r1: row, c1: col, r2: row, c2: col }], patch: { numFmt: parsed.numFmt } });
      }
    }
  });
  return { type: 'batch', ops: [{ type: 'setCells', sheetId: ctl.activeSheetId, cells }, ...formats] };
}

/** Tab-separated text, with quoted fields that may hold tabs, newlines and "" escapes. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let i = 0;
  const s = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (s === '') return [];
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '"' && field === '') {
      const end = readQuoted(s, i);
      field = end.value;
      i = end.next;
      continue;
    }
    if (ch === '\t') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
    i++;
  }
  row.push(field);
  rows.push(row);
  return rows;
}

function readQuoted(s: string, start: number): { value: string; next: number } {
  let value = '';
  let i = start + 1;
  while (i < s.length) {
    if (s[i] === '"') {
      if (s[i + 1] === '"') {
        value += '"';
        i += 2;
        continue;
      }
      return { value, next: i + 1 };
    }
    value += s[i];
    i++;
  }
  return { value, next: i };
}

/** The most cells a merged cell of pasted HTML may span one way: a page can claim any number. */
const MAX_SPAN = 1000;

/**
 * The first <table> of pasted HTML (Excel, Google Sheets, web pages), as text
 * cells. A merged cell keeps its place: its text in the first cell, the others
 * it covers empty, so what stands beside and below it stays in its own column.
 */
export function parseHtmlTable(html: string): string[][] | null {
  if (typeof DOMParser === 'undefined') return null;
  const table = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
  if (!table) return null;
  const trs = Array.from(table.rows);
  const out: string[][] = trs.map(() => []);
  trs.forEach((tr, r) => {
    const row = out[r]!;
    let col = 0;
    for (const td of Array.from(tr.cells)) {
      // Taken by a cell merged down from a row above.
      while (row[col] !== undefined) col++;
      const colSpan = spanOf(td, 'colspan', MAX_SPAN);
      const rowSpan = spanOf(td, 'rowspan', trs.length - r);
      for (let i = r; i < r + rowSpan; i++) {
        for (let j = col; j < col + colSpan; j++) out[i]![j] ??= '';
      }
      row[col] = cellText(td);
      col += colSpan;
    }
  });
  return out.length ? out.map((row) => Array.from(row, (text) => text ?? '')) : null;
}

function spanOf(td: Element, attribute: 'colspan' | 'rowspan', most: number): number {
  const span = Number.parseInt(td.getAttribute(attribute) ?? '1', 10);
  // rowspan="0" runs to the last row.
  if (span === 0 && attribute === 'rowspan') return most;
  return span > 1 ? Math.min(span, most) : 1;
}

const BLOCKS = new Set(['P', 'DIV', 'LI', 'UL', 'OL', 'TABLE', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE']);

/** Text as HTML shows it: a line break in the source, with the indentation around it, is one space. */
function onOneLine(source: string): string {
  const lines = source.split(/[\r\n]+/);
  const last = lines.length - 1;
  return lines
    .map((line, i) => {
      const start = i > 0 ? line.trimStart() : line;
      return i < last ? start.trimEnd() : start;
    })
    .filter((line, i) => line !== '' || i === 0 || i === last)
    .join(' ');
}

/** What a cell reads as: a line break for each <br> and between blocks, while line breaks in the HTML's own source are only spaces. */
function cellText(td: Element): string {
  let text = '';
  const newLine = () => {
    if (text.trim() !== '' && !text.endsWith('\n')) text += '\n';
  };
  const read = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += onOneLine(child.textContent ?? '');
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.nodeName;
        if (tag === 'BR') text += '\n';
        else if (tag === 'STYLE' || tag === 'SCRIPT') continue;
        else if (BLOCKS.has(tag)) {
          newLine();
          read(child);
          newLine();
        } else read(child);
      }
    }
  };
  read(td);
  return text
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .trim();
}
