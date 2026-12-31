import {
  BODY,
  CanvasMeasurer,
  addComment,
  batch,
  deleteThread,
  DocLayout,
  DocModel,
  FINAL_SECTION,
  LINE_BREAK,
  OBJECT,
  PARA,
  allHave,
  applyOp,
  caretAt,
  caretRect,
  cellOf,
  cellStoryAt,
  clearFormatting,
  commonParagraphStyle,
  deleteBackward,
  deleteForward,
  deleteSelection,
  findAll,
  findTable,
  footnoteStoryId,
  formatParagraphs,
  formatText,
  headerSection,
  isRecordChip,
  liveReferences,
  headerStoryId,
  hitTest,
  indent,
  insertFragment,
  insertLineBreak,
  insertObject,
  insertSectionBreak,
  insertText,
  insertToc,
  isCollapsed,
  isNoop,
  lineBounds,
  linkAt,
  markInserted,
  newId,
  nextGrapheme,
  nextWord,
  normalize,
  pageDisplay,
  paragraphAt,
  removeLink,
  replaceAll,
  replaceRange,
  resolveSuggestion,
  replacementFor,
  resolvedParagraphAt,
  resolvedStyleAt,
  selectionRange,
  sectionAt,
  selectionRects,
  tableCellRects,
  setLink,
  setResolved,
  setSectionAt,
  splitParagraph,
  suggestDelete,
  suggestDeleteChar,
  suggestSplit,
  suggestText,
  suggestionIds,
  textStats,
  threadsOf,
  tocIds,
  toggleChecked,
  toggleList,
  transform,
  updateToc,
  wordAt,
  type Affinity,
  type CellRect,
  type ChipObject,
  type CommentText,
  type DocPeer,
  type DocPresence,
  type DocSelection,
  type DocSnapshot,
  type DocumentStats,
  type Edit,
  type FindOptions,
  type Fragment,
  type HeaderKind,
  type ListKind,
  type LiveObjectType,
  type Match,
  type ObjectData,
  type RecordChipType,
  type Op,
  type PageLayout,
  type Reviewer,
  type ParaPatch,
  type ParaProps,
  type SectionProps,
  type SectionStart,
  type Story,
  type TextStyle,
  type Thread,
  type TextMeasurer,
  type TextStylePatch,
} from '@weldsuite/docs-engine';
import { zoomBesideCards, zoomToFit } from './canvas-layout';
import { cellRangeBetween, cellStories, cellsContent, rangeRect, wholeCell, type CellRange } from './cell-range';
import { copyContent, copyFragment, readClipboard, type ClipboardPayload } from './clipboard';
import { leaveCell, moveToCell } from './table-actions';

/** Editing, suggesting (edits become suggestions), or viewing (no edits, by choice). */
export type EditMode = 'editing' | 'suggesting' | 'viewing';

const UNDO_LIMIT = 300;
/** Typing within this long of the last keystroke joins its undo step. */
const TYPING_GROUP_MS = 1500;
/** Up and Down look this far (points) past the caret's line for the next one: across the space between paragraphs. */
const MAX_PARAGRAPH_GAP = 72;
const GAP_STEP = 2;
/** Heights of a live block, points: when inserted, and how far it can be dragged. */
const LIVE_START_HEIGHT = 220;
export const LIVE_MIN_HEIGHT = 80;
const LIVE_MAX_HEIGHT = 2000;
/** Room the paragraph of a live block takes besides the block. */
const LIVE_LINE_ROOM = 24;
/** The pill around a chip's text. */
const CHIP_PAD = 6;

export type Movement = 'char' | 'word' | 'line' | 'lineEdge' | 'paragraph' | 'page' | 'document';

export interface ControllerOptions {
  /** Applies an op to the document (the collaboration client in a co-edited document); default: locally. */
  applyOp?: (op: Op) => Op;
  /** Called after every local change (autosave, sending). */
  onOp?: (op: Op) => void;
  /** Document title, for `title` fields and printing. */
  title?: string;
  /** Who comments and suggests (default: an unnamed local person). */
  reviewer?: Reviewer;
  locale?: string;
  /** Text measurement (tests pass the built-in metrics); default: a canvas. */
  measurer?: TextMeasurer;
}

interface UndoEntry {
  op: Op;
  inverse: Op;
  before: DocSelection;
  after: DocSelection;
  typing: boolean;
  at: number;
}

export interface OutlineItem {
  level: number;
  text: string;
  pos: number;
}

/**
 * Everything the editor does to a document goes through here: it owns the
 * model, its layout, the selection and the undo stacks, and notifies React
 * through `subscribe` (useSyncExternalStore).
 */
export class DocController {
  doc: DocModel;
  layout: DocLayout;
  pages: PageLayout[] = [];
  selection: DocSelection = caretAt(BODY, 0);
  /** Cells of a table selected together (dragged over, or Shift-clicked); `selection` is then where the drag started. */
  private cellRange: CellRange | null = null;
  /** Which line a caret at a soft wrap belongs to. */
  affinity: Affinity = 'forward';
  /** Formatting toggled with a caret (Ctrl+B with nothing selected): applies to what is typed next. */
  pending: TextStyle | null = null;
  /** No edits allowed (the person's access); see `readOnly`. */
  private locked = false;
  editMode: EditMode = 'editing';
  /** May add comments even while unable to edit (a commenter). */
  canComment = true;
  /**
   * The document has comments: what is said in them lives in its WeldChat
   * chat, so a workspace document has them and the browser-only preview not.
   */
  commentsAvailable = false;
  /** What is said in each discussion, read from the chat when a .docx is written (null: comments are left out). */
  commentTexts: (() => Promise<(thread: string) => CommentText[]>) | null = null;
  showComments = true;
  /** Resolved discussions show beside the pages too. */
  showResolved = false;
  /** The version history panel is open (it replaces the comments beside the pages). */
  showVersions = false;
  /** The document has a version history (a workspace document, not the preview). */
  versionsAvailable = false;
  /** Records and live data show in the document (a workspace document, not the preview). */
  liveAvailable = false;
  /**
   * The document is written to become a PDF (WeldSign): what is not on its
   * pages is left out (comments, suggesting, the pageless view), and its
   * pictures stay inside it, in a format a PDF takes.
   */
  forPdf = false;
  /** The discussion picked among the comment cards. */
  activeThread: string | null = null;
  /** Where the caret was when a picked card was let go: its own discussion counts as picked again once the caret moves. */
  private letGoAt: DocSelection | null = null;
  /** A new comment being written, on this range. */
  draft: DocSelection | null = null;
  private threadCache: { version: number; threads: Thread[] } | null = null;
  /** Set once someone picks a zoom; until then the pages follow the room there is ({@link zoom}). */
  private pickedZoom: number | null = null;
  private canvasWidth = 0;
  showRuler = true;
  showOutline = false;
  /** Bumped on every change; the React snapshot. */
  version = 0;
  /** Bumped when the content changed (not just the selection). */
  contentVersion = 0;
  find: { query: string; options: FindOptions; matches: Match[]; index: number } | null = null;
  dialog: 'pageSetup' | 'wordCount' | 'link' | 'shortcuts' | 'image' | 'record' | null = null;
  /** The right-click menu, at a point of the window. */
  contextMenu: { x: number; y: number } | null = null;
  printing = false;
  /** Other people in a co-edited document, with where they are (drawn on the pages). */
  peers: DocPeer[] = [];
  /** When each of them last moved (epoch ms): their name shows for a moment after. */
  private readonly peerMoves = new Map<string, number>();
  /** Last local keystroke (epoch ms), for the "typing" flag others see. */
  private lastTyped = 0;

