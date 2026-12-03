/**
 * Import in the editor: a spreadsheet file (.xlsx, .csv, .tsv) read in the
 * browser and put into the open workbook as new tabs, over the active tab,
 * under its data or at the selected cell. It goes in as one op, so
 * co-editors get it as one change and one undo takes it out again.
 */

import {
  ImportError,
  PlaceError,
  detectDelimiter,
  formatA1,
  parseCsv,
  placeImport,
  readSpreadsheet,
  spreadsheetFormat,
  type ImportPlacement,
  type ImportResult,
  type ImportWarning,
  type Range,
  type SpreadsheetFormat,
} from '@weldsuite/sheets-engine';
import { newSheetId, type SheetController } from './sheet-controller';
import { cellSelection } from './selection';

/** Where the file goes. */
export type ImportLocation = 'newSheets' | 'replaceSheet' | 'append' | 'atCell';

export const IMPORT_LOCATIONS: readonly ImportLocation[] = ['newSheets', 'replaceSheet', 'append', 'atCell'];

/** How the fields of a .csv or .tsv are separated: found from the text, or one of these. */
export type SeparatorChoice = 'auto' | 'comma' | 'semicolon' | 'tab' | 'custom';

export const SEPARATOR_CHOICES: readonly SeparatorChoice[] = ['auto', 'comma', 'semicolon', 'tab', 'custom'];

const SEPARATORS: Record<Exclude<SeparatorChoice, 'auto' | 'custom'>, string> = { comma: ',', semicolon: ';', tab: '\t' };

/** Most cells a file may have (as `POST /api/sheets/import`). */
export const IMPORT_MAX_CELLS = 250_000;
const IMPORT_ZIP_LIMITS = { maxEntrySize: 32 * 1024 * 1024, maxTotalSize: 64 * 1024 * 1024 };

/**
 * Longest import a co-edited spreadsheet takes, as encoded JSON. The room
 * joins a message from at most 64 parts of 256 KB (16 MB); this leaves room
 * for the rest of the message and edits sent with it.
 */
export const MAX_IMPORT_OP_CHARS = 12 * 1024 * 1024;

/** A file picked to import: its name and its bytes. */
export interface ImportSource {
  name: string;
  bytes: Uint8Array;
}

/** What the options dialog needs to know about a file before it is imported. */
export interface ImportPreview {
  format: SpreadsheetFormat;
  /** The sheets of an .xlsx, by name; one for delimited text. */
  sheets: string[];
  /** The text of a .csv or .tsv (its separator can still be chosen); null for an .xlsx. */
  text: string | null;
  /** An .xlsx as read already (no option changes how): the import uses it. */
  read: ImportResult | null;
}

export interface ImportChoices {
  location: ImportLocation;
  /** The file's sheet to take for every location but new tabs. */
  source: number;
  separator: SeparatorChoice;
  /** The separator when `separator` is 'custom': one character. */
  customSeparator: string;
  /** Read delimited text like typed input (numbers, dates, formulas); false keeps it as text. */
  convert: boolean;
}

export const DEFAULT_CHOICES: ImportChoices = { location: 'newSheets', source: 0, separator: 'auto', customSeparator: '', convert: true };

/**
 * Why an import into the open spreadsheet stopped: the file (`ImportError`),
 * where it was to go (`PlaceError`), its size as one change (`tooLargeHere`),
 * or the spreadsheet no longer being editable (`readOnly`).
 */
export type ImportFailureCode = ImportError['code'] | PlaceError['code'] | 'tooLargeHere' | 'readOnly';

export class ImportIntoError extends Error {
  constructor(readonly code: ImportFailureCode) {
    super(code);
    this.name = 'ImportIntoError';
  }
}

/** The reason an import failed, from whatever was thrown; null for an unexpected error. */
export function importFailureCode(err: unknown): ImportFailureCode | null {
  if (err instanceof ImportIntoError || err instanceof ImportError || err instanceof PlaceError) return err.code;
  return null;
}

/**
 * Looks a file over before its options are asked: its format, its sheets
 * and, for delimited text, the text. An .xlsx is read here, once.
 */
