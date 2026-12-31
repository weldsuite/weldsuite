import {
  applyOp,
  delocalizeFormula,
  Engine,
  formatA1,
  formatCategory,
  formatValue,
  isDateFormat,
  isError,
  isPivotFormula,
  localizeFormula,
  MAX_ROWS,
  normalize,
  numberToText,
  parseInput,
  Sheet,
  transform,
  translateFormula,
  Workbook,
  conditionalStyleAt,
  passesValidation,
  validationAt,
  chartData,
  pivotTableAt,
  pivotTablesOn,
  localSerial,
  type BorderSide,
  type CellContent,
  type Chart,
  type ChartData,
  type CellPatch,
  type ConditionalFormat,
  type ConditionalStyle,
  type DataTable,
  type DataValidation,
  type FormatCache,
  type CellStyle,
  type FormatLocale,
  type FormulaLocale,
  type Op,
  type Peer,
  type PivotTable,
  type PivotTableLayout,
  type Presence,
  type Range,
  type Scalar,
  type StylePatch,
  type WorkbookSnapshot,
} from '@weldsuite/sheets-engine';
import { autofill, lastFilled, type FillCell, type FillOptions } from './autofill';
import { threadAt, type Thread } from './comments';
import type { FindMatch } from './find';
import { closeOpenParens, isFormulaText } from './formula-edit';
import { countedIn, likeNeighbour, modelLine } from './insert-lines';
import { resultFormat } from './result-format';
import { shownRows, shownRuns } from './shown-rows';
import {
  cellAfter,
  cellSelection,
  clampToGrid,
  extendTo,
  isWholeColumns,
  isWholeRows,
  primaryRange,
  selectionAfter,
  wholeColumns,
  wholeRows,
  type CellPos,
  type Selection,
} from './selection';

export interface EditState {
  /** The sheet the cell is on: another one can be showing while a formula points at its cells. */
  sheetId: string;
  row: number;
  col: number;
  text: string;
  /** Where typing happens; both stay in sync. */
  origin: 'cell' | 'bar';
  /** Typed over the cell (arrows commit) rather than opened for editing (arrows move the caret). */
  replace: boolean;
}

/** What the status bar says about the selected cells. */
export interface SelectionStats {
  /** Cells with something in them. */
  count: number;
  /** The numbers among them that are added up (not dates). */
  numbers: number;
  sum: number;
  min: number;
  max: number;
  /** The format all of those share, when it says what they are: money, a percentage, a time. */
  numFmt?: string;
}

/** Formats a sum is written in too; the rest shows as a plain number. */
const STAT_FORMATS: ReadonlySet<string> = new Set(['currency', 'percent', 'time', 'duration']);

interface UndoEntry {
  op: Op;
  inverse: Op;
  sheetId: string;
  selection: Selection;
}

export type BorderKind = 'all' | 'outer' | 'inner' | 'top' | 'bottom' | 'left' | 'right' | 'none';

/** The side panels of the editor. */
export type SidePanel = 'formats' | 'validation' | 'chart' | 'pivot' | 'versions' | 'data' | null;

/** What can be asked of a connected table from its chip on the grid; the WeldSuite data panel does it. */
export type DataTableAction = 'refresh' | 'edit' | 'disconnect';

/** Something the controller refused to do, told to the person (the grid shows it as a toast). */
export type ControllerNotice = 'freezeSplitsMerge' | 'moveSplitsMerge' | 'pivotResults';

/** A pivot table on the active sheet, with the number format each of its values shows in. */
type PivotOutput = PivotTableLayout & { formats: (string | undefined)[] };

export interface ControllerOptions {
  locale: FormatLocale;
  formulaLocale: FormulaLocale;
  /** Every local op, after it is applied (autosave in the preview). */
  onOp?: (op: Op) => void;
  /** Who new comments are by (the signed-in person). */
  author?: { id: string; name: string };
  /**
   * The sheet has comments (default true). Their text lives in its WeldChat
   * chat, so a sheet kept only in the browser has none.
   */
  comments?: boolean;
  /** Typed input a strict validation rule refused (the cell keeps its value). */
  onInputRefused?: (rule: DataValidation) => void;
  /**
   * Applies a local op to the engine and returns its inverse. Co-editing
   * routes it through the room client, which also sends it; without it the
   * op is applied directly.
   */
  applyOp?: (op: Op) => Op;
}

/** Where an agent points in the sheet: the cells it talks about, tinted, with its name on a flag. */
export interface AgentPointer {
  sheetId: string;
  name: string;
  ranges: Range[];
}

const UNDO_LIMIT = 200;
/** Rows looked at when sizing rows to their text after one change. */
const ROW_FIT_LIMIT = 2000;
/** Rows of a range looked at for a first number, whose format a formula over the range takes. */
const FORMAT_SCAN = 200;
/** Cells Enter or Tab steps over at most, looking for one a merge does not hide. */
const WALK_LIMIT = 10_000;

/**
 * Everything the editor does to a workbook goes through here: it owns the
 * engine, the selection, the in-progress cell edit and the undo stacks, and
 * notifies React through `subscribe` (useSyncExternalStore).
 */
export class SheetController {
  /** Replaced when a co-edited sheet reloads from the room (`replaceEngine`). */
  engine: Engine;
  activeSheetId: string;
  selection: Selection = cellSelection(0, 0);
  editing: EditState | null = null;
  /** Without edit rights (sheets:update) a sheet can be read, selected and copied, not changed. */
  readOnly = false;
  /** The side panel the editor shows. */
  panel: SidePanel = null;
  /** The chart picked on the grid: moved, resized and deleted there, edited in the chart panel. */
  selectedChart: string | null = null;
  /** What was last copied or cut here, outlined on the grid until Escape, a paste of a cut, an edit or another sheet. */
  copied: { sheetId: string; range: Range; cut: boolean } | null = null;
  /**
   * May add comments while read-only: a commenter (a viewer with
   * `sheets:comment`). Editors always may.
   */
  canComment = false;
  /** The thread a link opened (from WeldChat): picked while its cell is the active one, over others there. */
  focusedThread: string | null = null;
  /** A new comment being written, on its cell: its card floats beside the cell until it is posted or cancelled. */
  commentDraft: { tabId: string; row: number; col: number } | null = null;
  /** The picked thread's reply box was asked for (Ctrl+Alt+M, the menu, on a cell that has a thread): its card focuses it. */
  replyRequested = false;
  /** The selection the card was let go of in (Escape, a click away): none shows until the selection changes. */
  private letGoAt: Selection | null = null;
  /** An action on a connected table asked for on the grid; the WeldSuite data panel takes it (`takeTableRequest`). */
  tableRequest: { id: string; action: DataTableAction } | null = null;
  /** The find bar (Ctrl+F), with replacing (Ctrl+H), when open. */
  find: 'find' | 'replace' | null = null;
  /** The conditional formatting rule being edited, drawn on the grid as if saved. */
  private previewRule: { sheetId: string; rule: ConditionalFormat } | null = null;
  /**
   * Measures the height a row's text needs (null: it fits the default), set by
   * the grid, which owns the canvas. Without it rows are never auto-sized.
   */
  autoFit: ((row: number) => number | null) | null = null;
  /** Tells the person something the controller refused to do; the grid shows it as a toast. */
  notify: ((notice: ControllerNotice) => void) | null = null;
  /** Rows this controller sized to their text, by `sheetId:row`: only those are re-fitted, never a row sized by hand. */
  private readonly fittedRows = new Map<string, number>();
  /** The column a run of Tab presses started in: Enter goes back to it. Cleared by any other move. */
  private tabStartCol: number | null = null;
  /** An edit is being written: Enter or Tab still has to move on from its cell, so the selection stays there. */
  private committing = false;
  /** The cells the find bar matches on the active sheet (`row:col`), and the current one; the grid tints them. */
  findHits: { cells: ReadonlySet<string>; current: string | null } | null = null;
  /** Bumped on every change; the React snapshot. */
  version = 0;
  /** Bumped when the workbook changes (not the selection or a panel): what the memos of charts and pivot tables key on. */
  private contentVersion = 0;
  /** Other people in a co-edited sheet, with where they are (drawn on the grid). */
  peers: Peer[] = [];
  /** What an agent in the chat beside the sheet points at. */
  pointer: AgentPointer | null = null;
  /** When the agent last pointed at something: its name shows for a moment. */
  pointerMovedAt = 0;
  /** When each of them last moved (epoch ms): their name shows for a moment after. */
  private readonly peerMoves = new Map<string, number>();

  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly selections = new Map<string, Selection>();

  /** `source`: a snapshot to open, an engine someone else keeps (the room client's), or null for a new workbook. */
  constructor(
    source: WorkbookSnapshot | Engine | null,
    readonly options: ControllerOptions,
  ) {
    if (source instanceof Engine) {
      this.engine = source;
      this.activeSheetId = source.workbook.sheets[0]!.id;
      return;
    }
    const snapshot = source;
    let workbook: Workbook;
    if (snapshot) {
      workbook = Workbook.fromJSON(snapshot);
    } else {
      workbook = new Workbook();
      workbook.sheets.push(new Sheet(newSheetId(), 'Sheet1'));
    }
    if (workbook.sheets.length === 0) workbook.sheets.push(new Sheet(newSheetId(), 'Sheet1'));
    // A snapshot saved with its results loads without evaluating every formula.
    this.engine = new Engine(workbook, undefined, snapshot ?? undefined);
    this.activeSheetId = workbook.sheets[0]!.id;
  }

  // -------------------------------------------------------------------------
  // React plumbing
  // -------------------------------------------------------------------------

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  /** Rule results for the current version (the renderer asks per visible cell). */
  private ruleMemo: { version: number; formats: FormatCache; styles: Map<number, ConditionalStyle | undefined> } | null = null;
  /** Per sheet: chart ids are only unique within one (an imported file numbers them per sheet). */
  private chartMemo: { version: number; sheetId: string; data: Map<string, ChartData> } | null = null;
  private commentMemo: { version: number; sheetId: string; cells: Map<number, boolean> } | null = null;
  private pivotMemo: { version: number; sheetId: string; tables: PivotOutput[] } | null = null;

  openPanel(panel: SidePanel): void {
    this.panel = panel;
    this.emit();
  }

  /** Opens the find bar (replacing needs edit rights), or closes it with null. */
  openFind(mode: 'find' | 'replace' | null): void {
    this.find = mode === 'replace' && this.readOnly ? 'find' : mode;
    this.emit();
  }

  /** The find bar's matches, for the grid to tint (those on other sheets are not drawn). */
  setFindHits(matches: FindMatch[], current: FindMatch | null): void {
    const here = matches.filter((m) => m.sheetId === this.activeSheetId);
    const was = this.findHits;
    const key = current && current.sheetId === this.activeSheetId ? `${current.row}:${current.col}` : null;
    if (here.length === 0 && !was) return;
    if (was && was.current === key && was.cells.size === here.length && here.every((m) => was.cells.has(`${m.row}:${m.col}`))) return;
    this.findHits = here.length ? { cells: new Set(here.map((m) => `${m.row}:${m.col}`)), current: key } : null;
    this.emit();
  }

  /** Remembers (or with null, forgets) the outlined copy. */
  setCopied(copied: SheetController['copied']): void {
    if (!copied && !this.copied) return;
    this.copied = copied;
    this.emit();
  }