  /** x the caret aims for when moving up and down through lines of different lengths. */
  private goalX: number | null = null;
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(
    source: DocSnapshot | DocModel | null,
    readonly options: ControllerOptions = {},
  ) {
    this.doc = toModel(source);
    this.layout = this.layoutOf(this.doc);
    this.pages = this.layout.update();
  }

  // ---------------------------------------------------------------- React plumbing

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  /** How the page view puts typing back in the document (it owns the input). */
  private focusTarget: (() => void) | null = null;

  setFocusTarget(fn: (() => void) | null): void {
    this.focusTarget = fn;
  }

  /**
   * After a toolbar or menu command: typing goes on in the document, not in
   * the menu that is still fading out (its typeahead would swallow the keys).
   */
  returnFocus = (): void => {
    this.focusTarget?.();
  };

  private emit(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  snapshot(): DocSnapshot {
    return this.doc.toSnapshot();
  }

  /** No edits: the person's access (`setReadOnly`), or viewing mode chosen in the editor. */
  get readOnly(): boolean {
    return this.locked || this.editMode === 'viewing';
  }

  setReadOnly(readOnly: boolean): void {
    if (this.locked === readOnly) return;
    this.locked = readOnly;
    this.emit();
  }

  /** May edit at all, viewing mode aside (the mode menu shows editing and suggesting then). */
  get mayEdit(): boolean {
    return !this.locked;
  }

  setEditMode(mode: EditMode): void {
    if (this.editMode === mode) return;
    this.editMode = mode;
    this.pending = null;
    this.emit();
  }

  /** Edits become suggestions. */
  get suggesting(): boolean {
    return this.editMode === 'suggesting' && !this.readOnly;
  }

  /** A layout measured as the pages are; `chips` false leaves chips their stored text (a file's copy). */
  layoutOf(doc: DocModel, chips = true): DocLayout {
    return new DocLayout(doc, {
      measurer: this.options.measurer ?? browserMeasurer(),
      ...(chips ? { chipText: (chip: ChipObject) => this.chipText?.(chip) ?? null } : {}),
    });
  }

  /** What record chips show, as this person may see the records; null for a chip's stored text. */
  private chipText: ((chip: ChipObject) => string | null) | null = null;

  /** What a chip shows this person. */
  private readonly chipName = (chip: ChipObject): string => this.chipText?.(chip) ?? chip.label;

  setChipText(fn: (chip: ChipObject) => string | null): void {
    this.chipText = fn;
    // Only a document with chips is measured again.
    if (!liveReferences(this.doc).chips.length) return;
    this.layout.invalidateAll();
    this.relayout();
  }

  /** Web fonts finished loading: measure everything again. */
  fontsChanged(): void {
    this.layout.invalidateAll();
    this.relayout();
  }

  // ---------------------------------------------------------------- applying

  /** Applies an edit (or op) made here, recording it for undo. */
  apply(edit: Edit | Op, options: { typing?: boolean; keepPending?: boolean; review?: boolean } = {}): void {
    // Comments go in for someone who may comment but not edit.
    if (this.readOnly && !(options.review && this.canComment)) return;
    const op = normalize('op' in edit ? edit.op : edit);
    const before = this.selection;
    const after = 'op' in edit ? edit.selection : this.selection;
    if (!isNoop(op)) {
      const inverse = this.run(op);
      const last = this.undoStack[this.undoStack.length - 1];
      const now = Date.now();
      if (options.typing && last?.typing && now - last.at < TYPING_GROUP_MS && sameStory(last.after, before) && last.after.head === before.head) {
        // One undo step for a run of typing.
        last.op = normalize({ type: 'batch', ops: [last.op, op] });
        last.inverse = normalize({ type: 'batch', ops: [inverse, last.inverse] });
        last.after = after;
        last.at = now;
      } else {
        this.undoStack.push({ op, inverse, before, after, typing: !!options.typing, at: now });
        if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
      }
      this.redoStack = [];
      this.options.onOp?.(op);
    }
    if (!options.keepPending) this.pending = null;
    this.setSelectionQuietly(after);
    this.relayout();
  }

  private run(op: Op): Op {
    if (this.options.applyOp) {
      const inverse = this.options.applyOp(op);
      this.layout.applied(op);
      return inverse;
    }
    return this.layout.apply(op);
  }

  // Each stack entry holds, as `inverse`, the op that steps back (undo) or forward (redo).
  undo(): void {
    if (this.readOnly) return;
    const entry = this.undoStack.pop();
    if (!entry) return;
    const inverse = this.run(entry.inverse);
    this.redoStack.push({ ...entry, op: entry.inverse, inverse });
    this.options.onOp?.(entry.inverse);
    this.setSelectionQuietly(this.clampSelection(entry.before));
    this.relayout();
  }

  redo(): void {
    if (this.readOnly) return;
    const entry = this.redoStack.pop();
    if (!entry) return;
    const inverse = this.run(entry.inverse);
    this.undoStack.push({ ...entry, op: entry.inverse, inverse, typing: false });
    this.options.onOp?.(entry.inverse);
    this.setSelectionQuietly(this.clampSelection(entry.after));
    this.relayout();
  }

  /**
   * Someone else's op was applied under this user's unconfirmed edits: move
   * undo entries past it, newest first, and keep the selection where it was.
   */
  remoteOp(op: Op): void {
    for (const stack of [this.undoStack, this.redoStack]) {
      let against = op;
      for (let i = stack.length - 1; i >= 0; i--) {
        const entry = stack[i]!;
        const inverse = transform(entry.inverse, against, true);
        against = transform(against, entry.inverse, false);
        entry.inverse = inverse;
      }
    }
    this.selection = this.clampSelection(mapSelection(this.selection, op));
    if (!this.selectedCells()) this.cellRange = null;
    this.layout.stale();
    this.relayout();
  }

  /** The document was replaced (a fresh copy from the room). Undo history no longer applies. */
  replaceDocument(doc: DocModel): void {
    this.doc = doc;
    this.layout = this.layoutOf(doc);
    this.undoStack = [];
    this.redoStack = [];
    this.setSelectionQuietly(this.clampSelection(this.selection));
    this.relayout();
  }

  /** Lays out what changed and tells React. */
  relayout(): void {
    this.pages = this.layout.update();
    this.contentVersion++;
    if (this.find) this.refreshFind();
    this.emit();
  }

  // ---------------------------------------------------------------- people

  setPeers(peers: DocPeer[], now = Date.now()): void {
    const before = new Map(this.peers.map((p) => [p.clientId, p.presence]));
    for (const p of peers) {
      const was = before.get(p.clientId);
      if (p.presence && (was?.head !== p.presence.head || was?.story !== p.presence.story || was?.typing !== p.presence.typing)) this.peerMoves.set(p.clientId, now);
    }
    for (const id of this.peerMoves.keys()) if (!peers.some((p) => p.clientId === id)) this.peerMoves.delete(id);
    this.peers = peers;
    this.emit();
  }

  /** When this person last moved or typed; undefined if never seen moving. */
  peerMovedAt(clientId: string): number | undefined {
    return this.peerMoves.get(clientId);
  }

  /** Where this person is, for everyone else. */
  presence(now = Date.now()): DocPresence {
    const p: DocPresence = { story: this.selection.story, anchor: this.selection.anchor, head: this.selection.head };
    if (now - this.lastTyped < 1500) p.typing = true;
    return p;
  }

  /** Jumps to where someone is (following them from their avatar). */
  goToPeer(peer: DocPeer): void {
    const p = peer.presence;
    if (!p || !this.doc.stories.has(p.story)) return;
    this.setSelection(caretAt(p.story, p.head));
  }

  // ---------------------------------------------------------------- selection

  setSelection(sel: DocSelection, affinity: Affinity = 'forward'): void {
    this.setSelectionQuietly(this.clampSelection(sel));
    this.affinity = affinity;
    this.goalX = null;
    this.pending = null;
    this.emit();
  }

  private setSelectionQuietly(sel: DocSelection): void {
    this.selection = sel;
    this.cellRange = null;
  }

  /** The cells selected together, and their table; null when text (or a caret in one cell) is. */
  selectedCells(): { table: string; rect: CellRect } | null {
    const rect = this.cellRange && rangeRect(this.doc, this.cellRange);
    return rect ? { table: this.cellRange!.table, rect } : null;
  }

  /** Something is selected: text, or cells of a table. */
  get hasSelection(): boolean {
    return !!this.selectedCells() || !isCollapsed(this.selection);
  }

  /** What formatting is for: the selection, or everything in each selected cell. */
  private targets(): DocSelection[] {
    const cells = this.selectedCells();
    return cells ? cellStories(this.doc, cells.table, cells.rect).map((story) => wholeCell(this.doc, story)) : [this.selection];
  }

  /** The selection the toolbar describes: the first selected cell with text in it, or the selection itself. */
  private get described(): DocSelection {
    const targets = this.targets();
    return targets.find((sel) => !isCollapsed(sel)) ?? targets[0] ?? this.selection;
  }

  /** Applies an edit to every target, as one step; selected cells stay selected. */
  private applyToTargets(edit: (sel: DocSelection) => Op, options: { keepPending?: boolean } = {}): void {
    const range = this.cellRange;
    this.apply(batch(this.targets().map(edit)), options);
    this.cellRange = range;
    if (range) this.emit();
  }

  /** Selects the cells from the one the selection is in to the one of `story`; false when that is not another cell of the table. */
  private selectCellsTo(story: string): boolean {
    const range = cellRangeBetween(this.doc, this.selection.story, story);
    if (!range) return false;
    const { anchor } = this.selection;
    this.setSelection({ story: this.selection.story, anchor, head: anchor });
    this.cellRange = range;
    this.emit();
    return true;
  }

  /** Empties the selected cells (Delete); false when none are selected together. */
  private emptyCells(typing = false): boolean {
    const cells = this.selectedCells();
    if (!cells) return false;
    const targets = this.targets().filter((sel) => !isCollapsed(sel));
    const op = batch(targets.map((sel) => (this.suggesting ? suggestDelete(this.doc, sel, this.reviewer, -1) : deleteSelection(this.doc, sel)).op));
    const first = cellStories(this.doc, cells.table, cells.rect)[0];
    this.apply({ op, selection: first ? caretAt(first, 0) : this.selection }, { typing });
    return true;
  }

  private clampSelection(sel: DocSelection): DocSelection {
    const story = this.doc.stories.get(sel.story);
    if (!story) return caretAt(BODY, 0);
    const max = story.length - 1;
    return { story: sel.story, anchor: Math.max(0, Math.min(sel.anchor, max)), head: Math.max(0, Math.min(sel.head, max)) };
  }

  selectAll(): void {
    const story = this.doc.stories.get(this.selection.story)!;
    this.setSelection({ story: this.selection.story, anchor: 0, head: story.length - 1 });
  }

  /** Moves the caret (or extends the selection) by a unit in a direction. */
  move(dir: 1 | -1, unit: Movement, extend: boolean): void {
    const sel = this.selection;
    const max = this.doc.stories.get(sel.story)!.length - 1;
    let target: MoveTarget;
    if (!extend && !isCollapsed(sel) && (unit === 'char' || unit === 'word')) {
      // Left or right with a selection: to its start or end.
      const { from, to } = selectionRange(sel);
      target = { head: dir < 0 ? from : to, affinity: 'forward' };
    } else {
      target = this.moveTarget(dir, unit, extend);
    }
    if (target.done) return;
    if (target.story && target.story !== sel.story) {
      // Into or out of a table cell.
      const goal = this.goalX;
      this.setSelection(caretAt(target.story, target.head), target.affinity);
      this.goalX = goal;
      return;
    }
    const head = Math.max(0, Math.min(target.head, max));
    const goal = this.goalX;
    this.setSelection(extend ? { story: sel.story, anchor: sel.anchor, head } : caretAt(sel.story, head), target.affinity);
    if (target.keepGoal) this.goalX = goal ?? this.goalX;
  }

  /** Where the caret goes moving by `unit` from the head (not yet clamped). */
  private moveTarget(dir: 1 | -1, unit: Movement, extend: boolean): MoveTarget {
    const sel = this.selection;
    const story = this.doc.stories.get(sel.story)!;
    switch (unit) {
      case 'char':
        return { head: nextGrapheme(story, sel.head, dir), affinity: 'forward' };
      case 'word':
        return { head: nextWord(story, sel.head, dir), affinity: 'forward' };
      case 'lineEdge':
        return this.lineEdgeTarget(story, dir);
      case 'line':
      case 'page': {
        const next = this.vertical(dir, unit === 'page', extend);
        // Off the top or bottom of a cell with nothing there to land on: to the cell above or below, or out of the table.
        if (!next && unit === 'line' && !extend && leaveCell(this, dir)) return { head: sel.head, affinity: 'forward', done: true };
        return { story: next?.story, head: next?.pos ?? sel.head, affinity: next?.affinity ?? 'forward', keepGoal: true };
      }
      case 'paragraph':
        return { head: paragraphTarget(story, sel.head, dir), affinity: 'forward' };
      case 'document':
        return { head: dir < 0 ? 0 : story.length - 1, affinity: 'forward' };
    }
  }

  /** The start or end of the caret's line. */
  private lineEdgeTarget(story: Story, dir: 1 | -1): MoveTarget {
    const sel = this.selection;
    const bounds = lineBounds(this.layout, sel.story, sel.head, this.affinity);
    if (!bounds) return { head: sel.head, affinity: 'forward' };
    // The end of a soft-wrapped line is drawn on that line.
    const softEnd = dir > 0 && bounds.end > bounds.start && story.charAt(bounds.end) !== PARA;
    return { head: dir < 0 ? bounds.start : bounds.end, affinity: softEnd ? 'backward' : 'forward' };
  }

  /**
   * The position a line (or a page) above or below the caret, at the same x.
   * Without Shift it may be in another story of the page's flow (between the
   * body and its table cells); a selection stays in its story, and takes a
   * table on its way whole.
   */
  private vertical(dir: 1 | -1, byPage: boolean, extend: boolean): CaretSpot | null {
    const sel = this.selection;
    const rect = caretRect(this.layout, sel.story, sel.head, { affinity: this.affinity });
    if (!rect) return null;
    this.goalX ??= rect.x;
    const x = this.goalX;
    const page = this.pages[rect.page]!;
    const step = byPage ? page.height * 0.85 : 0;
    let pageIndex = rect.page;
    let y = dir > 0 ? rect.y + rect.height + 1 + step : rect.y - 1 - step;
    for (let tries = 0; tries < 3; tries++) {
      const spot = this.spotPastCaret(pageIndex, x, y, dir, extend);
      if (spot) return spot;
      // Past this page's content: continue on the next (or previous) page.
      pageIndex += dir;
      const next = this.pages[pageIndex];
      if (!next) break;
      const col = next.columns[0]!;
      y = dir > 0 ? col.y + 1 : col.y + col.height - 1;
    }
    return null;
  }

  /**
   * The place at (x, y) on a page the caret can move to: null when nothing is
   * there, or it is in a story the caret cannot reach. Space between
   * paragraphs (above a table, say) still hits the caret's own line, so the
   * search looks on past it, the way the caret is going.
   */
  private spotPastCaret(pageIndex: number, x: number, y: number, dir: 1 | -1, extend: boolean): CaretSpot | null {
    const sel = this.selection;
    for (let gap = 0; gap <= MAX_PARAGRAPH_GAP; gap += GAP_STEP) {
      const hit = hitTest(this.layout, pageIndex, x, y + dir * gap);
      if (!hit) return null;
      if (hit.story === sel.story && hit.pos === sel.head) continue;
      const spot = extend ? this.extendTo(hit, dir) : hit;
      // Extending over a table can end where the selection already does.
      if (extend && spot?.pos === sel.head) continue;
      const reachable = spot?.story === sel.story || (!extend && inFlow(hit.story) && inFlow(sel.story));
      return spot && reachable ? { story: spot.story, pos: spot.pos, affinity: spot.affinity } : null;
    }
    return null;
  }

  /** Where Shift takes a selection that runs to `hit`: a cell of a table in its own story takes it past the whole table. */
  private extendTo(hit: CaretSpot, dir: 1 | -1): CaretSpot {
    const { story } = this.selection;
    const past = pastTable(this.doc, hit.story, story, dir);
    return past === null ? hit : { story, pos: past, affinity: 'forward' };
  }

  /** A click on a page: places the caret (or extends with Shift); a double click selects a word, a triple click the paragraph. */
  clickAt(page: number, x: number, y: number, options: { extend?: boolean; detail?: number } = {}): void {
    const hit = hitTest(this.layout, page, x, y);
    if (!hit) return;
    const story = this.doc.stories.get(hit.story);
    if (!story) return;
    // A tick box in a checklist.
    if (!options.extend && (options.detail ?? 1) === 1 && this.toggleCheckboxAt(page, x, y, hit.story, hit.pos)) return;
    if (options.extend && hit.story === this.selection.story) {
      this.setSelection({ story: hit.story, anchor: this.selection.anchor, head: hit.pos }, hit.affinity);
      return;
    }
    if (options.extend && this.selectCellsTo(hit.story)) return;
    if (options.detail === 2) {
      const w = wordAt(story, hit.pos);
      this.setSelection({ story: hit.story, anchor: w.from, head: w.to });
      return;
    }
    if (options.detail && options.detail >= 3) {
      const p = paragraphAt(story, hit.pos);
      this.setSelection({ story: hit.story, anchor: p.start, head: p.end });
      return;
    }
    this.setSelection(caretAt(hit.story, hit.pos), hit.affinity);
  }

  /** Dragging with the button down extends the selection: within the story it started in, or over the cells of its table. */
  dragTo(page: number, x: number, y: number): void {
    const hit = hitTest(this.layout, page, x, y);
    if (!hit) return;
    if (hit.story !== this.selection.story) {
      this.selectCellsTo(hit.story);
      return;
    }
    if (hit.pos === this.selection.head && !this.cellRange) return;
    this.setSelection({ story: hit.story, anchor: this.selection.anchor, head: hit.pos }, hit.affinity);
  }

  private toggleCheckboxAt(page: number, x: number, y: number, story: string, pos: number): boolean {
    const p = paragraphAt(this.doc.stories.get(story)!, pos);
    const props = this.doc.stories.get(story)!.paraAt(p.end);
    if (!props?.list || this.doc.lists.get(props.list.id)?.levels[props.list.level]?.format !== 'check') return false;
    const caret = caretRect(this.layout, story, p.start);
    if (!caret || caret.page !== page) return false;
    // The box sits in the hanging indent, left of the text.
    if (x > caret.x - 2 || x < caret.x - 24 || y < caret.y || y > caret.y + caret.height) return false;
    if (!this.readOnly) this.apply(toggleChecked(this.doc, story, p.end));
    return true;
  }

  /** Puts the caret in the header or footer of the page (creating it). */
  editHeader(kind: HeaderKind, pageIndex = 0): void {
    const page = this.pages[pageIndex] ?? this.pages[0]!;
    const area = kind === 'header' ? page.header : page.footer;
    if (area?.story) {
      this.setSelection(caretAt(area.story, 0));
      return;
    }
    const id = headerStoryId(page.sectionId ?? FINAL_SECTION, kind, 'default');
    if (!this.doc.stories.has(id)) this.apply({ type: 'createStory', story: id }, {});
    this.setSelection(caretAt(id, 0));
  }

  get inHeaderOrFooter(): boolean {
    return headerSection(this.selection.story) !== null;
  }

  /** Back from a header or footer to the top of the text of the page it is on. */
  leaveHeaderOrFooter(): void {
    if (!this.inHeaderOrFooter) return;
    const index = this.caretPage();
    const column = this.pages[index]?.columns[0];
    if (!column) return;
    this.clickAt(index, column.x + 1, column.y + 1);
  }

  // ---------------------------------------------------------------- typing

  type(text: string): void {
    this.lastTyped = Date.now();
    // One undo step with the first character typed over the cells.
    this.emptyCells(true);
    if (this.suggesting) this.apply(suggestText(this.doc, this.selection, text, this.reviewer, this.pending), { typing: true });
    else this.apply(insertText(this.doc, this.selection, text, this.pending), { typing: true });
  }

  backspace(word = false): void {
    if (this.emptyCells()) return;
    const unit = word ? 'word' : 'char';
    const edit = this.suggesting ? suggestDeleteChar(this.doc, this.selection, this.reviewer, -1) : deleteBackward(this.doc, this.selection, unit);
    if (isNoop(edit.op)) this.setSelection(edit.selection);
    else this.apply(edit, { typing: isCollapsed(this.selection) });
  }

  deleteForward(word = false): void {
    if (this.emptyCells()) return;
    const unit = word ? 'word' : 'char';
    const edit = this.suggesting ? suggestDeleteChar(this.doc, this.selection, this.reviewer, 1) : deleteForward(this.doc, this.selection, unit);
    if (isNoop(edit.op)) this.setSelection(edit.selection);
    else this.apply(edit);
  }

  enter(): void {
    if (!this.suggesting) {
      this.apply(splitParagraph(this.doc, this.selection), { keepPending: true });
      return;
    }
    this.markSelectionDeleted();
    this.apply(suggestSplit(this.doc, this.selection, this.reviewer), { keepPending: true });
  }

  lineBreak(): void {
    if (this.suggesting) this.apply(suggestText(this.doc, this.selection, LINE_BREAK, this.reviewer, this.pending));
    else this.apply(insertLineBreak(this.doc, this.selection));
  }

  /** In suggesting mode, a selection being replaced is marked deleted first; the caret goes after it. */
  private markSelectionDeleted(): void {
    if (!isCollapsed(this.selection)) this.apply(suggestDelete(this.doc, this.selection, this.reviewer, 1));
  }

  /** Tab: to the next cell in a table; list items change level; elsewhere a tab character is typed (a selection over paragraphs indents them). */
  tab(shift: boolean): void {
    if (cellOf(this.doc, this.selection.story) && moveToCell(this, shift ? -1 : 1)) return;
    const props = this.paragraph();
    const multi = !isCollapsed(this.selection) && this.doc.stories.get(this.selection.story)!.text(selectionRange(this.selection).from, selectionRange(this.selection).to).includes(PARA);
    const atStart = isCollapsed(this.selection) && paragraphAt(this.doc.stories.get(this.selection.story)!, this.selection.head).start === this.selection.head;
    if (props.list && (atStart || multi || shift)) {
      this.apply(indent(this.doc, this.selection, shift ? -1 : 1));
      return;
    }
    if (shift || multi) {
      this.apply(indent(this.doc, this.selection, shift ? -1 : 1));
      return;
    }
    this.type('\t');
  }

  // ---------------------------------------------------------------- formatting

  /** The resolved formatting at the caret (for the toolbar). */
  textStyle(): TextStyle & { font: string; size: number } {
    return resolvedStyleAt(this.doc, this.described, this.pending);
  }

  paragraph(): ParaProps {
    return resolvedParagraphAt(this.doc, this.described);
  }

  paragraphStyle(): string | null {
    return commonParagraphStyle(this.doc, this.described);
  }

  isActive(key: 'bold' | 'italic' | 'underline' | 'strike' | 'smallCaps' | 'allCaps'): boolean {
    const filled = this.targets().filter((sel) => !isCollapsed(sel));
    if (!this.selectedCells() || !filled.length) return allHave(this.doc, this.selection, key, this.pending);
    return filled.every((sel) => allHave(this.doc, sel, key, null));
  }

  toggle(key: 'bold' | 'italic' | 'underline' | 'strike'): void {
    const on = !this.isActive(key);
    this.setTextStyle({ [key]: on ? true : null });
  }

  toggleScript(script: 'super' | 'sub'): void {
    const current = this.textStyle().script;
    this.setTextStyle({ script: current === script ? null : script });
  }

  /** Character formatting: the selection, or what is typed next at a caret. */
  setTextStyle(patch: TextStylePatch): void {
    if (this.readOnly) return;
    if (!this.hasSelection) {
      const next: Record<string, unknown> = { ...this.pending };
      for (const [k, v] of Object.entries(patch)) next[k] = v === null ? undefined : v;
      this.pending = next as TextStyle;
      this.emit();
      return;
    }
    this.applyToTargets((sel) => formatText(sel, patch));
  }

  setParagraph(patch: ParaPatch): void {
    this.applyToTargets((sel) => formatParagraphs(this.doc, sel, patch), { keepPending: true });
  }

  setParagraphStyle(style: string): void {
    this.setParagraph({ style: style === 'normal' ? null : style });
  }

  toggleList(kind: ListKind): void {
    this.applyToTargets((sel) => toggleList(this.doc, sel, kind));
  }

  indent(delta: 1 | -1): void {
    this.applyToTargets((sel) => indent(this.doc, sel, delta));
  }

  clearFormatting(): void {
    this.pending = null;
    this.applyToTargets((sel) => clearFormatting(this.doc, sel));
  }

  /** The link under a point of a page, if there is one. */
  linkAt(page: number, x: number, y: number): string | null {
    const hit = hitTest(this.layout, page, x, y);
    if (!hit) return null;
    return linkAt(this.doc, hit.story, hit.pos)?.url ?? null;
  }

  link(): { url: string; text: string } | null {
    const l = linkAt(this.doc, this.selection.story, this.selection.head);
    if (l) return { url: l.url, text: this.doc.stories.get(this.selection.story)!.text(l.from, l.to) };
    return null;
  }

  setLink(url: string, text?: string): void {
    const existing = linkAt(this.doc, this.selection.story, this.selection.head);
    if (existing && isCollapsed(this.selection)) {
      this.apply({ type: 'formatText', story: this.selection.story, at: existing.from, runs: [[existing.to - existing.from, { link: url }]] });
      return;
    }
    this.apply(setLink(this.doc, this.selection, url, text && isCollapsed(this.selection) ? text : undefined));
  }

  removeLink(): void {
    this.apply(removeLink(this.doc, this.selection.story, this.selection.head));
  }

  insertPageBreak(): void {
    this.apply(insertObject(this.doc, this.selection, { kind: 'pageBreak' }));
  }

  insertHorizontalRule(): void {
    this.apply(insertObject(this.doc, this.selection, { kind: 'hr' }, true));
  }

  /** Puts a record in the text as a chip, with a space to type on after it. */
  insertRecord(ref: { kind: RecordChipType; id: string }): void {
    if (this.readOnly) return;
    this.apply(insertObject(this.doc, this.selection, { kind: 'chip', type: ref.kind, ref: ref.id, label: '' }));
    this.type(' ');
  }

  /** Adds a live block under the caret's line and selects it, so its source can be picked. */
  insertLive(type: LiveObjectType): void {
    if (this.readOnly || this.selection.story !== BODY) return;
    const height = Math.min(LIVE_START_HEIGHT, this.maxLiveHeight);
    const edit = insertObject(this.doc, this.selection, { kind: 'live', id: newId(), type, source: '', height }, true);
    // The block, then the mark that ends its paragraph.
    const pos = edit.selection.head - 2;
    this.apply({ op: edit.op, selection: { story: BODY, anchor: pos, head: pos + 1 } });
  }

  /** The tallest a live block may be: what one page's column holds with the line it stands on. */
  get maxLiveHeight(): number {
    if (this.doc.props.pageless) return LIVE_MAX_HEIGHT;
    const s = this.section;
    return Math.max(LIVE_MIN_HEIGHT, Math.min(LIVE_MAX_HEIGHT, s.pageHeight - s.marginTop - s.marginBottom - LIVE_LINE_ROOM));
  }

  /** The record chip the selection covers exactly, if it covers one. */
  chipAtSelection(): { chip: ChipObject; pos: number } | null {
    const { from, to } = selectionRange(this.selection);
    if (to - from !== 1) return null;
    const story = this.doc.stories.get(this.selection.story);
    if (story?.charAt(from) !== OBJECT) return null;
    const data = story.attrAt(from) as ObjectData | undefined;
    return data?.kind === 'chip' && isRecordChip(data) ? { chip: data, pos: from } : null;
  }

  /** The record chip under a point of a page. */
  chipAt(page: number, x: number, y: number): { story: string; pos: number; chip: ChipObject } | null {
    const p = this.pages[page];
    if (!p) return null;
    for (const it of pageDisplay(this.layout, p)) {
      if (it.kind !== 'text' || !it.chip || !isRecordChip(it.chip)) continue;
      const inside = x >= it.x - CHIP_PAD && x <= it.x + it.width + CHIP_PAD && y >= it.baseline - it.ascent && y <= it.baseline + it.descent;
      if (inside) return { story: it.story, pos: it.start, chip: it.chip };
    }
    return null;
  }

  insertColumnBreak(): void {
    this.apply(insertObject(this.doc, this.selection, { kind: 'columnBreak' }));
  }

  /** Ends the section at the caret; the next one starts on a new page or on this one. */
  insertSectionBreak(start: SectionStart): void {
    this.apply(insertSectionBreak(this.doc, this.selection, start));
  }

  /** Inserts a table of contents above the caret's paragraph (in the body). */
  insertToc(emptyText: string): void {
    this.apply(insertToc(this.doc, this.selection, emptyText));
  }

  get hasToc(): boolean {
    return tocIds(this.doc).length > 0;
  }

  /** Rebuilds every table of contents from the headings as they are now. */
  updateTocs(emptyText: string): void {
    // One at a time: each rebuild reads the document as the ones before left it.
    for (const id of tocIds(this.doc)) this.apply({ op: updateToc(this.doc, id, emptyText), selection: this.clampSelection(this.selection) });
  }

  /** Moves the caret to a bookmark (an internal link's target). */
  goToAnchor(id: string): boolean {
    const a = this.doc.anchors.get(id);
    if (!a || !this.doc.stories.has(a.story)) return false;
    this.setSelection(caretAt(a.story, a.from));
    return true;
  }

  /**
   * The image or live block under a point of a page (the topmost). Images behind the text
   * are left to the text over them; they are selected from the keyboard.
   */
  boxAt(page: number, x: number, y: number): { story: string; pos: number } | null {
    const p = this.pages[page];
    if (!p) return null;
    const items = pageDisplay(this.layout, p);
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i]!;
      if (it.kind !== 'live' && (it.kind !== 'image' || it.image.wrap === 'behind')) continue;
      if (x >= it.x && x <= it.x + it.width && y >= it.y && y <= it.y + it.height) return { story: it.story, pos: it.pos };
    }
    return null;
  }

  openContextMenu(at: { x: number; y: number } | null): void {
    this.contextMenu = at;
    this.emit();
  }

  insertPageNumber(field: 'page' | 'pages' = 'page'): void {
    this.apply(insertObject(this.doc, this.selection, { kind: 'field', field }));
  }

  insertDate(): void {
    this.apply(insertObject(this.doc, this.selection, { kind: 'field', field: 'date' }));
  }

  /** Adds a footnote at the caret and moves into it. */
  insertFootnote(): void {
    if (this.selection.story !== BODY) return;
    const id = newId();
    const del = deleteSelection(this.doc, this.selection);
    const at = del.selection.head;
    this.apply({
      op: { type: 'batch', ops: [del.op, { type: 'insert', story: BODY, at, content: { text: OBJECT, objects: [[0, { kind: 'footnote', id }]], stories: { [footnoteStoryId(id)]: { text: PARA, runs: [[1, { size: 10 }]] } } } }] },
      selection: caretAt(footnoteStoryId(id), 0),
    });
  }

  // ---------------------------------------------------------------- page setup

  /** The page layout of the section the caret is in. */
  get section(): SectionProps {
    return sectionAt(this.doc, this.selection.story, this.selection.head).props;
  }

  setSection(patch: Partial<SectionProps>): void {
    this.apply(setSectionAt(this.doc, this.selection.story, this.selection.head, patch), { keepPending: true });
  }

  setPageless(pageless: boolean): void {
    this.apply({ type: 'setDocProps', patch: { pageless: pageless || null } }, { keepPending: true });
  }

  /**
   * How large the pages are drawn. Until a zoom is picked that is 100%, or
   * less where the comment cards would otherwise not fit beside the pages, or
   * where a document written for a PDF has less room than its page is wide.
   */
  get zoom(): number {
    if (this.pickedZoom !== null) return this.pickedZoom;
    if (!this.canvasWidth || !(this.forPdf || this.cardsShown())) return 1;
    const pageWidth = Math.max(...this.pages.map((p) => p.width));
    return this.forPdf ? zoomToFit(this.canvasWidth, pageWidth) : zoomBesideCards(this.canvasWidth, pageWidth);
  }

  setZoom(zoom: number): void {
    this.pickedZoom = Math.max(0.25, Math.min(4, zoom));
    this.emit();
  }

  /** The view tells how wide the area is that the pages are in. */
  setCanvasWidth(width: number): void {
    const before = this.zoom;
    this.canvasWidth = width;
    if (this.zoom !== before) this.emit();
  }

  setView(patch: { showRuler?: boolean; showOutline?: boolean }): void {
    Object.assign(this, patch);
    this.emit();
  }

  openDialog(dialog: DocController['dialog']): void {
    this.dialog = dialog;
    this.emit();
  }

  setPrinting(printing: boolean): void {
    this.printing = printing;
    this.emit();
  }

  // ---------------------------------------------------------------- clipboard

  copy(): ClipboardPayload | null {
    const cells = this.selectedCells();
    if (cells) {
      const content = cellsContent(this.doc, cells.table, cells.rect);
      return content && copyContent(this.doc, content, this.chipName);
    }
    if (isCollapsed(this.selection)) return null;
    const { from, to } = selectionRange(this.selection);
    return copyFragment(this.doc, this.selection.story, from, to, this.chipName);
  }

  cut(): ClipboardPayload | null {
    const payload = this.copy();
    if (payload && !this.readOnly && !this.emptyCells()) this.apply(this.suggesting ? suggestDelete(this.doc, this.selection, this.reviewer, -1) : deleteSelection(this.doc, this.selection));
    return payload;
  }

  paste(data: { html?: string; text?: string; json?: string }, plain = false): void {
    const fragment: Fragment | null = readClipboard(data, plain);
    if (!fragment) return;
    if (!this.suggesting) {
      this.apply(insertFragment(this.doc, this.selection, fragment));
      return;
    }
    this.markSelectionDeleted();
    const from = selectionRange(this.selection).from;
    const edit = insertFragment(this.doc, this.selection, fragment);
    this.apply({ op: batch([edit.op, markInserted(this.doc, this.selection.story, from, edit.selection.head, this.reviewer)]), selection: edit.selection });
  }

  // ---------------------------------------------------------------- comments and suggestions

  /** Who comments and suggests here. */
  get reviewer(): Reviewer {
    return this.options.reviewer ?? { id: 'me', name: '' };
  }

  /** Every discussion in text order (worked out once per change). */
  threads(): Thread[] {
    if (this.threadCache?.version !== this.contentVersion) this.threadCache = { version: this.contentVersion, threads: threadsOf(this.doc) };
    return this.threadCache.threads;
  }

  /**
   * The discussions shown beside the pages: the open ones (resolved ones
   * too while asked), and suggestions only where the document has no chat
   * for comments.
   */
  shownThreads(): Thread[] {
    if (!this.showComments || this.showVersions) return [];
    return this.threads().filter((t) => (this.showResolved || !t.root.resolved) && (this.commentsAvailable || t.root.suggestion));
  }

  /** Comment cards show beside the pages (a discussion, or a comment being written); the pages move left for them. */
  cardsShown(): boolean {
    if (!this.showComments || this.showVersions) return false;
    return (!!this.draft && this.commentsAvailable) || this.shownThreads().length > 0;
  }

  /** Opens a new comment on the selection (or the word at the caret), as a card beside it. */
  startComment(): void {
    if (!this.commentsAvailable || (!this.canComment && this.readOnly)) return;
    this.draft = this.selection;
    this.activeThread = null;
    this.showComments = true;
    this.showVersions = false;
    this.emit();
  }

  /** The text the comment being written is about: its selection, or the word at its caret (as the comment will take it). */
  draftRange(): { story: string; from: number; to: number } | null {
    if (!this.draft) return null;
    const story = this.doc.stories.get(this.draft.story);
    if (!story) return null;
    let { from, to } = selectionRange(this.draft);
    if (from === to) ({ from, to } = wordAt(story, from));
    return from < to ? { story: this.draft.story, from, to } : null;
  }

  cancelComment(): void {
    this.draft = null;
    this.emit();
  }

  /**
   * The comment being written: a new discussion's id and the text it is
   * about, for its first message in the document's chat.
   */
  draftComment(): { thread: string; quote: string } | null {
    if (!this.draft) return null;
    const { thread, quote } = addComment(this.doc, this.draft, this.reviewer);
    return thread ? { thread, quote } : null;
  }

  /** Marks the comment being written on the text, once its first message is in the chat under `thread`. */
  addComment(thread: string): void {
    if (!this.draft) return;
    const { op } = addComment(this.doc, this.draft, this.reviewer, () => thread);
    this.draft = null;
    this.apply({ op, selection: this.selection }, { review: true, keepPending: true });
    this.activeThread = thread;
    this.emit();
  }

  setResolved(thread: string, resolved: boolean): void {
    this.apply({ op: setResolved(this.doc, thread, resolved), selection: this.selection }, { review: true, keepPending: true });
    if (resolved && this.activeThread === thread) this.activeThread = null;
  }

  /** Takes a discussion and its mark off the text (what was said stays in the chat). */
  deleteThread(id: string): void {
    this.apply({ op: deleteThread(this.doc, id), selection: this.selection }, { review: true, keepPending: true });
    if (this.activeThread === id) this.activeThread = null;
  }

  /** Accepts or rejects a suggestion (editors only). */
  resolveSuggestion(id: string, accept: boolean): void {
    this.apply(resolveSuggestion(this.doc, id, accept));
  }

  get hasSuggestions(): boolean {
    return this.threads().some((t) => t.root.suggestion);
  }

  /** Accepts or rejects every suggestion, one undo step each. */
  resolveAllSuggestions(accept: boolean): void {
    for (const id of suggestionIds(this.doc)) this.resolveSuggestion(id, accept);
  }

  /**
   * The discussion picked among the cards: the one clicked, or the one the
   * caret is in, unless it was let go (Escape, a click away) and the caret
   * has not moved since.
   */
  pickedThread(): string | null {
    if (this.activeThread) return this.activeThread;
    const sel = this.selection;
    const at = this.letGoAt;
    if (at && at.story === sel.story && at.anchor === sel.anchor && at.head === sel.head) return null;
    return this.shownThreads().find((t) => t.at && t.at.story === sel.story && sel.head >= t.at.from && sel.head <= t.at.to)?.root.id ?? null;
  }

  /** Lets go of the picked card (Escape, a click away from it); false when none was picked. */
  letGoOfThread(): boolean {
    if (!this.pickedThread()) return false;
    this.activeThread = null;
    this.letGoAt = this.selection;
    this.emit();
    return true;
  }

  /** Picks a discussion: its card highlighted, and its text selected. */
  selectThread(id: string | null): void {
    this.activeThread = id;
    this.letGoAt = null;
    const at = id ? this.threads().find((t) => t.root.id === id)?.at : null;
    if (at) this.setSelection({ story: at.story, anchor: at.from, head: at.to });
    else this.emit();
  }

  setShowComments(show: boolean): void {
    this.showComments = show;
    if (show) this.showVersions = false;
    this.emit();
  }

  setShowResolved(show: boolean): void {
    this.showResolved = show;
    this.emit();
  }

  setShowVersions(show: boolean): void {
    this.showVersions = show && this.versionsAvailable;
    this.emit();
  }

  // ---------------------------------------------------------------- find and replace

  openFind(): void {
    this.find ??= { query: '', options: {}, matches: [], index: 0 };
    if (!isCollapsed(this.selection)) {
      const { from, to } = selectionRange(this.selection);
      const text = this.doc.stories.get(this.selection.story)!.text(from, to);
      if (!text.includes(PARA)) this.find.query = text;
    }
    this.refreshFind();
    this.emit();
  }

  closeFind(): void {
    this.find = null;
    this.emit();
  }

  setFind(query: string, options: FindOptions): void {
    this.find = { query, options, matches: [], index: 0 };
    this.refreshFind();
    this.emit();
  }

  private refreshFind(): void {
    if (!this.find) return;
    this.find.matches = findAll(this.doc, this.find.query, this.find.options);
    const head = this.selection.head;
    const i = this.find.matches.findIndex((m) => m.story === this.selection.story && m.from >= Math.min(head, selectionRange(this.selection).from));
    this.find.index = i < 0 ? 0 : i;
  }

  /**
   * The next (or previous) match becomes the current one, selected. The
   * current match is always drawn as such, so the first Enter moves on from it.
   */
  findStep(dir: 1 | -1): void {
    if (!this.find?.matches.length) return;
    const n = this.find.matches.length;
    this.find.index = (this.find.index + dir + n) % n;
    this.selectFindMatch();
  }

  /** Selects the current match. */
  private selectFindMatch(): void {
    const m = this.find?.matches[this.find.index];
    if (m) this.setSelection({ story: m.story, anchor: m.from, head: m.to });
  }

  replaceCurrent(replacement: string): void {
    const m = this.find?.matches[this.find.index];
    if (!m || !this.find) return;
    const text = replacementFor(this.doc, this.find.query, this.find.options, m, replacement);
    const op = replaceRange(this.doc, m.story, m.from, m.to, text);
    this.apply({ op, selection: caretAt(m.story, m.from + text.length) });
    // The match after it is the current one now: select it, ready for the next Replace.
    this.selectFindMatch();
  }

  replaceAll(replacement: string): number {
    if (!this.find) return 0;
    const { op, count } = replaceAll(this.doc, this.find.query, replacement, this.find.options);
    if (count) this.apply(op);
    return count;
  }

  // ---------------------------------------------------------------- information

  stats(selectionOnly = false): DocumentStats {
    const cells = this.selectedCells();
    if (selectionOnly && cells) {
      return textStats(
        cellStories(this.doc, cells.table, cells.rect)
          .map((story) => textWithTables(this.doc, story, 0, this.doc.stories.get(story)!.length))
          .join(''),
      );
    }
    if (selectionOnly && !isCollapsed(this.selection)) {
      const { from, to } = selectionRange(this.selection);
      return textStats(textWithTables(this.doc, this.selection.story, from, to));
    }
    return textStats(textWithTables(this.doc, BODY, 0, this.doc.body.length));
  }

  /** Headings in the body, for the outline. */
  outline(): OutlineItem[] {
    const out: OutlineItem[] = [];
    const body = this.doc.body;
    body.forEachAttr(0, body.length, (pos, attr) => {
      if (body.charAt(pos) !== PARA) return;
      const style = (attr as ParaProps).style;
      const level = style ? this.doc.styles.get(style)?.outline : undefined;
      if (level === undefined) return;
      const start = body.lastIndexOf(PARA, pos - 1) + 1;
      const text = body.text(start, pos).replace(LINE_BREAK_OR_OBJECT, ' ').trim();
      if (text) out.push({ level, text, pos: start });
    });
    return out;
  }

  /** Page the caret is on (0-based). */
  caretPage(): number {
    return caretRect(this.layout, this.selection.story, this.selection.head, { affinity: this.affinity })?.page ?? 0;
  }

  selectionRects() {
    const cells = this.selectedCells();
    if (cells) return tableCellRects(this.layout, cells.table, new Set(cellStories(this.doc, cells.table, cells.rect)));
    const { from, to } = selectionRange(this.selection);
    return selectionRects(this.layout, this.selection.story, from, to);
  }

  caret() {
    return caretRect(this.layout, this.selection.story, this.selection.head, { affinity: this.affinity });
  }

  /** Applies an op without undo (tests, imports). */
  applyRaw(op: Op): void {
    applyOp(this.doc, op);
    this.layout.stale();
    this.relayout();
  }
}