export async function previewImport(source: ImportSource, locale?: SheetController['options']['locale']): Promise<ImportPreview> {
  const format = spreadsheetFormat(source.name, source.bytes);
  if (format === null) throw new ImportError('WeldSheets opens .xlsx, .csv and .tsv files', 'unsupported');
  if (format !== 'xlsx') return { format, sheets: [baseName(source.name)], text: decodeText(source.bytes), read: null };
  const result = await read(source, DEFAULT_CHOICES, locale);
  return { format, sheets: result.workbook.sheets.map((s) => s.name), text: null, read: result };
}

/** The separator `choices` stand for in `text`; null while a custom one is not typed yet. */
export function separatorOf(choices: Pick<ImportChoices, 'separator' | 'customSeparator'>, text: string): string | null {
  if (choices.separator === 'auto') return detectDelimiter(text.codePointAt(0) === 0xfeff ? text.slice(1) : text);
  if (choices.separator === 'custom') return choices.customSeparator.length === 1 ? choices.customSeparator : null;
  return SEPARATORS[choices.separator];
}

/** The first rows of delimited text split as the options say, for the dialog's preview. */
export function previewRows(text: string, separator: string, rows = 5, cols = 6): string[][] {
  const body = text.codePointAt(0) === 0xfeff ? text.slice(1) : text;
  return parseCsv(body, separator, rows).map((fields) => fields.slice(0, cols));
}

/** Reads the file with the options chosen. */
export function read(source: ImportSource, choices: ImportChoices, locale?: SheetController['options']['locale']): Promise<ImportResult> {
  const text = spreadsheetFormat(source.name, source.bytes) === 'xlsx' ? null : decodeText(source.bytes);
  const delimiter = text === null ? undefined : (separatorOf(choices, text) ?? undefined);
  return readSpreadsheet(source.name, source.bytes, {
    locale,
    maxCells: IMPORT_MAX_CELLS,
    limits: IMPORT_ZIP_LIMITS,
    delimiter,
    convert: choices.convert,
  });
}

/** What an import into the open spreadsheet did. */
export interface ImportOutcome {
  /** Parts of the file the spreadsheet did not get. */
  warnings: ImportWarning[];
  /** Named ranges of the file the spreadsheet already had (left as they were). */
  namesKept: number;
}

/**
 * Reads `source` (or takes the .xlsx `preview` read) and puts it where
 * `choices` say, as one undo step, then shows it: the first new tab, or the
 * cells written selected. Throws `ImportIntoError`, `ImportError` or
 * `PlaceError` when it cannot.
 */
export async function importInto(ctl: SheetController, source: ImportSource, choices: ImportChoices, preview?: ImportPreview): Promise<ImportOutcome> {
  const result = preview?.read ?? (await read(source, choices, ctl.options.locale));
  // Others may have edited while the dialog was open: the workbook as it is now decides where things go.
  if (ctl.readOnly) throw new ImportIntoError('readOnly');
  // A cell edit still open goes in first, so the file is placed around what was typed.
  if (!ctl.commitEdit()) ctl.cancelEdit();
  const placed = placeImport(ctl.engine, result.workbook, placementFor(ctl, choices));
  if (JSON.stringify(placed.op).length > MAX_IMPORT_OP_CHARS) throw new ImportIntoError('tooLargeHere');
  ctl.apply(placed.op);
  if (placed.sheetId !== ctl.activeSheetId) ctl.setActiveSheet(placed.sheetId);
  ctl.select(placed.range ? selectionOf(placed.range) : cellSelection(0, 0));
  return { warnings: result.warnings, namesKept: placed.namesKept };
}

function placementFor(ctl: SheetController, choices: ImportChoices): ImportPlacement {
  const sheetId = ctl.activeSheetId;
  switch (choices.location) {
    case 'newSheets':
      return { kind: 'newSheets', index: ctl.engine.workbook.sheets.length, newId: newSheetId };
    case 'replaceSheet':
      return { kind: 'replaceSheet', sheetId, source: choices.source };
    case 'append':
      return { kind: 'append', sheetId, source: choices.source };
    case 'atCell': {
      const { row, col } = ctl.selection.active;
      return { kind: 'atCell', sheetId, row, col, source: choices.source };
    }
  }
}

function selectionOf(range: Range) {
  return { ranges: [range], active: { row: range.r1, col: range.c1 }, anchor: { row: range.r1, col: range.c1 } };
}

/** The active cell, as the "at the selected cell" choice names it. */
export function activeCellLabel(ctl: SheetController): string {
  return formatA1(ctl.selection.active.row, ctl.selection.active.col);
}

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '') || fileName;
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}