  /** Picks a chart (null: none); the chart panel goes with it. */
  selectChart(id: string | null): void {
    this.selectedChart = id;
    if (id === null && this.panel === 'chart') this.panel = null;
    this.emit();
  }

  /** The picked chart, while it is on the active sheet. */
  get chart(): Chart | undefined {
    return this.selectedChart ? this.sheet.charts.find((c) => c.id === this.selectedChart) : undefined;
  }

  /** What a chart on the active sheet shows now (the renderer asks on every draw). */
  chartData(chart: Chart): ChartData {
    let memo = this.chartMemo;
    if (memo?.version !== this.contentVersion || memo.sheetId !== this.activeSheetId) {
      memo = { version: this.contentVersion, sheetId: this.activeSheetId, data: new Map() };
      this.chartMemo = memo;
    }
    let data = memo.data.get(chart.id);
    if (!data) {
      data = chartData(this.engine, this.activeSheetId, chart);
      memo.data.set(chart.id, data);
    }
    return data;
  }

  /** May write comments: an editor, or a commenter (on a sheet that has comments). */
  get mayComment(): boolean {
    return this.options.comments !== false && (!this.readOnly || this.canComment);
  }

  setCanComment(canComment: boolean): void {
    if (this.canComment === canComment) return;
    this.canComment = canComment;
    this.emit();
  }

  /**
   * Commits a comment op. Comments are not part of undo (as in Google Sheets):
   * the op goes out like anyone's edit and the undo history moves past it.
   */
  commitComments(op: Op): void {
    if (!this.mayComment) return;
    const normalized = normalize(op);
    this.run(normalized);
    this.rebaseHistory(normalized);
    this.options.onOp?.(normalized);
    this.emit();
  }

  /**
   * A comment on the active cell (Ctrl+Alt+M, the menu), as in Google Sheets:
   * a reply in the cell's open thread when it has one, else a new thread.
   */
  startComment(): void {
    if (!this.mayComment) return;
    const { row, col } = this.selection.active;
    this.letGoAt = null;
    const here = threadAt(this.sheet, row, col);
    if (here && !here.comment.resolved) this.replyRequested = true;
    else this.commentDraft = { tabId: this.activeSheetId, row, col };
    this.emit();
  }

  cancelComment(): void {
    if (!this.commentDraft) return;
    this.commentDraft = null;
    this.emit();
  }

  /** Goes to a thread's cell, its card showing (a link to a comment). */
  openThread(threadId: string): void {
    for (const tab of this.engine.workbook.sheets) {
      const comment = tab.comments.find((c) => c.id === threadId);
      if (!comment?.cell) continue;
      this.focusedThread = threadId;
      this.letGoAt = null;
      this.goTo(tab.id, comment.cell.row, comment.cell.col);
      this.emit();
      return;
    }
  }

  /** The thread whose card shows: the active cell's (the one a link opened first), unless it was let go of or a new comment is being written. */
  pickedThread(): Thread | null {
    if (this.options.comments === false || this.commentDraft || this.letGoAt === this.selection) return null;
    const { row, col } = this.selection.active;
    const focused = this.focusedThread && this.sheet.comments.find((c) => c.id === this.focusedThread);
    if (focused && focused.cell?.row === row && focused.cell.col === col) return { tabId: this.activeSheetId, comment: focused };
    return threadAt(this.sheet, row, col) ?? null;
  }

  /** Lets go of the picked thread's card (Escape, a click away). False when none was showing. */
  letGoOfThread(): boolean {
    if (!this.pickedThread()) return false;
    this.letGoAt = this.selection;
    this.focusedThread = null;
    this.emit();
    return true;
  }

  /** A click on the grid picks the clicked cell's thread again, also one let go of before. */
  repickThread(): void {
    if (this.letGoAt === null) return;
    this.letGoAt = null;
    this.emit();
  }

  // -------------------------------------------------------------------------
  // Connected tables
  // -------------------------------------------------------------------------

  /** The connected table on the active tab that holds (row, col). */
  dataTableAt(row: number, col: number): DataTable | undefined {
    return this.sheet.dataTables.find((t) => row >= t.range.r1 && row <= t.range.r2 && col >= t.range.c1 && col <= t.range.c2);
  }

  /** Selects a connected table of the active tab, header and records. */
  selectDataTable(id: string): void {
    const table = this.sheet.dataTables.find((t) => t.id === id);
    if (!table) return;
    const { r1, c1 } = table.range;
    this.select({ ranges: [{ ...table.range }], active: { row: r1, col: c1 }, anchor: { row: r1, col: c1 } });
  }

  /** Asks the WeldSuite data panel to refresh, edit or disconnect a connected table, and opens it. */
  requestTableAction(id: string, action: DataTableAction): void {
    if (this.readOnly) return;
    this.tableRequest = { id, action };
    this.panel = 'data';
    this.emit();
  }

  /** The table action waiting for the data panel, now taken. */
  takeTableRequest(): { id: string; action: DataTableAction } | null {
    const request = this.tableRequest;
    this.tableRequest = null;
    return request;
  }

  /** Whether the sheet's filter is the one on this connected table's header. */
  tableFiltered(id: string): boolean {
    const table = this.sheet.dataTables.find((t) => t.id === id);
    const filter = this.sheet.filter;
    return !!table && !!filter && filter.range.r1 === table.range.r1 && filter.range.c1 === table.range.c1 && filter.range.c2 === table.range.c2;
  }

  /** Filters a connected table (its header gets the filter buttons: sort and filter), or removes that filter. A sheet has one filter. */
  toggleTableFilter(id: string): void {
    const table = this.sheet.dataTables.find((t) => t.id === id);
    if (!table) return;
    const filter = this.tableFiltered(id) ? null : { range: { ...table.range }, columns: [] };
    this.apply({ type: 'setFilter', sheetId: this.activeSheetId, filter });
  }

  /** Whether a cell of the active tab has a thread: true for an open one, false for only resolved ones. */
  commentAt(row: number, col: number): boolean | undefined {
    const sheet = this.sheet;
    if (sheet.comments.length === 0) return undefined;
    let memo = this.commentMemo;
    if (memo?.version !== this.contentVersion || memo.sheetId !== this.activeSheetId) {
      const cells = new Map<number, boolean>();
      for (const c of sheet.comments) {
        if (!c.cell) continue;
        const key = c.cell.row * 16_384 + c.cell.col;
        cells.set(key, cells.get(key) === true || !c.resolved);
      }
      memo = { version: this.contentVersion, sheetId: this.activeSheetId, cells };
      this.commentMemo = memo;
    }
    return memo.cells.get(row * 16_384 + col);
  }

  /** The pivot table the active cell holds or shows part of (the pivot editor edits it). */
  get pivot(): PivotTable | null {
    const { row, col } = this.selection.active;
    return pivotTableAt(this.engine, this.activeSheetId, row, col);
  }

  /**
   * A cell's style: its own, over what a pivot table gives its output (bold
   * headings and totals, the number format of the field a value sums).
   */
  cellStyle(row: number, col: number): CellStyle | undefined {
    const own = this.engine.workbook.style(this.sheet, row, col);
    const pivot = this.pivotStyle(row, col);
    return pivot ? { ...pivot, ...own } : own;
  }

  private pivotStyle(row: number, col: number): CellStyle | undefined {
    for (const t of this.pivotTables()) {
      const a = t.area;
      if (row < a.r1 || row > a.r2 || col < a.c1 || col > a.c2) continue;
      const i = row - a.r1;
      const value = t.layout.valueOf[col - a.c1] ?? -1;
      const style: CellStyle = {};
      if (i < t.layout.headerRows || t.layout.totalRows.includes(i)) style.bold = true;
      const numFmt = value >= 0 && i >= t.layout.headerRows ? t.formats[value] : undefined;
      if (numFmt) style.numFmt = numFmt;
      return style;
    }
    return undefined;
  }

  /** The pivot tables on the active sheet with their layout, worked out once per change. */
  private pivotTables(): PivotOutput[] {
    const memo = this.pivotMemo;
    if (memo?.version === this.contentVersion && memo.sheetId === this.activeSheetId) return memo.tables;
    const tables = pivotTablesOn(this.engine, this.activeSheetId).map((t) => ({ ...t, formats: this.valueFormats(t) }));
    this.pivotMemo = { version: this.contentVersion, sheetId: this.activeSheetId, tables };
    return tables;
  }

  /** For each value of a pivot table, the number format of its field's first value (none for counts). */
  private valueFormats(t: PivotTableLayout): (string | undefined)[] {
    const source = t.source!;
    const sheet = this.engine.workbook.getSheet(source.sheetId);
    if (!sheet) return [];
    const { r1, c1, c2 } = source.range;
    const fieldCol = (field: string) => {
      for (let c = c1; c <= c2; c++) {
        const name = this.engine.getValue(source.sheetId, r1, c);
        if (typeof name === 'string' && name.trim().toLowerCase() === field.trim().toLowerCase()) return c;
      }
      return -1;
    };
    return t.spec.values.map((v) => {
      if (v.fn === 'COUNT' || v.fn === 'COUNTA' || v.fn === 'COUNTUNIQUE') return undefined;
      const col = fieldCol(v.field);
      return col < 0 ? undefined : this.engine.workbook.style(sheet, r1 + 1, col)?.numFmt;
    });
  }

  /** The conditional formatting a cell gets right now, if any. */
  conditionalStyle(row: number, col: number): ConditionalStyle | undefined {
    const sheet = this.sheet;
    const preview = this.previewRule?.sheetId === sheet.id ? this.previewRule.rule : null;
    if (sheet.conditionalFormats.length === 0 && !preview) return undefined;
    if (this.ruleMemo?.version !== this.version) this.ruleMemo = { version: this.version, formats: new Map(), styles: new Map() };
    const key = row * 16_384 + col;
    const memo = this.ruleMemo.styles;
    if (!memo.has(key)) {
      const formats = preview ? withPreview(sheet.conditionalFormats, preview) : sheet.conditionalFormats;
      memo.set(key, conditionalStyleAt(this.engine, { id: sheet.id, conditionalFormats: formats }, row, col, this.ruleMemo.formats));
    }
    return memo.get(key);
  }

  /** Shows a rule being edited on its sheet (the active one) before it is saved (null: no preview). */
  setPreviewRule(rule: ConditionalFormat | null, sheetId = this.activeSheetId): void {
    if (rule === null && this.previewRule === null) return;
    this.previewRule = rule && { sheetId, rule };
    this.emit();
  }

  /** The validation rule a cell on the active sheet follows. */
  validationAt(row: number, col: number): DataValidation | undefined {
    const sheet = this.sheet;
    return sheet.validations.length ? validationAt(sheet, row, col) : undefined;
  }

  /** The cell's value fails its validation rule (shown with a marker). */
  isInvalid(row: number, col: number): boolean {
    const rule = this.validationAt(row, col);
    if (!rule) return false;
    const value = this.engine.getValue(this.activeSheetId, row, col);
    return !passesValidation(this.engine, { sheetId: this.activeSheetId, row, col }, rule, value, this.options.locale);
  }