const LINE_BREAK_OR_OBJECT = new RegExp(`[${LINE_BREAK}${OBJECT}]`, 'g');

/** A place for the caret: a position in a story, and which side of a line wrap it sits on. */
interface CaretSpot {
  story: string;
  pos: number;
  affinity: Affinity;
}

/** Where a caret move lands, and whether it keeps aiming for the same x (up and down). */
interface MoveTarget {
  head: number;
  affinity: Affinity;
  keepGoal?: boolean;
  /** Another story to move to (a table cell, or out of one). */
  story?: string;
  /** The caret was already moved. */
  done?: boolean;
}

/** Ctrl+Up / Ctrl+Down: to the start of this (or the previous) paragraph, or the start of the next. */
function paragraphTarget(story: Story, head: number, dir: 1 | -1): number {
  const p = paragraphAt(story, head);
  if (dir > 0) return p.end < story.length - 1 ? p.end + 1 : p.end;
  return head > p.start ? p.start : paragraphAt(story, Math.max(0, p.start - 1)).start;
}

/** The model for a snapshot (a new, empty document for none). */
function toModel(source: DocSnapshot | DocModel | null): DocModel {
  if (source instanceof DocModel) return source;
  return source ? DocModel.fromSnapshot(source) : DocModel.create();
}