  /** Ticks or unticks a checkbox cell. */
  toggleCheckbox(row: number, col: number): void {
    if (this.readOnly || this.validationAt(row, col)?.criteria.type !== 'checkbox') return;
    const current = this.engine.getValue(this.activeSheetId, row, col);
    this.apply({ type: 'setCells', sheetId: this.activeSheetId, cells: [[row, col, { v: current !== true }]] });
  }

  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  get sheet(): Sheet {
    return this.engine.workbook.getSheet(this.activeSheetId) ?? this.engine.workbook.sheets[0]!;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  // -------------------------------------------------------------------------
  // Applying ops
  // -------------------------------------------------------------------------

  setPeers(peers: Peer[], now = Date.now()): void {
    const before = new Map(this.peers.map((p) => [p.clientId, p.presence]));
    for (const p of peers) {
      if (p.presence && !samePlace(before.get(p.clientId), p.presence)) this.peerMoves.set(p.clientId, now);
    }
    for (const id of this.peerMoves.keys()) if (!peers.some((p) => p.clientId === id)) this.peerMoves.delete(id);
    this.peers = peers;
    this.emit();
  }

  /** When this person last moved to another cell or sheet, or started or stopped typing; undefined if never seen moving. */
  peerMovedAt(clientId: string): number | undefined {
    return this.peerMoves.get(clientId);
  }

  /** Shows what an agent points at, on another sheet if need be; the grid scrolls to it. The person's own selection stays. */
  pointAt(pointer: AgentPointer | null, now = Date.now()): void {
    if (!pointer && !this.pointer) return;
    if (pointer && !this.engine.workbook.getSheet(pointer.sheetId)) return;
    this.pointer = pointer;
    this.pointerMovedAt = now;
    if (pointer && !this.editing) this.setActiveSheet(pointer.sheetId);
    this.emit();
  }

  /** Jumps to a cell, on another sheet if need be (following someone in the sheet). */
  goTo(sheetId: string, row: number, col: number): void {
    this.setActiveSheet(sheetId);
    if (this.activeSheetId !== sheetId) return;
    const sheet = this.sheet;
    this.select(cellSelection(Math.min(row, sheet.rowCount - 1), Math.min(col, sheet.colCount - 1)));
  }

  /** The workspace's country came in after the sheet opened: how dates and decimals are typed follows it. The language itself does not change while a sheet is open. */
  followRegion(locale: FormatLocale): void {
    const now = this.options.locale;
    if (locale.decimal !== now.decimal || (locale.shortDate === now.shortDate && locale.otherDecimal === now.otherDecimal)) return;
    this.options.locale = locale;
    this.emit();
  }

  setReadOnly(readOnly: boolean): void {
    if (this.readOnly === readOnly) return;
    this.readOnly = readOnly;
    if (readOnly) this.editing = null;
    this.emit();
  }

  /**
   * Applies a local op and records it for undo. False when it was not: the
   * sheet is read-only, or it writes over what a pivot table shows.
   */
  apply(op: Op): boolean {
    if (this.readOnly) return false;
    const normalized = normalize(op);
    if (this.breaksPivot(normalized)) {
      this.notify?.('pivotResults');
      this.emit();
      return false;
    }
    const before = this.selection;
    const sheetId = this.activeSheetId;
    const inverse = this.run(normalized);
    this.copied = null;
    this.undoStack.push({ op: normalized, inverse, sheetId, selection: before });
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    this.ensureActiveSheet();
    this.options.onOp?.(normalized);
    if (!this.committing) this.leaveFiltered();
    this.emit();
    return true;
  }

  /**
   * The active cell is never in a row the filter hides, where what is typed
   * next would go unseen: it moves to the next row that shows, else the
   * previous one.
   */
  private leaveFiltered(): void {
    const { rows, rowCount } = this.sheet;
    const { row, col } = this.selection.active;
    if (!rows.isFiltered(row)) return;
    const to = visibleNeighbour((i) => !rows.isCollapsed(i), rowCount, row, row);
    if (to >= 0) this.selection = cellSelection(to, col);
  }

  /**
   * Whether an op puts something in a cell a pivot table fills with its
   * results: the table would have no room and show only an error. Writing over
   * the whole table is fine (its formula is then replaced or moved too), and so
   * is emptying cells, which hold nothing of their own there.
   */
  private breaksPivot(op: Op): boolean {
    const written = new Map<string, CellPatch[]>();
    const collect = (o: Op) => {
      if (o.type === 'batch') o.ops.forEach(collect);
      else if (o.type === 'setCells') written.set(o.sheetId, [...(written.get(o.sheetId) ?? []), ...o.cells]);
    };
    collect(op);
    for (const [sheetId, cells] of written) {
      if (!this.engine.workbook.getSheet(sheetId)) continue;
      for (const spill of this.engine.spillsOn(sheetId)) {
        const formula = this.engine.cellFormula(sheetId, spill.row, spill.col);
        if (!formula || !isPivotFormula(formula)) continue;
        const { r1, c1, r2, c2 } = spill.area;
        const inside = cells.filter(([row, col]) => row >= r1 && row <= r2 && col >= c1 && col <= c2);
        if (inside.some(([row, col]) => row === spill.row && col === spill.col)) continue;
        if (inside.some(([, , content]) => content && (content.f !== undefined || (content.v ?? null) !== null))) return true;
      }
    }
    return false;
  }

  /**
   * Applies `op`, then the op `after` works out from its result (None: nothing
   * more), as one undo step: a pivot table and the column widths that fit it.
   */
  applyThen(op: Op, after: () => Op | null): void {
    if (!this.apply(op)) return;
    const entry = this.undoStack.at(-1);
    const next = entry ? after() : null;
    if (next && entry) this.foldInto(entry, next);
  }

  /** Applies `op` as part of an undo step already taken, so one undo reverts both. */
  private foldInto(entry: UndoEntry, op: Op): void {
    const normalized = normalize(op);
    const inverse = this.run(normalized);
    entry.op = { type: 'batch', ops: [entry.op, normalized] };
    entry.inverse = { type: 'batch', ops: [inverse, entry.inverse] };
    this.options.onOp?.(normalized);
    this.emit();
  }

  undo(): void {
    if (this.readOnly) return;
    const entry = this.undoStack.pop();
    if (!entry) return;
    const redoInverse = this.run(entry.inverse);
    this.redoStack.push({ op: entry.inverse, inverse: redoInverse, sheetId: entry.sheetId, selection: this.selection });
    this.options.onOp?.(entry.inverse);
    this.restore(entry);
  }

  redo(): void {
    if (this.readOnly) return;
    const entry = this.redoStack.pop();
    if (!entry) return;
    const inverse = this.run(entry.inverse);
    this.undoStack.push({ op: entry.inverse, inverse, sheetId: entry.sheetId, selection: this.selection });
    this.options.onOp?.(entry.inverse);
    this.restore(entry);
  }

  private run(op: Op): Op {
    this.contentVersion++;
    return this.options.applyOp ? this.options.applyOp(op) : applyOp(this.engine, op);
  }

  /**
   * Someone else's op was applied (under this user's unconfirmed edits). Undo
   * and redo entries are moved past it, newest first, so undoing still
   * reverses this user's own change where it now is.
   */
  remoteOp(op: Op): void {
    this.rebaseHistory(op);
    this.followRemote(op);
    this.afterOutsideChange();
  }

  /** Moves the undo and redo entries past an op that is not in them, newest first. */
  private rebaseHistory(op: Op): void {
    for (const stack of [this.undoStack, this.redoStack]) {
      let against = op;
      for (let i = stack.length - 1; i >= 0; i--) {
        const entry = stack[i]!;
        const inverse = transform(entry.inverse, against, true);
        against = transform(against, entry.inverse, false);
        entry.inverse = inverse;
      }
    }
  }

  /**
   * Moves what the user points at through rows and columns the other person
   * inserted, deleted or moved, so a cell being edited is still that cell
   * (Enter must not write into whatever now sits at its old address). An edit
   * whose cell was deleted is dropped.
   */
  private followRemote(op: Op): void {
    this.selection = selectionAfter(op, this.activeSheetId, this.selection);
    for (const [id, sel] of this.selections) this.selections.set(id, selectionAfter(op, id, sel));
    const edit = this.editing;
    if (!edit) return;
    const cell = cellAfter(op, edit.sheetId, edit);
    this.editing = cell ? { ...edit, row: cell.row, col: cell.col } : null;
  }

  /** The room sent a fresh copy of the workbook (first load is the constructor). Undo history no longer applies. */
  replaceEngine(engine: Engine): void {
    this.engine = engine;
    this.undoStack = [];
    this.redoStack = [];
    this.editing = null;
    this.afterOutsideChange();
  }

  /** Keeps the active sheet and selection valid after a change this user did not make. */
  private afterOutsideChange(): void {
    this.contentVersion++;
    this.ensureActiveSheet();
    const sheet = this.sheet;
    const { active } = this.selection;
    if (active.row >= sheet.rowCount || active.col >= sheet.colCount) {
      // Rows or columns under the selection were deleted.
      this.selection = cellSelection(Math.min(active.row, sheet.rowCount - 1), Math.min(active.col, sheet.colCount - 1));
      if (this.editing?.sheetId === sheet.id) this.editing = null;
    }
    if (!this.editing) this.leaveFiltered();
    this.emit();
  }

  private restore(entry: UndoEntry): void {
    this.editing = null;
    if (this.engine.workbook.getSheet(entry.sheetId)) {
      this.activeSheetId = entry.sheetId;
      this.selection = entry.selection;
    }
    this.ensureActiveSheet();
    this.leaveFiltered();
    this.emit();
  }

  private ensureActiveSheet(): void {
    const { workbook } = this.engine;
    // An edit open on a sheet that is gone would otherwise be committed into another one.
    if (this.editing && !workbook.getSheet(this.editing.sheetId)) this.editing = null;
    if (workbook.getSheet(this.activeSheetId)) return;
    this.activeSheetId = this.editing?.sheetId ?? workbook.sheets[0]!.id;
    this.selection = this.selections.get(this.activeSheetId) ?? cellSelection(0, 0);
  }

  // -------------------------------------------------------------------------
  // Selection and navigation
  // -------------------------------------------------------------------------

  setActiveSheet(sheetId: string): void {
    const elsewhere = !!this.editing && this.editing.sheetId !== this.activeSheetId;
    if ((sheetId === this.activeSheetId && !elsewhere) || !this.engine.workbook.getSheet(sheetId)) return;
    // A refused edit belongs to the sheet being left: drop it.
    if (!this.commitEdit()) this.editing = null;
    this.showSheet(sheetId);
    this.dropChart();
    this.followPivot();
    this.emit();
  }

  /**
   * A click on a sheet's tab. While a formula is being typed the sheet only
   * comes up, to point at its cells: the edit goes on, and Enter, Tab and
   * Escape end it on the sheet it is on.
   */
  openTab(sheetId: string): void {
    if (!this.editing || !isFormulaText(this.editing.text)) {
      this.setActiveSheet(sheetId);
      return;
    }
    if (sheetId === this.activeSheetId || !this.engine.workbook.getSheet(sheetId)) return;
    this.showSheet(sheetId);
    this.dropChart();
    if (this.panel === 'pivot') this.panel = null;
    this.emit();
  }

  private showSheet(sheetId: string): void {
    if (sheetId === this.activeSheetId) return;
    this.selections.set(this.activeSheetId, this.selection);
    this.activeSheetId = sheetId;
    this.copied = null;
    this.selection = this.selections.get(sheetId) ?? cellSelection(0, 0);
  }

  /** The open edit when it is in a cell of the sheet that shows. */
  get editingHere(): EditState | null {
    return this.editing?.sheetId === this.sheet.id ? this.editing : null;
  }

  /** The name of the sheet the open edit is on; the active one's when nothing is being edited. */
  get editSheetName(): string {
    return (this.editing && this.engine.workbook.getSheet(this.editing.sheetId)?.name) ?? this.sheet.name;
  }

  /** Commits the edit and stays on the sheet that shows, when the edit is on another one (a click on a cell of this one). */
  commitAndStay(): boolean {
    const shown = this.activeSheetId;
    if (!this.commitEdit()) return false;
    this.setActiveSheet(shown);
    return true;
  }

  /** Selecting cells puts a picked chart down, and opens the pivot editor on a pivot table. */
  select(selection: Selection): void {
    this.tabStartCol = null;
    this.selection = selection;
    this.dropChart();
    this.followPivot();
    this.emit();
  }

  /** The pivot editor comes up on a pivot table's cells and goes off them; other panels stay. */
  private followPivot(): void {
    if (this.panel !== null && this.panel !== 'pivot') return;
    const { row, col } = this.selection.active;
    this.panel = pivotTableAt(this.engine, this.activeSheetId, row, col) ? 'pivot' : null;
  }

  private dropChart(): void {
    if (this.selectedChart === null) return;
    this.selectedChart = null;
    if (this.panel === 'chart') this.panel = null;
  }

  /** Arrow keys: move (or with `extend`, grow the selection); `jump` goes to the edge of the data. */
  move(dRow: number, dCol: number, opts: { extend?: boolean; jump?: boolean } = {}): void {
    const sheet = this.sheet;
    this.tabStartCol = null;
    const from = opts.extend ? this.extentCorner() : this.selection.active;
    const [r, c] = opts.jump ? this.dataEdge(from.row, from.col, dRow, dCol) : [from.row + dRow, from.col + dCol];
    let to = { row: clamp(r, 0, sheet.rowCount - 1), col: clamp(c, 0, sheet.colCount - 1) };
    if (!opts.extend) to = this.stepOverMerge(from, to, dRow, dCol);
    to = this.stepOverHidden(from, to, dRow, dCol);
    this.selection = opts.extend ? extendTo(this.selection, to) : cellSelection(to.row, to.col);
    this.emit();
  }

  /** Moving into a merged cell lands on its top-left; moving out of one leaves from its far edge. */
  private stepOverMerge(from: CellPos, to: CellPos, dRow: number, dCol: number): CellPos {
    const sheet = this.sheet;
    const merge = sheet.mergeAt(to.row, to.col);
    if (!merge || (dRow === 0 && dCol === 0)) return to;
    if (merge.r1 !== from.row || merge.c1 !== from.col) return { row: merge.r1, col: merge.c1 };
    return {
      row: dRow > 0 ? Math.min(sheet.rowCount - 1, merge.r2 + 1) : to.row,
      col: dCol > 0 ? Math.min(sheet.colCount - 1, merge.c2 + 1) : to.col,
    };
  }

  /**
   * A move lands on a cell that shows: past rows and columns that are hidden
   * (by a filter or by hand), or back where it came from when nothing shows
   * that way. A row the filter hid as its cell was changed is left for the
   * next one, whichever way the move goes.
   */
  private stepOverHidden(from: CellPos, to: CellPos, dRow: number, dCol: number): CellPos {
    const { rows, cols, rowCount, colCount } = this.sheet;
    const next = (dims: typeof rows, count: number, at: number, start: number, step: number): number => {
      const forward = step >= 0 ? 1 : -1;
      for (let i = at; i >= 0 && i < count; i += forward) if (!dims.isCollapsed(i)) return i;
      if (!dims.isCollapsed(start)) return start;
      const near = visibleNeighbour((i) => !dims.isCollapsed(i), count, start, start);
      return near < 0 ? at : near;
    };
    return { row: next(rows, rowCount, to.row, from.row, dRow), col: next(cols, colCount, to.col, from.col, dCol) };
  }

  /** Enter/Tab inside a multi-cell selection walks through it instead of leaving it. */
  advance(dRow: number, dCol: number): void {
    const r = primaryRange(this.selection);
    // A merged cell, selected whole (as merging leaves it), is one cell: Enter leaves it.
    const merge = this.sheet.mergeAt(r.r1, r.c1);
    const oneMerge = !!merge && merge.r1 === r.r1 && merge.c1 === r.c1 && merge.r2 === r.r2 && merge.c2 === r.c2;
    const single = ((r.r1 === r.r2 && r.c1 === r.c2) || oneMerge) && this.selection.ranges.length === 1;
    if (single) {
      const startCol = this.tabStartCol;
      if (dRow === 0) {
        // Tab: remember where the run started.
        this.move(dRow, dCol);
        this.tabStartCol = startCol ?? r.c1;
        return;
      }
      this.move(dRow, dCol);
      // Enter after a run of Tabs returns to the column it started in.
      if (startCol !== null && dCol === 0) this.selection = cellSelection(this.selection.active.row, startCol);
      this.emit();
      return;
    }
    // Walking through a range steps over hidden rows and columns and the cells a merge hides, onto the next cell that shows.
    let active = walkRange(r, this.selection.active, dRow, dCol);
    const cells = (r.r2 - r.r1 + 1) * (r.c2 - r.c1 + 1);
    for (let i = 0; i < Math.min(cells, WALK_LIMIT) && this.isCovered(active); i++) active = walkRange(r, active, dRow, dCol);
    this.selection = { ...this.selection, active };
    this.emit();
  }

  /** A cell that does not show: in a hidden row or column, or inside a merge other than its top-left. */
  private isCovered({ row, col }: CellPos): boolean {
    if (this.sheet.rows.isCollapsed(row) || this.sheet.cols.isCollapsed(col)) return true;
    const m = this.sheet.merges.length ? this.sheet.mergeAt(row, col) : undefined;
    return !!m && (m.r1 !== row || m.c1 !== col);
  }

  /** The corner of the primary range opposite the anchor (what shift+arrow moves). */
  private extentCorner(): CellPos {
    const r = primaryRange(this.selection);
    const a = this.selection.anchor;
    return { row: a.row === r.r1 ? r.r2 : r.r1, col: a.col === r.c1 ? r.c2 : r.c1 };
  }

  private hasValue(row: number, col: number): boolean {
    return this.engine.getValue(this.activeSheetId, row, col) !== null;
  }

  /** Ctrl+arrow: to the last filled cell of a block, or the next filled cell, or the sheet edge. */
  private dataEdge(row: number, col: number, dRow: number, dCol: number): [number, number] {
    const sheet = this.sheet;
    /** The next cell that shows, or null at the edge. */
    const step = ([r, c]: [number, number]): [number, number] | null => {
      do {
        r += dRow;
        c += dCol;
        if (r < 0 || c < 0 || r >= sheet.rowCount || c >= sheet.colCount) return null;
      } while (sheet.rows.isCollapsed(r) || sheet.cols.isCollapsed(c));
      return [r, c];
    };
    let at: [number, number] = [row, col];
    let next = step(at);
    const inBlock = this.hasValue(row, col) && !!next && this.hasValue(...next);
    while (next && (!inBlock || this.hasValue(...next))) {
      at = next;
      if (!inBlock && this.hasValue(...at)) break;
      next = step(at);
    }
    return at;
  }

  // -------------------------------------------------------------------------
  // Cell editing
  // -------------------------------------------------------------------------

  /** What the editor shows for a cell (of the active sheet by default): '=' + localized formula, or the value as typed. */
  inputText(row: number, col: number, sheetId = this.activeSheetId): string {
    const cell = this.engine.getCell(sheetId, row, col);
    const sheet = this.engine.workbook.getSheet(sheetId);
    if (!cell || !sheet) return '';
    if (cell.f !== undefined) return `=${localizeFormula(cell.f, this.options.formulaLocale)}`;
    return this.valueAsInput(cell.v, this.engine.workbook.style(sheet, row, col));
  }

  /** What the formula bar shows for a cell: what was typed, or for a cell another one fills (a pivot table's results) its value. */
  barText(row: number, col: number): string {
    if (this.engine.getCell(this.activeSheetId, row, col)) return this.inputText(row, col);
    return this.valueAsInput(this.engine.getValue(this.activeSheetId, row, col), this.cellStyle(row, col));
  }

  /** Bumped on every change to the workbook (not the selection): what lookups over its cells key on. */
  get contentRevision(): number {
    return this.contentVersion;
  }

  /** Writes typed input into cells of any sheets, as one change (replace all). */
  setInputs(entries: { sheetId: string; row: number; col: number; text: string }[]): void {
    const bySheet = new Map<string, CellPatch[]>();
    for (const e of entries) {
      const cells = bySheet.get(e.sheetId) ?? [];
      cells.push([e.row, e.col, this.contentFor(e.text)]);
      bySheet.set(e.sheetId, cells);
    }
    if (bySheet.size === 0) return;
    this.apply({ type: 'batch', ops: [...bySheet].map(([sheetId, cells]) => ({ type: 'setCells', sheetId, cells }) as Op) });
  }

  private valueAsInput(v: Scalar, style: CellStyle | undefined): string {
    if (v === null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (isError(v)) return v.code;
    if (typeof v === 'string') {
      // Text that would read back as something else keeps a leading apostrophe.
      const parsed = parseInput(v, { locale: this.options.locale });
      return parsed.kind === 'value' && parsed.value === v ? v : `'${v}`;
    }
    return this.numberAsInput(v, style?.numFmt);
  }

  /** Dates edit as dates, percentages as "12%", everything else as a plain number. */
  private numberAsInput(v: number, fmt: string | undefined): string {
    if (fmt && isDateFormat(fmt)) {
      const hasDate = Math.floor(v) !== 0;
      const hasTime = v % 1 !== 0;
      const code = [hasDate ? dateInputCode(this.options.locale) : '', hasTime ? 'h:mm:ss' : ''].filter(Boolean).join(' ');
      return formatValue(v, code || dateInputCode(this.options.locale), this.options.locale).text;
    }
    if (fmt && formatCategory(fmt) === 'percent') {
      return `${this.plainNumber(v * 100)}%`;
    }
    return this.plainNumber(v);
  }

  /** A number with all its digits: General shortens a barcode to 4.00638E+12, which would be written back on an edit. */
  private plainNumber(v: number): string {
    const text = Number.isSafeInteger(v) ? String(v) : numberToText(v);
    return text.replace('.', this.options.locale.decimal);
  }

  beginEdit(opts: { text?: string; origin?: 'cell' | 'bar' } = {}): void {
    if (this.readOnly) return;
    // Nothing is typed into a row the filter hides.
    this.leaveFiltered();
    const { row, col } = this.selection.active;
    const replace = opts.text !== undefined;
    if (this.isPivotOutput(row, col, opts.text)) {
      // Clicking into the formula bar only looks at the cell; typing there gets the notice.
      if (replace || opts.origin !== 'bar') this.notify?.('pivotResults');
      this.emit();
      return;
    }
    this.editing = {
      sheetId: this.activeSheetId,
      row,
      col,
      text: opts.text ?? this.inputText(row, col),
      origin: opts.origin ?? 'cell',
      replace,
    };
    this.emit();
  }

  /**
   * A cell a pivot table shows its results in, which is changed through the
   * pivot editor. The table's own first cell can be edited as the formula it
   * is, but not be typed over with a value (`typed`); Delete removes the table.
   */
  private isPivotOutput(row: number, col: number, typed?: string): boolean {
    const table = pivotTableAt(this.engine, this.activeSheetId, row, col);
    if (!table?.area) return false;
    const own = table.row === row && table.col === col;
    return own ? typed !== undefined && !typed.startsWith('=') : true;
  }

  updateEdit(text: string, origin?: 'cell' | 'bar'): void {
    if (!this.editing) return;
    this.editing = { ...this.editing, text, origin: origin ?? this.editing.origin };
    this.emit();
  }

  cancelEdit(): void {
    if (!this.editing) return;
    this.showSheet(this.editing.sheetId);
    this.editing = null;
    this.emit();
  }

  /**
   * Writes the edit into the cell. Returns false when a strict validation rule
   * refused it: the edit then stays open, with its text, to be corrected.
   */
  commitEdit(): boolean {
    const edit = this.editing;
    if (!edit) return true;
    // Back to the sheet the edit is on, when a formula was pointing at another.
    this.showSheet(edit.sheetId);
    this.editing = null;
    // Unchanged text is a no-op, unless committing repairs it (an unclosed "(" stored earlier).
    if (edit.text === this.inputText(edit.row, edit.col) && closeOpenParens(edit.text) === edit.text) {
      this.emit();
      return true;
    }
    // Enter and Tab go on from the cell that was typed in, even when the filter just hid its row.
    this.committing = true;
    const done = this.setInput(edit.row, edit.col, edit.text);
    this.committing = false;
    if (done) return true;
    this.editing = { ...edit, replace: false };
    this.emit();
    return false;
  }

  /** Interprets typed text (number, date, %, formula, …) and writes it to a cell; false when a strict rule refused it. */
  setInput(row: number, col: number, text: string): boolean {
    const content = this.contentFor(text);
    // A strict rule refuses a typed value that fails it; a formula's result is only marked.
    const rule = this.validationAt(row, col);
    if (rule?.strict && content?.f === undefined) {
      const value = content?.v ?? null;
      if (!passesValidation(this.engine, { sheetId: this.activeSheetId, row, col }, rule, value, this.options.locale)) {
        this.options.onInputRefused?.(rule);
        this.emit();
        return false;
      }
    }
    const ops: Op[] = [{ type: 'setCells', sheetId: this.activeSheetId, cells: [[row, col, content]] }];
    const numFmt = this.impliedFormat(text, row, col);
    if (numFmt) {
      ops.push({ type: 'formatRanges', sheetId: this.activeSheetId, ranges: [{ r1: row, c1: col, r2: row, c2: col }], patch: { numFmt } });
    }
    // Text typed into a wrapped cell grows its row to fit.
    this.withRowFit(() => [row], () => this.apply({ type: 'batch', ops }));
    return true;
  }

  /** Writes the same input into every cell of the selection (ctrl+enter). */
  fillSelection(text: string): void {
    if (this.editing) this.showSheet(this.editing.sheetId);
    const cells: CellPatch[] = [];
    const sheet = this.sheet;
    const anchor = this.selection.active;
    for (const r of this.selection.ranges) {
      const g = clampToGrid(r, sheet.rowCount, sheet.colCount);
      for (const row of shownRows(sheet.rows, g.r1, g.r2)) {
        for (let col = g.c1; col <= g.c2; col++) {
          const content = this.contentFor(text);
          if (content?.f !== undefined) content.f = translateFormula(content.f, row - anchor.row, col - anchor.col);
          cells.push([row, col, content]);
        }
      }
    }
    this.editing = null;
    this.apply({ type: 'setCells', sheetId: this.activeSheetId, cells });
  }

  // -------------------------------------------------------------------------
  // Autofill
  // -------------------------------------------------------------------------

  /** A cell as a fill reads it: content, own style and number format. */
  fillCell = (row: number, col: number): FillCell => {
    const cell = this.sheet.cells.get(row, col);
    return { content: contentOf(cell), style: cell?.s ?? null, numFmt: this.engine.workbook.style(this.sheet, row, col)?.numFmt };
  };

  /** The selection a fill starts from: its one range, within the grid; null for several ranges. */
  fillSource(): Range | null {
    if (this.selection.ranges.length !== 1) return null;
    const sheet = this.sheet;
    return clampToGrid(primaryRange(this.selection), sheet.rowCount, sheet.colCount);
  }

  /**
   * The fill handle was let go over `target`: the selection continues into it
   * as a series (`toggle`: Ctrl held, copy instead), or, pulled back inside
   * the selection, the cells it left are cleared. The fill becomes the selection.
   */
  fill(target: Range, toggle = false): void {
    const source = this.fillSource();
    if (!source || this.readOnly) return;
    const sheet = this.sheet;
    const t = capFill(source, clampToGrid(target, sheet.rowCount, sheet.colCount));
    const { anchor, active } = this.selection;
    const inside = (r: Range, row: number, col: number) => row >= r.r1 && row <= r.r2 && col >= r.c1 && col <= r.c2;
    if (inside(source, t.r1, t.c1) && inside(source, t.r2, t.c2)) {
      if (t.r2 === source.r2 && t.c2 === source.c2) return;
      const cells: CellPatch[] = [];
      sheet.cells.forEachInRange(source, (row, col, cell) => {
        if (!inside(t, row, col) && !sheet.rows.isFiltered(row) && (cell.v !== null || cell.f !== undefined)) cells.push([row, col, null]);
      });
      if (cells.length) this.apply({ type: 'setCells', sheetId: this.activeSheetId, cells });
      const keep = (p: CellPos) => ({ row: Math.min(p.row, t.r2), col: Math.min(p.col, t.c2) });
      this.select({ ranges: [t], active: keep(active), anchor: keep(anchor) });
      return;
    }
    this.applyFill(source, t, { toggle, locale: this.options.locale });
    this.select({ ranges: [t], active, anchor });
  }

  /**
   * How a fill runs over the rows a filter shows: the hidden ones are neither
   * read nor written, so the block is counted in rows that show (`rowAt` gives
   * the sheet's row for each).
   */
  private overShown(source: Range, target: Range): { source: Range; target: Range; cellAt: (row: number, col: number) => FillCell; rowAt?: (i: number) => number } {
    const { rows } = this.sheet;
    const [r1, r2] = [Math.min(source.r1, target.r1), Math.max(source.r2, target.r2)];
    if (rows.filteredIn(r1, r2).length === 0) return { source, target, cellAt: this.fillCell };
    const shown = shownRows(rows, r1, r2);
    const counted = (r: Range): Range => ({ ...r, r1: shown.findIndex((row) => row >= r.r1), r2: shown.findLastIndex((row) => row <= r.r2) });
    return { source: counted(source), target: counted(target), cellAt: (i, col) => this.fillCell(shown[i]!, col), rowAt: (i) => shown[i]! };
  }

  private applyFill(source: Range, target: Range, opts: FillOptions): void {
    const over = this.overShown(source, target);
    if (over.source.r1 < 0 || over.source.r2 < over.source.r1) return;
    const result = autofill(over.source, over.target, over.cellAt, { ...opts, rowAt: over.rowAt });
    if (!result || result.setCells.length === 0) return;
    const sheetId = this.activeSheetId;
    this.apply({
      type: 'batch',
      ops: [
        { type: 'setCells', sheetId, cells: result.setCells },
        { type: 'setStyles', sheetId, cells: result.setStyles },
      ],
    });
  }

  /** What the last cell of a fill to `target` would show (the hint next to the dragged handle). */
  fillHint(target: Range, toggle = false): string | null {
    const source = this.fillSource();
    if (!source) return null;
    const vertical = target.r1 !== source.r1 || target.r2 !== source.r2;
    const line = vertical ? this.selection.active.col : this.selection.active.row;
    const over = this.overShown(source, target);
    const at = vertical || !over.rowAt ? line : over.source.r1;
    const last = lastFilled(over.source, over.target, at, over.cellAt, { toggle, locale: this.options.locale, rowAt: over.rowAt });
    const v = last?.content?.v;
    if (v === undefined || v === null) return null;
    return formatValue(v, last!.numFmt, this.options.locale).text;
  }

  /**
   * Ctrl+D / Ctrl+R: copies the selection's first row down (first column
   * right) over the rest of it; a single row (column) copies the one above
   * (to the left). Formulas move as they would when pasted.
   */
  fillDown(): void {
    this.fillAlong('row');
  }

  fillRight(): void {
    this.fillAlong('col');
  }

  private fillAlong(axis: 'row' | 'col'): void {
    const sheet = this.sheet;
    const primary = primaryRange(this.selection);
    let r = clampToGrid(primary, sheet.rowCount, sheet.colCount);
    // Whole columns (rows) fill as far as there is data, not a million cells.
    const used = this.engine.usedRange(this.activeSheetId);
    if (axis === 'row' && isWholeColumns(primary)) r = { ...r, r2: Math.max(r.r1, Math.min(r.r2, used?.r2 ?? 0)) };
    if (axis === 'col' && isWholeRows(primary)) r = { ...r, c2: Math.max(r.c1, Math.min(r.c2, used?.c2 ?? 0)) };
    // The row copied down is one that shows.
    const { rows } = sheet;
    if (axis === 'row') {
      const shown = shownRows(rows, r.r1, r.r2);
      if (shown.length === 0) return;
      r = { ...r, r1: shown[0]!, r2: shown.at(-1)! };
    }
    let source = copiedAlong(r, axis);
    while (source && axis === 'row' && rows.isFiltered(source.r1)) source = source.r1 === 0 ? null : { ...source, r1: source.r1 - 1, r2: source.r1 - 1 };
    if (!source) return;
    const target = axis === 'row' ? { ...r, r1: source.r1 } : { ...r, c1: source.c1 };
    this.applyFill(source, capFill(source, target), { toggle: false, copy: true, locale: this.options.locale });
  }

  /**
   * A double-click on the fill handle: fills down as far as the data in the
   * column next to the selection goes (left, else right), stopping above the
   * first filled cell under the selection.
   */
  fillToAdjacent(): void {
    const source = this.fillSource();
    if (!source || this.readOnly) return;
    const sheet = this.sheet;
    for (const col of [source.c1 - 1, source.c2 + 1]) {
      if (col < 0 || col >= sheet.colCount || !this.hasValue(source.r2 + 1, col)) continue;
      let end = source.r2;
      // A row the filter hides is passed over, whatever it holds: the fill leaves it alone.
      const open = (row: number) => this.hasValue(row, col) && (sheet.rows.isFiltered(row) || !this.rowHasValue(row, source.c1, source.c2));
      while (end + 1 < sheet.rowCount && open(end + 1)) end++;
      if (end > source.r2) this.fill({ ...source, r2: end });
      return;
    }
  }

  private rowHasValue(row: number, c1: number, c2: number): boolean {
    for (let c = c1; c <= c2; c++) if (this.hasValue(row, c)) return true;
    return false;
  }

  /** Ctrl+; and Ctrl+Shift+; : today's date or the time now, as a value, into the active cell. */
  insertNow(kind: 'date' | 'time'): void {
    if (this.readOnly) return;
    const now = new Date();
    const serial = localSerial(now.getTime(), now.getTimezoneOffset());
    const v = kind === 'date' ? Math.floor(serial) : serial - Math.floor(serial);
    const numFmt = kind === 'date' ? dateInputCode(this.options.locale) : 'h:mm:ss';
    const { row, col } = this.selection.active;
    const sheetId = this.activeSheetId;
    this.apply({
      type: 'batch',
      ops: [
        { type: 'setCells', sheetId, cells: [[row, col, { v }]] },
        { type: 'formatRanges', sheetId, ranges: [{ r1: row, c1: col, r2: row, c2: col }], patch: { numFmt } },
      ],
    });
  }

  private contentFor(text: string): CellPatch[2] {
    const parsed = parseInput(closeOpenParens(text), { locale: this.options.locale });
    if (parsed.kind === 'formula') return { f: delocalizeFormula(parsed.formula, this.options.formulaLocale) };
    return parsed.value === null ? null : { v: parsed.value };
  }

  /**
   * The number format typing implies ("12%", "€ 5", a date, a formula that
   * starts with a date function such as =TODAY()), unless the cell already has one.
   */
  private impliedFormat(text: string, row: number, col: number): string | undefined {
    const parsed = parseInput(closeOpenParens(text), { locale: this.options.locale });
    const current = this.engine.workbook.style(this.sheet, row, col)?.numFmt;
    if (current && current !== 'General') return undefined;
    const numFmt = parsed.kind === 'formula' ? formulaDateFormat(parsed.formula, this.options.locale) : parsed.numFmt;
    if (numFmt) return numFmt;
    return parsed.kind === 'formula' ? this.coveredFormat(delocalizeFormula(parsed.formula, this.options.formulaLocale)) : undefined;
  }

  /** `=SUM(D2:D4)`, `=SUMIF(C:C;"Phone";E:E)`, `=E4*21%`: the number format of the cells the result comes from, on any sheet. */
  private coveredFormat(formula: string, hostSheetId = this.activeSheetId): string | undefined {
    const { workbook } = this.engine;
    return resultFormat(formula, (ref) => {
      const sheet = ref.sheet === null ? workbook.getSheet(hostSheetId) : workbook.getSheetByName(ref.sheet);
      if (!sheet) return undefined;
      // The first number of the range: above it can be a title without a format.
      const last = Math.min(ref.r2, sheet.rowCount - 1, ref.r1 + FORMAT_SCAN);
      let row = ref.r1;
      while (row < last && typeof this.engine.getValue(sheet.id, row, ref.c1) !== 'number') row++;
      const at = typeof this.engine.getValue(sheet.id, row, ref.c1) === 'number' ? row : ref.r1;
      const fmt = workbook.style(sheet, at, ref.c1)?.numFmt;
      return fmt && fmt !== 'General' ? fmt : undefined;
    });
  }

  // -------------------------------------------------------------------------
  // Commands on the selection
  // -------------------------------------------------------------------------

  clearContents(): void {
    const cells: CellPatch[] = [];
    for (const r of this.selection.ranges) {
      this.sheet.cells.forEachInRange(r, (row, col, cell) => {
        if (!this.sheet.rows.isFiltered(row) && (cell.v !== null || cell.f !== undefined)) cells.push([row, col, null]);
      });
    }
    if (cells.length) this.apply({ type: 'setCells', sheetId: this.activeSheetId, cells });
  }

  format(patch: StylePatch): void {
    // Whole columns and rows keep their format on the column or row itself; a block leaves the rows a filter hides alone.
    const ranges = this.selection.ranges.flatMap((r) => (isWholeColumns(r) || isWholeRows(r) ? [r] : shownRuns(this.sheet.rows, r)));
    // Changing wrapping or the font's size re-fits the rows, in the same undo step.
    const refit = patch.wrap !== undefined || patch.fontSize !== undefined || patch.fontFamily !== undefined;
    const rows = refit ? () => this.rowsWithContent(ranges) : null;
    this.withRowFit(rows, () => this.apply({ type: 'formatRanges', sheetId: this.activeSheetId, ranges, patch }));
  }

  /** Rows holding a value in `ranges` (capped), for auto-sizing. */
  private rowsWithContent(ranges: Range[]): number[] {
    const rows = new Set<number>();
    for (const r of ranges) {
      this.sheet.cells.forEachInRange(clampToGrid(r, this.sheet.rowCount, this.sheet.colCount), (row, _col, cell) => {
        if ((cell.v !== null || cell.f !== undefined) && rows.size < ROW_FIT_LIMIT) rows.add(row);
      });
    }
    return [...rows];
  }

  /** The resizes that make auto-sized rows fit their text (rows sized by hand are left alone). */
  private fitEntries(rows: Iterable<number>): [number, number | null][] {
    const fit = this.autoFit;
    const out: [number, number | null][] = [];
    if (!fit) return out;
    const sheet = this.sheet;
    for (const row of new Set(rows)) {
      if (sheet.rows.isHidden(row)) continue;
      const stored = sheet.rows.storedSize(row);
      const key = `${this.activeSheetId}:${row}`;
      if (stored !== undefined && stored !== this.fittedRows.get(key)) continue;
      const height = fit(row);
      if (height === (stored ?? null)) continue;
      if (height === null) this.fittedRows.delete(key);
      else this.fittedRows.set(key, height);
      out.push([row, height]);
    }
    return out;
  }

  /**
   * Runs `change` (one op), then fits `rows` to their text; both undo together.
   * `rows` is read after the change.
   */
  private withRowFit(rows: (() => Iterable<number>) | null, change: () => void): void {
    // The change's own undo step, told apart by identity: the stack's length stops changing once it is full.
    const top = this.undoStack.at(-1);
    change();
    const entry = this.undoStack.at(-1);
    if (!rows || !this.autoFit || !entry || entry === top) return;
    const entries = this.fitEntries(rows());
    if (entries.length > 0) this.foldInto(entry, { type: 'resizeDims', sheetId: this.activeSheetId, axis: 'row', entries });
  }

  /** Applies a sort of `range`: rows that are tall for their wrapped or large text follow it to where it went, in the same undo step. */
  applySort(op: Op, range: Range): void {
    const { rows, rowCount, colCount } = this.sheet;
    const { r1, r2 } = clampToGrid(range, rowCount, colCount);
    let fitted = false;
    for (let row = r1; row <= r2; row++) {
      const size = rows.storedSize(row);
      if (size === undefined) continue;
      fitted = true;
      // Fitted before the sheet was opened here: exactly as tall as its text.
      if (this.autoFit?.(row) === size) this.fittedRows.set(`${this.activeSheetId}:${row}`, size);
    }
    this.withRowFit(fitted ? () => this.rowsWithContent([range]) : null, () => this.apply(op));
  }

  /** Effective style of the active cell (toolbar state). */
  activeStyle(): CellStyle {
    const { row, col } = this.selection.active;
    return this.engine.workbook.style(this.sheet, row, col) ?? {};
  }

  /** Bold/italic/… toggles follow the active cell, like every spreadsheet. */
  toggle(key: 'bold' | 'italic' | 'underline' | 'strike'): void {
    this.format({ [key]: this.activeStyle()[key] ? null : true });
  }

  /** Adds or removes decimals on the active cell's number format. */
  changeDecimals(delta: 1 | -1): void {
    const style = this.activeStyle();
    const { row, col } = this.selection.active;
    const value = this.engine.getValue(this.activeSheetId, row, col);
    let fmt = style.numFmt && style.numFmt !== 'General' ? style.numFmt : undefined;
    if (!fmt) {
      const decimals = typeof value === 'number' ? decimalsOf(value) : 0;
      fmt = decimals > 0 ? `0.${'0'.repeat(decimals)}` : '0';
    }
    this.format({ numFmt: adjustDecimals(fmt, delta) });
  }

  clearFormatting(): void {
    const sheet = this.sheet;
    const ops: Op[] = [];
    for (const r of this.selection.ranges) {
      const cells: [number, number, string | null][] = [];
      const whole = isWholeColumns(r) || isWholeRows(r);
      sheet.cells.forEachInRange(r, (row, col, cell) => {
        if (cell.s !== undefined && (whole || !sheet.rows.isFiltered(row))) cells.push([row, col, null]);
      });
      // Formatting whole columns or rows is kept on the column or row itself.
      const cols = isWholeColumns(r) ? styledIn(sheet.cols.styles, r.c1, r.c2) : [];
      const rows = isWholeRows(r) ? styledIn(sheet.rows.styles, r.r1, r.r2) : [];
      ops.push({ type: 'setStyles', sheetId: this.activeSheetId, cells, rows, cols });
    }
    this.apply({ type: 'batch', ops });
  }

  setBorders(kind: BorderKind, side: BorderSide = { style: 'thin' }): void {
    const sheet = this.sheet;
    const r = clampToGrid(primaryRange(this.selection), sheet.rowCount, sheet.colCount);
    const strip = (r1: number, c1: number, r2: number, c2: number, patch: StylePatch): Op | null =>
      r1 > r2 || c1 > c2 ? null : { type: 'formatRanges', sheetId: this.activeSheetId, ranges: [{ r1, c1, r2, c2 }], patch };
    const strips: (Op | null)[] = [];
    const top = () => strips.push(strip(r.r1, r.c1, r.r1, r.c2, { borderTop: side }));
    const bottom = () => strips.push(strip(r.r2, r.c1, r.r2, r.c2, { borderBottom: side }));
    const left = () => strips.push(strip(r.r1, r.c1, r.r2, r.c1, { borderLeft: side }));
    const right = () => strips.push(strip(r.r1, r.c2, r.r2, r.c2, { borderRight: side }));
    const inner = () => {
      strips.push(strip(r.r1, r.c1, r.r2 - 1, r.c2, { borderBottom: side }));
      strips.push(strip(r.r1, r.c1, r.r2, r.c2 - 1, { borderRight: side }));
    };
    const actions: Record<BorderKind, () => void> = {
      all: () => strips.push(strip(r.r1, r.c1, r.r2, r.c2, { borderTop: side, borderRight: side, borderBottom: side, borderLeft: side })),
      outer: () => [top, bottom, left, right].forEach((f) => f()),
      inner,
      top,
      bottom,
      left,
      right,
      none: () =>
        strips.push(strip(r.r1, r.c1, r.r2, r.c2, { borderTop: null, borderRight: null, borderBottom: null, borderLeft: null })),
    };
    actions[kind]();
    this.apply({ type: 'batch', ops: strips.filter((o): o is Op => o !== null) });
  }

  /**
   * The Σ menu: on a single cell, start typing the function; on a range,
   * write =FN(range) into the cell below it (or right of a single row).
   */
  insertFunction(name: string): void {
    const sheet = this.sheet;
    const r = clampToGrid(primaryRange(this.selection), sheet.rowCount, sheet.colCount);
    if (r.r1 === r.r2 && r.c1 === r.c2) {
      const block = this.numberBlockBefore(r.r1, r.c1);
      this.beginEdit({ text: block ? `=${name}(${block})` : `=${name}(` });
      return;
    }
    const ref = `${formatA1(r.r1, r.c1)}:${formatA1(r.r2, r.c2)}`;
    const target = r.r1 === r.r2 ? { row: r.r1, col: Math.min(r.c2 + 1, sheet.colCount - 1) } : { row: Math.min(r.r2 + 1, sheet.rowCount - 1), col: r.c1 };
    const f = `${name}(${ref})`;
    const ops: Op[] = [{ type: 'setCells', sheetId: this.activeSheetId, cells: [[target.row, target.col, { f }]] }];
    // The sum of euros is in euros, unless its cell has a format of its own.
    const own = this.engine.workbook.style(sheet, target.row, target.col)?.numFmt;
    const numFmt = own && own !== 'General' ? undefined : this.coveredFormat(f);
    if (numFmt) {
      ops.push({ type: 'formatRanges', sheetId: this.activeSheetId, ranges: [{ r1: target.row, c1: target.col, r2: target.row, c2: target.col }], patch: { numFmt } });
    }
    this.apply({ type: 'batch', ops });
    this.select(cellSelection(target.row, target.col));
  }

  /** The contiguous block of numbers directly above a cell (else to its left) as A1 text, e.g. "D2:D4"; null when there is none. */
  private numberBlockBefore(row: number, col: number): string | null {
    const isNumber = (r: number, c: number) => typeof this.engine.getValue(this.activeSheetId, r, c) === 'number';
    let top = row;
    while (top > 0 && isNumber(top - 1, col)) top--;
    if (top < row) return top === row - 1 ? formatA1(top, col) : `${formatA1(top, col)}:${formatA1(row - 1, col)}`;
    let left = col;
    while (left > 0 && isNumber(row, left - 1)) left--;
    if (left < col) return left === col - 1 ? formatA1(row, left) : `${formatA1(row, left)}:${formatA1(row, col - 1)}`;
    return null;
  }

  insertDims(axis: 'row' | 'col', where: 'before' | 'after'): void {
    const r = primaryRange(this.selection);
    const [lo, hi] = axis === 'row' ? [r.r1, r.r2] : [r.c1, r.c2];
    const count = Math.min(hi - lo + 1, 1000);
    const at = where === 'before' ? lo : hi + 1;
    const selection = this.selection;
    const model = modelLine(this, axis, at, where);
    let added = false;
    this.applyThen({ type: 'insertDims', sheetId: this.activeSheetId, sheetName: this.sheet.name, axis, at, count }, () => {
      added = true;
      const ops = model === null ? [] : likeNeighbour(this, axis, at, count, model);
      if (axis === 'row') ops.push(...countedIn(this, at, count));
      return ops.length > 0 ? { type: 'batch', ops } : null;
    });
    if (!added) return;
    // The new ones are selected, to type in: above and left they are where the selection already is.
    const { row, col } = selection.active;
    const active = axis === 'row' ? { row: at, col } : { row, col: at };
    const end = at + count - 1;
    if (axis === 'row') this.select({ ranges: [isWholeRows(r) ? wholeRows(at, end) : { ...r, r1: at, r2: end }], active, anchor: active });
    else this.select({ ranges: [isWholeColumns(r) ? wholeColumns(at, end) : { ...r, c1: at, c2: end }], active, anchor: active });
    this.leaveFiltered();
    this.emit();
  }

  /** Grows the active sheet by `count` empty rows at the bottom, up to the sheet maximum. */
  addRows(count: number): void {
    const rowCount = Math.min(MAX_ROWS, this.sheet.rowCount + Math.max(0, Math.floor(count)));
    if (rowCount === this.sheet.rowCount) return;
    this.apply({ type: 'setGridSize', sheetId: this.activeSheetId, rowCount });
  }

  deleteDims(axis: 'row' | 'col'): void {
    const r = clampToGrid(primaryRange(this.selection), this.sheet.rowCount, this.sheet.colCount);
    const lo = axis === 'row' ? r.r1 : r.c1;
    const { row, col } = this.selection.active;
    // Rows a filter hides stay: only the ones that show are deleted, from the bottom up.
    const runs = axis === 'row' ? shownRuns(this.sheet.rows, r).map((run) => [run.r1, run.r2] as const) : [[r.c1, r.c2] as const];
    const ops = runs.reverse().map(([from, to]): Op => ({ type: 'deleteDims', sheetId: this.activeSheetId, sheetName: this.sheet.name, axis, at: from, count: to - from + 1 }));
    this.apply({ type: 'batch', ops });
    this.select(cellSelection(axis === 'row' ? Math.min(lo, this.sheet.rowCount - 1) : row, axis === 'col' ? Math.min(lo, this.sheet.colCount - 1) : col));
    this.leaveFiltered();
    this.emit();
  }

  resize(axis: 'row' | 'col', indices: number[], size: number | null): void {
    // A wrapped cell's height follows its column's width.
    const rows = axis === 'col' ? () => this.wrappedRows(indices) : null;
    this.withRowFit(rows, () => this.apply({ type: 'resizeDims', sheetId: this.activeSheetId, axis, entries: indices.map((i) => [i, size]) }));
  }

  /** Rows with a wrapped cell in the given columns (capped). */
  private wrappedRows(cols: number[]): number[] {
    const rows = new Set<number>();
    for (const col of cols) {
      this.sheet.cells.forEachInRange({ r1: 0, c1: col, r2: this.sheet.rowCount - 1, c2: col }, (row, c, cell) => {
        if (cell.s !== undefined && this.cellStyle(row, c)?.wrap === 'wrap' && rows.size < ROW_FIT_LIMIT) rows.add(row);
      });
    }
    return [...rows];
  }

  /** Indices of the selected whole rows/columns, or of the active cell's row/column. */
  selectedIndices(axis: 'row' | 'col'): number[] {
    const out = new Set<number>();
    const grid = this.sheet;
    for (const r of this.selection.ranges) {
      const g = clampToGrid(r, grid.rowCount, grid.colCount);
      const [lo, hi] = axis === 'row' ? [g.r1, g.r2] : [g.c1, g.c2];
      for (let i = lo; i <= hi; i++) out.add(i);
    }
    return [...out].sort((a, b) => a - b);
  }

  setHidden(axis: 'row' | 'col', hidden: boolean): void {
    // Hiding rows leaves the ones a filter hides as they are: without the filter they show again.
    const indices = this.selectedIndices(axis).filter((i) => axis === 'col' || !hidden || !this.sheet.rows.isFiltered(i));
    this.apply({ type: 'hideDims', sheetId: this.activeSheetId, axis, indices, hidden });
    if (hidden) this.leaveHidden(axis, indices);
  }

  /** The selection sat on rows or columns that were just hidden: it moves to the next visible one, else the previous. */
  private leaveHidden(axis: 'row' | 'col', hidden: number[]): void {
    const sheet = this.sheet;
    const dims = axis === 'col' ? sheet.cols : sheet.rows;
    const count = axis === 'col' ? sheet.colCount : sheet.rowCount;
    const [first, last] = [hidden[0], hidden.at(-1)];
    if (first === undefined || last === undefined || hidden.some((i) => dims.sizeOf(i) > 0)) return;
    const to = visibleNeighbour((i) => dims.sizeOf(i) > 0, count, first, last);
    if (to < 0) return;
    const whole = isWholeColumns(primaryRange(this.selection)) || isWholeRows(primaryRange(this.selection));
    const { row, col } = this.selection.active;
    const at = axis === 'col' ? { row, col: to } : { row: to, col };
    if (!whole) this.select(cellSelection(at.row, at.col));
    else this.select({ ranges: [axis === 'col' ? wholeColumns(to, to) : wholeRows(to, to)], active: at, anchor: at });
  }

  /** Whether merging the selection now would throw values away: any but its top-left one. */
  get mergeLosesValues(): boolean {
    const r = primaryRange(this.selection);
    return this.canMerge(r) && this.overlappingMerges(r).length === 0 && this.lostInMerge(r).length > 0;
  }

  private canMerge(r: Range): boolean {
    return !isWholeColumns(r) && !isWholeRows(r) && (r.r1 !== r.r2 || r.c1 !== r.c2);
  }

  private overlappingMerges(r: Range): Range[] {
    return this.sheet.merges.filter((m) => m.r1 <= r.r2 && r.r1 <= m.r2 && m.c1 <= r.c2 && r.c1 <= m.c2);
  }

  /** The cells a merge of `r` empties: it keeps the top-left value, as in every spreadsheet. */
  private lostInMerge(r: Range): CellPatch[] {
    const clear: CellPatch[] = [];
    this.sheet.cells.forEachInRange(r, (row, col, cell) => {
      if ((row !== r.r1 || col !== r.c1) && (cell.v !== null || cell.f !== undefined)) clear.push([row, col, null]);
    });
    return clear;
  }

  toggleMerge(): void {
    const r = primaryRange(this.selection);
    if (this.overlappingMerges(r).length > 0) {
      this.apply({ type: 'unmerge', sheetId: this.activeSheetId, ranges: [r] });
      return;
    }
    if (!this.canMerge(r)) return;
    this.apply({
      type: 'batch',
      ops: [
        { type: 'setCells', sheetId: this.activeSheetId, cells: this.lostInMerge(r) },
        { type: 'merge', sheetId: this.activeSheetId, ranges: [r] },
      ],
    });
    this.select({ ...this.selection, active: { row: r.r1, col: r.c1 } });
  }

  /**
   * Moves `count` rows or columns from `from` to before `to` (an index
   * before the move, dragging their headers), and keeps them selected.
   */
  moveDimsTo(axis: 'row' | 'col', from: number, count: number, to: number): void {
    if (to >= from && to <= from + count) return;
    // Refused when the move would cut a merged cell: it takes part of one along, or lands inside one.
    const last = from + count - 1;
    const cuts = this.sheet.merges.some((m) => {
      const [a, b] = axis === 'col' ? [m.c1, m.c2] : [m.r1, m.r2];
      return (a < from && b >= from) || (a <= last && b > last) || (a < to && to <= b);
    });
    if (cuts) {
      this.notify?.('moveSplitsMerge');
      return;
    }
    this.apply({ type: 'moveDims', sheetId: this.activeSheetId, sheetName: this.sheet.name, axis, from, count, to });
    const start = to < from ? to : to - count;
    const end = start + count - 1;
    const active = axis === 'col' ? { row: 0, col: start } : { row: start, col: 0 };
    this.select({ ranges: [axis === 'col' ? wholeColumns(start, end) : wholeRows(start, end)], active, anchor: active });
  }

  /** Freeze up to (not including) the active cell's row/column; 0 unfreezes. */
  setFreeze(rows: number, cols: number): void {
    // The freeze line would cut through a merged cell, as Google Sheets refuses too.
    if (this.sheet.merges.some((m) => (rows > 0 && m.r1 < rows && m.r2 >= rows) || (cols > 0 && m.c1 < cols && m.c2 >= cols))) {
      this.notify?.('freezeSplitsMerge');
      return;
    }
    this.apply({ type: 'setFreeze', sheetId: this.activeSheetId, rows, cols });
  }

  // -------------------------------------------------------------------------
  // Sheets
  // -------------------------------------------------------------------------

  addSheet(): void {
    const id = newSheetId();
    const name = this.uniqueSheetName('Sheet');
    this.apply({ type: 'addSheet', sheetId: id, name, index: this.engine.workbook.sheets.length });
    this.setActiveSheet(id);
  }

  duplicateSheet(sheetId: string): void {
    const source = this.engine.workbook.getSheet(sheetId);
    if (!source) return;
    const index = this.engine.workbook.sheets.indexOf(source) + 1;
    const id = newSheetId();
    const snapshot = this.engine.workbook.toJSON().sheets.find((s) => s.id === sheetId)!;
    this.apply({ type: 'addSheet', sheetId: id, name: this.uniqueSheetName(`${source.name} copy`, true), index, snapshot });
    this.setActiveSheet(id);
  }

  renameSheet(sheetId: string, name: string): boolean {
    const sheet = this.engine.workbook.getSheet(sheetId);
    const trimmed = name.trim();
    if (!sheet || !trimmed || trimmed === sheet.name) return false;
    if (/[\\/?*[\]:]/.test(trimmed) || trimmed.length > 100) return false;
    const clash = this.engine.workbook.getSheetByName(trimmed);
    if (clash && clash.id !== sheetId) return false;
    this.apply({ type: 'renameSheet', sheetId, oldName: sheet.name, name: trimmed });
    return true;
  }

  deleteSheet(sheetId: string): void {
    const sheet = this.engine.workbook.getSheet(sheetId);
    if (!sheet || this.engine.workbook.sheets.length <= 1) return;
    this.apply({ type: 'deleteSheet', sheetId, sheetName: sheet.name });
  }

  moveSheet(sheetId: string, index: number): void {
    this.apply({ type: 'moveSheet', sheetId, index });
  }

  setTabColor(sheetId: string, color: string | null): void {
    this.apply({ type: 'setSheetProps', sheetId, props: { tabColor: color } });
  }

  private uniqueSheetName(base: string, exactFirst = false): string {
    const taken = (n: string) => !!this.engine.workbook.getSheetByName(n);
    if (exactFirst && !taken(base)) return base;
    for (let i = exactFirst ? 2 : this.engine.workbook.sheets.length + 1; ; i++) {
      const name = exactFirst ? `${base} ${i}` : `${base}${i}`;
      if (!taken(name)) return name;
    }
  }

  // -------------------------------------------------------------------------
  // Read helpers for the UI
  // -------------------------------------------------------------------------

  /** The text a cell shows and its colour from the number format. */
  displayText(row: number, col: number): { text: string; color?: string } {
    const value = this.engine.getValue(this.activeSheetId, row, col);
    if (value === null) return { text: '' };
    return formatValue(value, this.cellStyle(row, col)?.numFmt, this.options.locale);
  }

  /**
   * Count, sum and average of what the selection shows (status bar): cells in
   * hidden rows and columns are left out, and dates are counted but not added
   * up. `numFmt` is the money, percentage or time format all the added-up
   * numbers share, for the sum to be written in.
   */
  selectionStats(): SelectionStats | null {
    const ranges = this.selection.ranges;
    if (ranges.length === 1) {
      const r = ranges[0]!;
      if (r.r1 === r.r2 && r.c1 === r.c2) return null;
    }
    let count = 0;
    let numbers = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    const { sheet } = this;
    const formats = new Set<string | undefined>();
    for (const r of ranges) {
      this.engine.forEachValue(this.activeSheetId, r, (row, col, v) => {
        if (sheet.rows.isCollapsed(row) || sheet.cols.isCollapsed(col)) return;
        count++;
        if (typeof v !== 'number') return;
        const numFmt = this.cellStyle(row, col)?.numFmt;
        const category = formatCategory(numFmt);
        if (category === 'date' || category === 'datetime') return;
        formats.add(STAT_FORMATS.has(category) ? numFmt : undefined);
        numbers++;
        sum += v;
        if (v < min) min = v;
        if (v > max) max = v;
      });
    }
    return { count, numbers, sum, min, max, numFmt: sharedFormat([...formats]) };
  }

  snapshot(): WorkbookSnapshot {
    return this.engine.toSnapshot();
  }
}

/** The one format cells have, or undefined when they have different ones. Decimals and spaces make no difference: "€ 99" and "€184.50" are both euros, shown with the most decimals. */
function sharedFormat(formats: (string | undefined)[]): string | undefined {
  const kind = (code: string | undefined) => code?.replace(/\.[0#?]+|[\s\u00a0"]/g, '');
  const decimals = (code: string | undefined) => /\.([0#?]+)/.exec(code ?? '')?.[1]?.length ?? 0;
  const [first] = formats;
  if (formats.some((code) => kind(code) !== kind(first))) return undefined;
  return formats.reduce((most, code) => (decimals(code) > decimals(most) ? code : most), first);
}

/** What a cell holds, as a cell write would set it. */
function contentOf(cell: { v: Scalar; f?: string } | undefined): CellContent | null {
  if (!cell) return null;
  if (cell.f !== undefined) return { f: cell.f };
  return cell.v === null ? null : ({ v: cell.v } as CellContent);
}

/**
 * What Ctrl+D (Ctrl+R) copies over `r`: its first row (column), or for a
 * single row the one above it (column: left of it). Null at the sheet's edge.
 */
function copiedAlong(r: Range, axis: 'row' | 'col'): Range | null {
  if (axis === 'row') {
    if (r.r1 !== r.r2) return { ...r, r2: r.r1 };
    return r.r1 === 0 ? null : { ...r, r1: r.r1 - 1, r2: r.r1 - 1 };
  }
  if (r.c1 !== r.c2) return { ...r, c2: r.c1 };
  return r.c1 === 0 ? null : { ...r, c1: r.c1 - 1, c2: r.c1 - 1 };
}

/** Most cells one fill writes; a fill further than that stops short. */
const MAX_FILL_CELLS = 1_000_000;

/** `target` cut back so the cells it adds to `source` stay within MAX_FILL_CELLS. */
function capFill(source: Range, target: Range): Range {
  const across = target.r1 !== source.r1 || target.r2 !== source.r2 ? source.c2 - source.c1 + 1 : source.r2 - source.r1 + 1;
  const most = Math.floor(MAX_FILL_CELLS / across);
  if (target.r2 - source.r2 > most) return { ...target, r2: source.r2 + most };
  if (source.r1 - target.r1 > most) return { ...target, r1: source.r1 - most };
  if (target.c2 - source.c2 > most) return { ...target, c2: source.c2 + most };
  if (source.c1 - target.c1 > most) return { ...target, c1: source.c1 - most };
  return target;
}

/** Entries clearing the row or column styles set between `from` and `to`. */
function styledIn(styles: ReadonlyMap<number, string>, from: number, to: number): [number, null][] {
  return [...styles.keys()].filter((i) => i >= from && i <= to).map((i) => [i, null]);
}

/** Same sheet, same active cell, same typing state (a selection drag alone is not a move). */
function samePlace(a: Presence | undefined, b: Presence): boolean {
  return !!a && a.sheetId === b.sheetId && a.active.row === b.active.row && a.active.col === b.active.col && !!a.editing === !!b.editing;
}

export function newSheetId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return `sh_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/** One step through a range: Tab runs along rows, Enter down columns, wrapping at the edges. */
export function walkRange(r: Range, pos: CellPos, dRow: number, dCol: number): CellPos {
  if (dCol !== 0) {
    const [col, carry] = wrapStep(pos.col + dCol, r.c1, r.c2);
    return { row: carry === 0 ? pos.row : wrapStep(pos.row + carry, r.r1, r.r2)[0], col };
  }
  const [row, carry] = wrapStep(pos.row + dRow, r.r1, r.r2);
  return { row, col: carry === 0 ? pos.col : wrapStep(pos.col + carry, r.c1, r.c2)[0] };
}

/** `v` wrapped into [lo, hi], with the carry (+1 past the end, -1 before the start). */
function wrapStep(v: number, lo: number, hi: number): [number, number] {
  if (v > hi) return [lo, 1];
  if (v < lo) return [hi, -1];
  return [v, 0];
}

/** The first visible index after `last`, else the last one before `first`; -1 when there is none. */
function visibleNeighbour(visible: (i: number) => boolean, count: number, first: number, last: number): number {
  for (let i = last + 1; i < count; i++) if (visible(i)) return i;
  for (let i = first - 1; i >= 0; i--) if (visible(i)) return i;
  return -1;
}

/** The rule being edited stands in for its saved self, or comes first when it is new. */
function withPreview(formats: ConditionalFormat[], preview: ConditionalFormat): ConditionalFormat[] {
  if (!formats.some((f) => f.id === preview.id)) return [preview, ...formats];
  return formats.map((f) => (f.id === preview.id ? preview : f));
}

function decimalsOf(n: number): number {
  const s = String(n);
  const i = s.indexOf('.');
  return i < 0 || s.includes('e') ? 0 : Math.min(10, s.length - i - 1);
}

/** "0.00" → "0.000" (delta 1) or "0.0" (delta -1), applied to every section of the code. */
export function adjustDecimals(code: string, delta: 1 | -1): string {
  return code
    .split(';')
    .map((section) => adjustSectionDecimals(section, delta))
    .join(';');
}

const isPlaceholder = (ch: string | undefined) => ch === '0' || ch === '#' || ch === '?';

/** Changes the decimals of the first number placeholder run, skipping quoted text and [tags]. */
function adjustSectionDecimals(section: string, delta: 1 | -1): string {
  let i = 0;
  while (i < section.length) {
    const ch = section[i]!;
    if (ch === '"') i = skipPast(section, i, '"');
    else if (ch === '[') i = skipPast(section, i, ']');
    else if (isPlaceholder(ch)) return withDecimals(section, i, delta);
    else i++;
  }
  return section;
}

function withDecimals(section: string, start: number, delta: 1 | -1): string {
  let end = start;
  while (isPlaceholder(section[end]) || section[end] === ',') end++;
  let fracEnd = end;
  if (section[end] === '.') {
    fracEnd = end + 1;
    while (isPlaceholder(section[fracEnd])) fracEnd++;
  }
  const decimals = Math.max(0, fracEnd - end - 1);
  const next = Math.max(0, decimals + delta);
  const fraction = next > 0 ? `.${'0'.repeat(next)}` : '';
  return section.slice(0, end) + fraction + section.slice(fracEnd);
}

function skipPast(s: string, from: number, close: string): number {
  const end = s.indexOf(close, from + 1);
  return end < 0 ? s.length : end + 1;
}

function dateInputCode(locale: FormatLocale): string {
  if (locale.shortDate) return locale.shortDate;
  switch (locale.dateOrder) {
    case 'dmy':
      return 'd-m-yyyy';
    case 'ymd':
      return 'yyyy-mm-dd';
    default:
      return 'm/d/yyyy';
  }
}

/** Functions whose result is a date serial: a formula starting with one shows as a date, as in Excel. */
const DATE_RESULT = /^\s*(TODAY|DATE|DATEVALUE|EDATE|EOMONTH|WORKDAY|WORKDAY\.INTL)\s*\(/i;

/** The format a formula's result implies: a date for =TODAY() and the like, date and time for =NOW(). */
export function formulaDateFormat(formula: string, locale: FormatLocale): string | undefined {
  if (/^\s*NOW\s*\(/i.test(formula)) return `${dateInputCode(locale)} h:mm:ss`;
  return DATE_RESULT.test(formula) ? dateInputCode(locale) : undefined;
}