/** The body and its table cells: one flow of text the caret moves through with the arrow keys. */
/**
 * The text of a range with that of the tables in it, each cell as paragraphs
 * of its own. The cells a merged cell covers do not show, so they are left out.
 */
function textWithTables(doc: DocModel, storyId: string, from: number, to: number): string {
  const story = doc.stories.get(storyId)!;
  let out = story.text(from, to);
  story.forEachAttr(from, to, (pos, attr) => {
    const object = attr as ObjectData;
    if (story.charAt(pos) !== OBJECT || object.kind !== 'table') return;
    const table = doc.tables.get(object.id);
    if (!table) return;
    const cells = new Set<string>();
    for (let row = 0; row < table.rows.length; row++) {
      for (let col = 0; col < table.cols.length; col++) {
        const cell = cellStoryAt(doc, object.id, row, col);
        if (cell) cells.add(cell);
      }
    }
    for (const id of cells) {
      const cell = doc.stories.get(id);
      if (cell) out += PARA + textWithTables(doc, id, 0, cell.length);
    }
  });
  return out;
}

/**
 * Where a selection in `story` goes that meets the table `cell` is in: just
 * past the table (after it going down, before it going up). Null when that
 * is not a table of the story.
 */
function pastTable(doc: DocModel, cell: string, story: string, dir: 1 | -1): number | null {
  let at = cell;
  while (at !== story) {
    const ref = cellOf(doc, at);
    const where = ref && findTable(doc, ref.tableId);
    if (!where) return null;
    // A table in a cell of this one: look at the table around it.
    if (where.story !== story) {
      at = where.story;
      continue;
    }
    // The table has a paragraph of its own: its mark goes along.
    return dir > 0 ? Math.min(where.pos + 2, doc.stories.get(story)!.length - 1) : where.pos;
  }
  return null;
}

function inFlow(story: string): boolean {
  return story === BODY || story.startsWith('cell:');
}

function sameStory(a: DocSelection, b: DocSelection): boolean {
  return a.story === b.story;
}

/** Where a selection goes when an op someone else made is applied. */
function mapSelection(sel: DocSelection, op: Op): DocSelection {
  const t = transform({ type: 'patchAnchors', set: [{ id: 'sel', kind: 'bookmark', story: sel.story, from: Math.min(sel.anchor, sel.head), to: Math.max(sel.anchor, sel.head) }] }, op, false);
  const anchor = t.type === 'patchAnchors' ? t.set?.[0] : undefined;
  if (!anchor) return sel;
  const forward = sel.anchor <= sel.head;
  return { story: sel.story, anchor: forward ? anchor.from : anchor.to, head: forward ? anchor.to : anchor.from };
}

/** A canvas measurer (the layout puts its own width cache in front). */
function browserMeasurer(): CanvasMeasurer {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
  const ctx = canvas.getContext('2d') as unknown as ConstructorParameters<typeof CanvasMeasurer>[0];
  return new CanvasMeasurer(ctx);
}
