import {
  OBJECT,
  PARA,
  cellStoryAt,
  cellStoryId,
  clearCells,
  deleteDims,
  formatCells,
  insertCols,
  insertRows,
  resizeColumn,
  mergeCells,
  setHeaderRows,
  unmergeCell,
  deleteBackward as docDeleteBackward,
  deleteForward as docDeleteForward,
  formatParagraphs,
  formatText as docFormatText,
  insertLineBreak,
  newId,
  insertText as docInsertText,
  isCollapsed,
  nextGrapheme,
  nextWord,
  paragraphAt,
  paragraphProps,
  replaceRange,
  selectionRange,
  splitParagraph,
  styleForInsert,
  wordAt,
  type CellProps,
  type DocSelection,
  type Edit,
  type Patch,
  type TableData,
  type ParaPatch,
  type TextMeasurer,
  type TextStyle,
  type TextStylePatch,
} from '@weldsuite/docs-engine';
import { keysBetween } from '@weldsuite/board-engine';
import { slideMeasurer } from '@weldsuite/slides-renderer';
import {
  Presentation,
  addSlide,
  applyOp,
  chartOf,
  colorContext,
  setChartData,
  setChartOptions,
  batch,
  deleteElements,
  placeInPlaceholder,
  deleteSlides,
  duplicateElements,
  duplicateSlides,
  groupElements,
  insertElements,
  pasteElements,
  isNoop,
  layoutTextBox,
  levelStyles,
  levelOfStyle,
  levelStyleId,
  moveSlides,
  resolveColor,
  normalize,
  notesStoryId,
  reorderElements,
  setSlideLayout,
  textOp,
  textStoryId,
  transform,
  ungroup,
  type ChartCell,
  type ChartPatch,
  type ChartValue,
  type CommentNode,
  type CopiedElements,
  type EffectNode,
  type PlaceholderType,
  type ElementNode,
  type Fill,
  type LevelStyle,
  type NewElement,
  type Op,
  type PresentationSnapshot,
  type SlideNode,
  type SlidesPeer,
  type SlidesPresence,
  type StackMove,
  type TextBoxLayout,
  type Transition,
} from '@weldsuite/slides-engine';
import { alignBoxes, distributeBoxes, outerBox, scaleBoxes, type Align, type Box, type PlacedBox } from './geometry';
import { caretRect, lineEdge, selectionRects, verticalMove, type Rect } from './text-geometry';
import { cellBoxes, cellShowingAt, cellOfStory, cellTextLayout, firstCellProps, normalizeRange, tableGeometry, type CellRange, type TableGeometry } from './table-edit';
import { centered, newPlaceholder } from './shapes';
import { addLayout, deleteLayout, duplicateLayout, masterOf, renameLayout } from './design';
import { newChart, type ChartType } from './charts';
import { NO_CROP, uncropBox, type CropBox } from './crop';

const UNDO_LIMIT = 300;
/** Text the design gives no size, as the engine lays it out. */
const DEFAULT_TEXT_SIZE = 18;
/** Typing within this long of the last keystroke joins its undo step. */
const TYPING_GROUP_MS = 1500;
/** Nudge distances, in points. */
export const NUDGE = 1;
export const NUDGE_BIG = 10;

export type RightPanel = 'format' | 'animations' | 'transitions' | 'comments' | 'versions' | 'ai' | 'themes' | 'outline' | null;
export type Dialog = 'shortcuts' | 'video' | 'poll' | 'table' | 'image' | 'link' | 'slideSize' | 'layouts' | 'export' | 'publish' | 'altText' | 'chart' | 'chartData' | null;

/** What the person is looking at and has selected: restored by undo. */
export interface ViewState {
  slide: string | null;
  elements: string[];
  editing: TextEditing | null;
  /** The layout or master open in the master view; absent on a slide. */
  design?: string | null;
}

/** The text being edited: an element's story, or a slide's notes. */
export interface TextEditing {
  /** The element that owns the story; the slide's id for notes. */
  owner: string;
  story: string;
  anchor: number;
  head: number;
}

export interface ControllerOptions {
  /** Applies an op to the presentation (the collaboration client in a co-edited deck); default: locally. */
  applyOp?: (op: Op) => Op;
  /** Called after every local change (autosave). */
  onOp?: (op: Op) => void;
  measurer?: TextMeasurer;
  userId?: string;
  userName?: string;
}

interface UndoEntry {
  op: Op;
  inverse: Op;
  before: ViewState;
  after: ViewState;
  typing: boolean;
  at: number;
}

export interface FindMatch {
  /** The element (or slide, for notes) the text is in. */
  owner: string;
  story: string;
  slide: string;
  from: number;
  to: number;
}

/**
 * Everything the editor does to a deck goes through here: it owns the
 * presentation, the selection and the open text, the undo stacks, and tells
 * React through `subscribe` (useSyncExternalStore). Every edit is one op, so
 * it travels through the collaboration client unchanged.
 */
export class SlidesController {
  p: Presentation;
  slideId: string | null;
  /** Selected elements of the open slide. */
  selected: string[] = [];
  /** Slides selected in the filmstrip (always includes the open slide). */
  selectedSlides: string[] = [];
  editing: TextEditing | null = null;
  /** Cells selected in a table (dragged over, or Shift-clicked), for merging and formatting. */
  cellRange: CellRange | null = null;
  /** The slide master view: the canvas shows `designId` (a layout or master) instead of the open slide. */
  masterMode = false;
  designId: string | null = null;
  /** The picture whose crop handles are showing. */
  cropping: string | null = null;
  /** Formatting toggled at a caret, applied to what is typed next. */
  pending: TextStyle | null = null;
  private locked = false;
  private compact = false;
  canComment = true;
  panel: RightPanel = 'format';
  dialog: Dialog = null;
  showNotes = true;
  showGrid = false;
  showGuides = true;
  snap = true;
  zoom: number | 'fit' = 'fit';
  /** The scale at which the slide fits the slide area, as the canvas last measured it: where zooming in or out from "fit" starts. */
  fitScale = 1;
  find: { query: string; replace: string; matchCase: boolean; matches: FindMatch[]; index: number } | null = null;
  peers: SlidesPeer[] = [];
  following: string | null = null;
  names = new Map<string, string>();
  /** The deck has a version history, comments and AI (a workspace deck, not the preview). */
  versionsAvailable = false;
  commentsAvailable = false;
  aiAvailable = false;
  /** Bumped on every change; the React snapshot. */
  version = 0;
  contentVersion = 0;
  /** Where each element's laid-out text is cached for hit testing. */
  private layoutCache = new Map<string, { version: number; layout: TextBoxLayout | null }>();
  private tableCache = new Map<string, { version: number; geometry: TableGeometry | null }>();
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private readonly listeners = new Set<() => void>();
  private lastTyped = 0;
  private goalX: number | null = null;
  private focusTarget: (() => void) | null = null;

  constructor(
    source: PresentationSnapshot | Presentation,
    readonly options: ControllerOptions = {},
  ) {
    this.p = source instanceof Presentation ? source : Presentation.fromSnapshot(source);
    this.slideId = this.p.slides()[0]?.id ?? null;
    this.selectedSlides = this.slideId ? [this.slideId] : [];
  }

  // ---------------------------------------------------------------- React plumbing

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getVersion = (): number => this.version;

  setFocusTarget(fn: (() => void) | null): void {
    this.focusTarget = fn;
  }

  /** After a toolbar or menu command: typing goes on in the slide, not in the menu that is fading out. */
  returnFocus = (): void => {
    this.focusTarget?.();
  };

  changed(): void {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  get measurer(): TextMeasurer {
    return this.options.measurer ?? slideMeasurer();
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  snapshot(): PresentationSnapshot {
    return this.p.toSnapshot();
  }

  /** No edits: the person may not change the deck, or the screen is a phone's (the editor shows the deck there, it does not edit it). */
  get readOnly(): boolean {
    return this.locked || this.compact;
  }

  /** The screen is too small to edit on (a phone): the deck is shown, not changed. */
  setCompact(compact: boolean): void {
    if (this.compact === compact) return;
    this.compact = compact;
    if (compact) {
      this.editing = null;
      this.cellRange = null;
      this.cropping = null;
    }
    this.changed();
  }

  setReadOnly(readOnly: boolean): void {
    if (this.locked === readOnly) return;
    this.locked = readOnly;
    if (readOnly) this.editing = null;
    this.changed();
  }

  // ---------------------------------------------------------------- reading

  get slide(): SlideNode | undefined {
    return this.slideId ? this.p.get(this.slideId, 'slide') : undefined;
  }

  slides(): SlideNode[] {
    return this.p.slides();
  }

  /** What the canvas shows: the open slide, or the layout or master in the master view. */
  get pageId(): string | null {
    return this.masterMode && this.designId ? this.designId : this.slideId;
  }

  /** The open page's elements in stacking order, top level only. */
  topLevel(ownerId = this.pageId): ElementNode[] {
    return ownerId ? this.p.elements(ownerId) : [];
  }

  element(id: string): ElementNode | undefined {
    return this.p.get(id, 'element');
  }

  selectedElements(): ElementNode[] {
    return this.selected.map((id) => this.element(id)).filter((e): e is ElementNode => !!e);
  }

  get single(): ElementNode | undefined {
    return this.selected.length === 1 ? this.element(this.selected[0]!) : undefined;
  }

  /** The laid-out text of a shape, cached until the deck changes. */
  textLayout(el: ElementNode): TextBoxLayout | null {
    const hit = this.layoutCache.get(el.id);
    if (hit && hit.version === this.p.version) return hit.layout;
    const onSlide = !!this.p.get(el.owner, 'slide');
    const layout = el.type === 'shape' ? layoutTextBox(this.p, el, { measurer: this.measurer, ...(onSlide ? { slideNumber: this.p.slideNumber(el.owner) } : {}) }) : null;
    this.layoutCache.set(el.id, { version: this.p.version, layout });
    return layout;
  }

  /** Name for the screen: the title of a slide, or its number. */
  slideLabel(slide: SlideNode): string {
    const title = this.p.elements(slide.id).find((e) => e.placeholder && (e.placeholder.type === 'title' || e.placeholder.type === 'ctrTitle'));
    const text = title ? this.storyText(textStoryId(title.id)).trim() : '';
    return text || String(this.p.slideNumber(slide.id));
  }

  storyText(story: string): string {
    const s = this.p.text.stories.get(story);
    if (!s) return '';
    return s.text(0, Math.max(0, s.length - 1)).replace(new RegExp(PARA, 'g'), '\n');
  }

  // ---------------------------------------------------------------- applying

  private view(): ViewState {
    return { slide: this.slideId, elements: [...this.selected], editing: this.editing ? { ...this.editing } : null, design: this.masterMode ? this.designId : null };
  }

  private run(op: Op): Op {
    if (this.options.applyOp) return this.options.applyOp(op);
    return applyOp(this.p, op);
  }

  /** Applies an edit made here, recording it for undo. Returns false when nothing was applied. */
  apply(edit: Op | Edit, options: { typing?: boolean; join?: boolean; after?: Partial<ViewState> } = {}): boolean {
    if (this.readOnly) return false;
    const raw = 'selection' in edit ? ({ type: 'text', op: edit.op } as Op) : edit;
    const op = normalize(raw);
    if (isNoop(op)) return false;
    const before = this.view();
    const inverse = this.run(op);
    this.contentVersion++;
    const after: ViewState = { ...this.view(), ...options.after };
    const last = this.undoStack[this.undoStack.length - 1];
    const now = Date.now();
    const sameSpot = last && JSON.stringify(last.after.editing) === JSON.stringify(before.editing);
    if (last && ((options.typing && last.typing && now - last.at < TYPING_GROUP_MS && sameSpot) || options.join)) {
      last.op = normalize({ type: 'batch', ops: [last.op, op] });
      last.inverse = normalize({ type: 'batch', ops: [inverse, last.inverse] });
      last.after = after;
      last.at = now;
    } else {
      this.undoStack.push({ op, inverse, before, after, typing: !!options.typing, at: now });
      if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    }
    this.redoStack = [];
    if (options.after) this.restore(after, false);
    this.options.onOp?.(op);
    this.afterChange();
    return true;
  }

  private afterChange(): void {
    this.prune();
    if (this.find) this.refreshFind();
    this.changed();
  }

  /** Forgets what no longer exists (deleted here or by someone else). */
  private prune(): void {
    if (this.slideId && !this.p.get(this.slideId, 'slide')) {
      const slides = this.p.slides();
      this.slideId = slides[0]?.id ?? null;
      this.selected = [];
      this.editing = null;
    }
    if (this.masterMode && (!this.designId || !this.designNode(this.designId))) {
      this.masterMode = false;
      this.designId = null;
      this.selected = [];
      this.editing = null;
    }
    this.selected = this.selected.filter((id) => this.element(id)?.owner === this.pageId);
    if (this.cropping && this.element(this.cropping)?.owner !== this.pageId) this.cropping = null;
    if (this.cellRange && !this.p.text.tables.has(this.cellRange.table)) this.cellRange = null;
    this.selectedSlides = this.selectedSlides.filter((id) => this.p.get(id, 'slide'));
    if (this.slideId && !this.selectedSlides.includes(this.slideId)) this.selectedSlides = [this.slideId];
    if (this.editing) {
      const story = this.p.text.stories.get(this.editing.story);
      const owner = this.editing.story.startsWith('n:') ? this.p.get(this.editing.owner, 'slide') : this.element(this.editing.owner);
      if (!story || !owner) this.editing = null;
      else {
        const max = story.length - 1;
        this.editing = { ...this.editing, anchor: Math.min(this.editing.anchor, max), head: Math.min(this.editing.head, max) };
      }
    }
  }

  private restore(view: ViewState, notify = true): void {
    this.slideId = view.slide && this.p.get(view.slide, 'slide') ? view.slide : (this.p.slides()[0]?.id ?? null);
    this.masterMode = !!view.design && !!this.designNode(view.design);
    this.designId = this.masterMode ? (view.design ?? null) : null;
    this.selected = view.elements.filter((id) => this.element(id)?.owner === this.pageId);
    this.editing = view.editing;
    this.cellRange = null;
    this.cropping = null;
    this.pending = null;
    this.prune();
    if (this.slideId && !this.selectedSlides.includes(this.slideId)) this.selectedSlides = [this.slideId];
    if (notify) this.changed();
  }

  undo(): void {
    if (this.readOnly) return;
    const entry = this.undoStack.pop();
    if (!entry) return;
    const inverse = this.run(entry.inverse);
    this.redoStack.push({ ...entry, op: entry.inverse, inverse });
    this.contentVersion++;
    this.options.onOp?.(entry.inverse);
    this.restore(entry.before, false);
    this.afterChange();
  }

  redo(): void {
    if (this.readOnly) return;
    const entry = this.redoStack.pop();
    if (!entry) return;
    const inverse = this.run(entry.inverse);
    this.undoStack.push({ ...entry, op: entry.inverse, inverse, typing: false });
    this.contentVersion++;
    this.options.onOp?.(entry.inverse);
    this.restore(entry.after, false);
    this.afterChange();
  }

  /**
   * Someone else's op was applied under this person's unconfirmed edits: move
   * the undo entries past it, newest first, and keep the caret where it was.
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
    if (this.editing) this.editing = mapEditing(this.editing, op);
    this.contentVersion++;
    this.afterChange();
  }

  /** The deck was replaced (a fresh copy from the room). Undo history no longer applies. */
  replacePresentation(p: Presentation): void {
    this.p = p;
    this.undoStack = [];
    this.redoStack = [];
    this.layoutCache.clear();
    this.contentVersion++;
    this.afterChange();
  }

  // ---------------------------------------------------------------- people

  setPeers(peers: SlidesPeer[]): void {
    this.peers = peers;
    this.changed();
  }

  /** Where this person is, for everyone else. */
  presence(): SlidesPresence {
    const out: SlidesPresence = { slide: this.slideId };
    if (this.selected.length) out.selection = this.selected.slice(0, 50);
    if (this.editing) {
      out.editing = this.editing.story.startsWith('n:') ? this.editing.story : this.editing.owner;
      out.caret = [this.editing.anchor, this.editing.head];
    }
    if (this.following) out.following = this.following;
    return out;
  }

  /** Peers with their slide, for the filmstrip's avatars. */
  peersOnSlide(slideId: string): SlidesPeer[] {
    return this.peers.filter((peer) => peer.presence?.slide === slideId);
  }

  /** Jumps to where someone is. */
  goToPeer(peer: SlidesPeer): void {
    const slide = peer.presence?.slide;
    if (slide && this.p.get(slide, 'slide')) this.goToSlide(slide);
  }

  follow(clientId: string | null): void {
    this.following = clientId;
    if (clientId) {
      const peer = this.peers.find((x) => x.clientId === clientId);
      if (peer) this.goToPeer(peer);
    }
    this.changed();
  }

  // ---------------------------------------------------------------- navigation and selection

  goToSlide(id: string, options: { extend?: boolean; toggle?: boolean } = {}): void {
    if (!this.p.get(id, 'slide')) return;
    if (this.masterMode) this.closeMaster(false);
    if (options.extend && this.slideId) {
      const ids = this.p.slides().map((s) => s.id);
      const a = ids.indexOf(this.slideId);
      const b = ids.indexOf(id);
      this.selectedSlides = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
    } else if (options.toggle) {
      this.selectedSlides = this.selectedSlides.includes(id) ? this.selectedSlides.filter((s) => s !== id) : [...this.selectedSlides, id];
      if (!this.selectedSlides.length) this.selectedSlides = [id];
    } else this.selectedSlides = [id];
    if (id !== this.slideId) {
      this.slideId = id;
      this.selected = [];
      this.editing = null;
      this.cellRange = null;
      this.cropping = null;
      this.pending = null;
    }
    this.changed();
  }

  stepSlide(dir: 1 | -1): void {
    const slides = this.p.slides();
    const i = slides.findIndex((s) => s.id === this.slideId);
    const next = slides[Math.max(0, Math.min(slides.length - 1, i + dir))];
    if (next) this.goToSlide(next.id);
  }

  select(ids: string[], options: { add?: boolean } = {}): void {
    const valid = ids.filter((id) => this.element(id)?.owner === this.pageId);
    const next = options.add ? [...new Set([...this.selected, ...valid])] : valid;
    if (next.length === this.selected.length && next.every((id, i) => id === this.selected[i])) return;
    this.selected = next;
    this.editing = this.editing && next.length === 1 && next[0] === this.editing.owner ? this.editing : null;
    if (this.cellRange && !(next.length === 1 && next[0] === this.cellRange.table)) this.cellRange = null;
    if (this.cropping && !(next.length === 1 && next[0] === this.cropping)) this.cropping = null;
    this.pending = null;
    this.changed();
  }

  toggleSelect(id: string): void {
    this.select(this.selected.includes(id) ? this.selected.filter((x) => x !== id) : [...this.selected, id]);
  }

  selectAllElements(): void {
    this.select(this.topLevel().map((e) => e.id));
  }

  clearSelection(): void {
    this.editing = null;
    this.selected = [];
    this.cellRange = null;
    this.cropping = null;
    this.changed();
  }

  // ---------------------------------------------------------------- slides

  addSlide(layoutId?: string): string | null {
    const { op, slide } = addSlide(this.p, { after: this.slideId, ...(layoutId ? { layout: layoutId } : {}) });
    this.apply(op, { after: { slide, elements: [], editing: null } });
    this.selectedSlides = [slide];
    return slide;
  }

  deleteSlides(ids = this.selectedSlides): void {
    if (ids.length >= this.p.slides().length) {
      // The last slide stays, emptied: a deck always has one.
      return;
    }
    const slides = this.p.slides();
    const first = slides.findIndex((s) => ids.includes(s.id));
    const keep = slides.filter((s) => !ids.includes(s.id));
    const next = keep[Math.min(first, keep.length - 1)];
    this.apply(deleteSlides(this.p, ids), { after: { slide: next?.id ?? null, elements: [], editing: null } });
    this.selectedSlides = next ? [next.id] : [];
  }

  duplicateSlides(ids = this.selectedSlides): void {
    const { op, slides } = duplicateSlides(this.p, ids);
    if (this.apply(op, { after: { slide: slides[0] ?? this.slideId, elements: [], editing: null } })) this.selectedSlides = slides;
  }

  /** Copies of slides of this deck right after the open slide (Paste after copying slides). False when none of them is still here. */
  pasteSlides(ids: string[]): boolean {
    const { op, slides } = duplicateSlides(this.p, ids);
    if (op.type !== 'create' || !slides.length) return false;
    const list = this.p.slides();
    const at = list.findIndex((s) => s.id === this.slideId);
    const orders = keysBetween(list[at]?.order ?? list.at(-1)?.order ?? null, at < 0 ? null : (list[at + 1]?.order ?? null), slides.length);
    // A copy does not start a section of its own.
    const nodes = op.nodes.map((node) => {
      if (node.kind !== 'slide') return node;
      const copy = { ...node, order: orders[slides.indexOf(node.id)]! };
      delete copy.section;
      return copy;
    });
    if (!this.apply({ ...op, nodes }, { after: { slide: slides[0]!, elements: [], editing: null } })) return false;
    this.selectedSlides = slides;
    this.changed();
    return true;
  }

  moveSlides(ids: string[], before: string | null): void {
    this.apply(moveSlides(this.p, ids, before));
  }

  moveSlideBy(dir: 1 | -1): void {
    const slides = this.p.slides();
    const ids = slides.filter((s) => this.selectedSlides.includes(s.id)).map((s) => s.id);
    if (!ids.length) return;
    if (dir < 0) {
      const first = slides.findIndex((s) => s.id === ids[0]);
      if (first > 0) this.moveSlides(ids, slides[first - 1]!.id);
    } else {
      const last = slides.findIndex((s) => s.id === ids[ids.length - 1]);
      const after = slides[last + 2];
      if (last < slides.length - 1) this.moveSlides(ids, after?.id ?? null);
    }
  }

  setLayout(layoutId: string, ids = this.selectedSlides): void {
    this.apply(batch(ids.map((id) => setSlideLayout(this.p, id, layoutId))));
  }

  toggleHidden(ids = this.selectedSlides): void {
    const hide = ids.some((id) => !this.p.get(id, 'slide')?.hidden);
    this.apply(batch(ids.map((id) => ({ type: 'set' as const, id, patch: { hidden: hide ? true : null } }))));
  }

  setSection(slideId: string, name: string | null): void {
    this.apply({ type: 'set', id: slideId, patch: { section: name || null } });
  }

  setSlideProps(patch: Record<string, unknown>, ids = this.selectedSlides): void {
    this.apply(batch(ids.map((id) => ({ type: 'set' as const, id, patch }))));
  }

  setTransition(transition: Transition | null, ids = this.selectedSlides): void {
    this.apply(batch(ids.map((id) => ({ type: 'set' as const, id, patch: { transition } }))));
  }

  setDeckProps(patch: Record<string, unknown>): void {
    this.apply({ type: 'setProps', patch });
  }

  // ---------------------------------------------------------------- elements

  /** Adds elements to the open slide and selects them. */
  insert(elements: NewElement[], options: { edit?: boolean } = {}): string[] {
    const page = this.pageId;
    if (!page || !elements.length) return [];
    // One chart, picture or video goes into an empty content placeholder, as in PowerPoint.
    const placed = elements.length === 1 && !this.masterMode ? placeInPlaceholder(this.p, page, elements[0]!) : { element: elements[0]!, replaces: null };
    const { op: inserted, ids } = insertElements(this.p, page, placed.replaces ? [placed.element] : elements);
    const op = placed.replaces ? batch([deleteElements(this.p, [placed.replaces]), inserted]) : inserted;
    this.apply(op, { after: { elements: ids, editing: null } });
    if (options.edit && ids[0]) this.startEditing(ids[0]);
    return ids;
  }

  /** Pastes copied elements (groups with their contents, tables with their cells), then selects them. */
  paste(copied: CopiedElements, offset: (el: ElementNode) => { dx: number; dy: number }): string[] {
    const page = this.pageId;
    if (!page) return [];
    // One chart, picture or video goes into an empty content placeholder, as when it is inserted.
    const [only] = copied.elements;
    const { dx, dy } = only ? offset(only) : { dx: 0, dy: 0 };
    const placed =
      copied.elements.length === 1 && only && only.type !== 'table' && !this.masterMode ? placeInPlaceholder(this.p, page, { ...only, x: only.x + dx, y: only.y + dy }) : null;
    const filled = placed?.replaces ? { ...copied, elements: [{ ...only!, ...placed.element }] } : null;
    const { op: pasted, ids } = pasteElements(this.p, page, filled ?? copied, filled ? undefined : offset);
    const op = placed?.replaces ? batch([deleteElements(this.p, [placed.replaces]), pasted]) : pasted;
    return this.apply(op, { after: { elements: ids, editing: null } }) ? ids : [];
  }

  /**
   * A new table element with a rows × cols table that fills the frame. The
   * table carries the element's id and is created with it, as the room
   * requires; the first cell opens for typing.
   */
  insertTable(requested: NewElement, rows: number, cols: number): string | null {
    const page = this.pageId;
    if (!page) return null;
    const placed = this.masterMode ? { element: requested, replaces: null } : placeInPlaceholder(this.p, page, requested);
    const frame = placed.element;
    const id = newId();
    const data: TableData = {
      rows: Array.from({ length: rows }, () => ({ id: newId(), height: Math.max(6, Math.round((frame.h / rows) * 100) / 100) })),
      cols: Array.from({ length: cols }, () => ({ id: newId(), width: Math.round((frame.w / cols) * 100) / 100 })),
    };
    const text = { text: OBJECT, objects: [[0, { kind: 'table' as const, id }]] as [number, { kind: 'table'; id: string }][], tables: { [id]: data } };
    const { op: inserted, ids } = insertElements(this.p, page, [{ ...frame, text }], {}, () => id);
    const op = placed.replaces ? batch([deleteElements(this.p, [placed.replaces]), inserted]) : inserted;
    if (!this.apply(op, { after: { elements: ids, editing: null } })) return null;
    this.startEditingCell(id, 0, 0);
    return id;
  }

  setProps(ids: string[], patch: Record<string, unknown>, options: { typing?: boolean } = {}): void {
    const valid = ids.filter((id) => this.element(id));
    this.apply(batch(valid.map((id) => ({ type: 'set' as const, id, patch }))), options);
  }

  /** Several elements, each to its own box (a drag, a resize). */
  setBoxes(boxes: (Box & { id: string; rotation?: number })[], options: { join?: boolean } = {}): void {
    const tables: string[] = [];
    const ops = boxes.flatMap((b): Op[] => {
      const el = this.element(b.id);
      if (!el) return [];
      const patch: Record<string, unknown> = { x: round(b.x), y: round(b.y), w: round(b.w), h: round(b.h) };
      if (b.rotation !== undefined) patch.rotation = b.rotation ? round(b.rotation) : null;
      const cells = el.type === 'table' ? this.scaleTable(el, b) : [];
      if (cells.length) tables.push(el.id);
      return [{ type: 'set', id: b.id, patch }, ...cells];
    });
    if (!this.apply(batch(ops), options)) return;
    // A row is never lower than its text.
    for (const id of tables) this.fitTable(id);
  }

  /** A table's columns and rows for a frame of another size. */
  private scaleTable(el: ElementNode, to: Box): Op[] {
    const data = this.p.text.tables.get(el.id);
    if (!data || !el.w || !el.h) return [];
    const dims = (axis: 'col' | 'row', key: 'width' | 'height', sizes: { id: string; size?: number }[], by: number): Op[] => {
      const set = sizes.filter((d) => d.size).map((d): [string, Record<string, number>] => [d.id, { [key]: Math.max(MIN_TABLE_DIM, round(d.size! * by)) }]);
      return Math.abs(by - 1) < 0.0001 || !set.length ? [] : [textOp({ type: 'setTableDims', table: el.id, axis, dims: set })];
    };
    return [
      ...dims('col', 'width', data.cols.map((c) => ({ id: c.id, size: c.width })), to.w / el.w),
      ...dims('row', 'height', data.rows.map((r) => ({ id: r.id, size: r.height })), to.h / el.h),
    ];
  }

  /** What a box change takes along: every element with where it is now, a group with what is in it. */
  boxesOf(ids: string[]): PlacedBox[] {
    const all = new Set(ids.flatMap((id) => [id, ...this.p.descendants(id)]));
    return [...all].map((id) => this.element(id)).filter((el): el is ElementNode => !!el).map((el) => ({ id: el.id, x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation }));
  }

  /** Moves and resizes one element; what is in a group is scaled with it. */
  setBox(id: string, box: Box & { rotation?: number }): void {
    const el = this.element(id);
    if (!el) return;
    const inside = this.boxesOf([id]).filter((b) => b.id !== id);
    this.setBoxes([{ id, ...box }, ...scaleBoxes(inside, el, box)]);
  }

  nudge(dx: number, dy: number): void {
    const els = this.selectedElements();
    if (!els.length || this.editing) return;
    const ops: Op[] = [];
    for (const el of els) {
      // A group moves with what is in it.
      const moved = [el, ...this.p.descendants(el.id).map((id) => this.element(id)).filter((e): e is ElementNode => !!e)];
      for (const m of moved) ops.push({ type: 'set', id: m.id, patch: { x: round(m.x + dx), y: round(m.y + dy) } });
    }
    this.apply(batch(ops), { typing: true });
  }

  /** Moves elements and what is in them (groups) by an offset. */
  moveBy(ids: string[], dx: number, dy: number): Op {
    const ops: Op[] = [];
    for (const id of ids) {
      for (const eid of [id, ...this.p.descendants(id)]) {
        const el = this.element(eid);
        if (el) ops.push({ type: 'set', id: eid, patch: { x: round(el.x + dx), y: round(el.y + dy) } });
      }
    }
    return batch(ops);
  }

  deleteSelected(): void {
    if (!this.selected.length) return;
    this.apply(deleteElements(this.p, this.selected), { after: { elements: [], editing: null } });
  }

  duplicateSelected(): void {
    const { op, ids } = duplicateElements(this.p, this.selected);
    this.apply(op, { after: { elements: ids, editing: null } });
  }

  group(): void {
    const { op, group } = groupElements(this.p, this.selected);
    if (group) this.apply(op, { after: { elements: [group], editing: null } });
  }

  ungroup(): void {
    const el = this.single;
    if (!el || el.type !== 'group') return;
    const members = this.p.children(el.id).map((m) => m.id);
    this.apply(ungroup(this.p, el.id), { after: { elements: members, editing: null } });
  }

  reorder(move: StackMove): void {
    this.apply(reorderElements(this.p, this.selected, move));
  }

  align(how: Align): void {
    const els = this.selectedElements();
    if (!els.length) return;
    const moves = alignBoxes(els.map(outerBox), how, { x: 0, y: 0, w: this.p.props.width, h: this.p.props.height });
    this.apply(batch(els.map((el, i) => this.moveBy([el.id], moves[i]!.dx, moves[i]!.dy))));
  }

  distribute(axis: 'x' | 'y'): void {
    const els = this.selectedElements();
    const moves = distributeBoxes(els.map(outerBox), axis);
    this.apply(batch(els.map((el, i) => this.moveBy([el.id], moves[i]!.dx, moves[i]!.dy))));
  }

  /** The bounding box of the selection, in slide points. */
  selectionBox(): Box | null {
    const els = this.selectedElements();
    if (!els.length) return null;
    const boxes = els.map(outerBox);
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
  }

  /** The element at a point of the open slide: the topmost, groups as a whole. */
  elementAt(x: number, y: number, hit: (el: ElementNode, x: number, y: number) => boolean): ElementNode | null {
    const list = this.topLevel().filter((e) => !e.hidden);
    for (let i = list.length - 1; i >= 0; i--) {
      const el = list[i]!;
      if (hit(el, x, y)) return el;
    }
    return null;
  }

  // ---------------------------------------------------------------- bullets, levels

  /** Bullets on or off for the selected text elements (every outline level). */
  setBullets(kind: 'none' | 'bullet' | 'numbered'): void {
    const els = this.textTargets().filter((e) => e.type === 'shape');
    const ops = els.map((el) => {
      const levels: LevelStyle[] = Array.from({ length: 9 }, (_, i) => ({ ...(el.levels?.[i] ?? {}) }));
      for (const level of levels) {
        level.bullet = kind === 'none' ? { type: 'none' } : kind === 'bullet' ? { type: 'char', char: '•' } : { type: 'autoNum', format: 'arabicPeriod' };
        if (kind !== 'none') level.para = { ...level.para, indentLeft: level.para?.indentLeft || 22, indentFirst: level.para?.indentFirst || -22 };
      }
      return { type: 'set' as const, id: el.id, patch: { levels } };
    });
    this.apply(batch(ops));
  }

  /** The elements text commands apply to: the one being edited, or every selected shape. */
  textTargets(): ElementNode[] {
    if (this.editing && !this.editing.story.startsWith('n:')) {
      const el = this.element(this.editing.owner);
      return el ? [el] : [];
    }
    return this.selectedElements().filter((e) => e.type === 'shape' || e.type === 'table');
  }

  /** Every cell story of a table element, in reading order. */
  cellStories(el: ElementNode): string[] {
    const data = el.type === 'table' ? this.p.text.tables.get(el.id) : undefined;
    if (!data) return [];
    const out: string[] = [];
    for (const row of data.rows) for (const col of data.cols) out.push(cellStoryId(el.id, row.id, col.id));
    return out.filter((id) => this.p.text.stories.has(id));
  }

  /** The stories a text command reaches in an element: a shape's text, or the cells of a table (the selected cells, else all). */
  textStories(el: ElementNode): string[] {
    if (el.type === 'shape') return this.p.text.stories.has(textStoryId(el.id)) ? [textStoryId(el.id)] : [];
    if (el.type !== 'table') return [];
    const data = this.p.text.tables.get(el.id);
    if (!data) return [];
    const range = this.cellRange?.table === el.id ? normalizeRange(this.cellRange) : { table: el.id, r1: 0, c1: 0, r2: data.rows.length - 1, c2: data.cols.length - 1 };
    const out: string[] = [];
    for (let r = range.r1; r <= range.r2; r++) {
      for (let c = range.c1; c <= range.c2; c++) {
        const story = cellStoryAt(this.p.text, el.id, r, c);
        if (story && !out.includes(story) && this.p.text.stories.has(story)) out.push(story);
      }
    }
    return out;
  }

  /** Raises or lowers the outline level of the selected paragraphs. */
  changeLevel(delta: 1 | -1): void {
    const sel = this.docSelection();
    if (sel) {
      const para = paragraphProps(this.p.text, sel.story, selectionRange(sel).from);
      const level = Math.max(0, Math.min(8, levelOfStyle(para.style) + delta));
      this.apply(textOp(formatParagraphs(this.p.text, sel, { style: levelStyleId(level) } as ParaPatch)));
      return;
    }
    // Whole elements: every paragraph.
    const ops: Op[] = [];
    for (const el of this.textTargets().filter((e) => e.type === 'shape')) {
      const story = this.p.text.stories.get(textStoryId(el.id));
      if (!story) continue;
      const whole: DocSelection = { story: textStoryId(el.id), anchor: 0, head: Math.max(0, story.length - 1) };
      const level = Math.max(0, Math.min(8, levelOfStyle(paragraphProps(this.p.text, whole.story, 0).style) + delta));
      ops.push(normalize({ type: 'text', op: formatParagraphs(this.p.text, whole, { style: levelStyleId(level) } as ParaPatch) }));
    }
    this.apply(batch(ops));
  }

  // ---------------------------------------------------------------- text editing

  /** The selection in the open text as a docs-engine selection. */
  docSelection(): DocSelection | null {
    const e = this.editing;
    return e ? { story: e.story, anchor: e.anchor, head: e.head } : null;
  }

  startEditing(owner: string, pos?: number): void {
    if (this.readOnly) return;
    const el = this.element(owner);
    if (el?.type === 'table') {
      this.startEditingCell(owner, 0, 0);
      return;
    }
    if (!el || el.type !== 'shape') return;
    const story = textStoryId(owner);
    const s = this.p.text.stories.get(story);
    if (!s) return;
    const at = Math.max(0, Math.min(pos ?? s.length - 1, s.length - 1));
    this.selected = [owner];
    this.editing = { owner, story, anchor: at, head: at };
    this.pending = null;
    this.goalX = null;
    this.changed();
  }

  startEditingNotes(): void {
    const slide = this.slideId;
    if (!slide || this.readOnly) return;
    const story = notesStoryId(slide);
    const s = this.p.text.stories.get(story);
    if (!s) return;
    this.editing = { owner: slide, story, anchor: s.length - 1, head: s.length - 1 };
    this.changed();
  }

  stopEditing(): void {
    if (!this.editing) return;
    this.editing = null;
    this.pending = null;
    this.changed();
  }

  setCaret(anchor: number, head = anchor): void {
    const e = this.editing;
    if (!e) return;
    const story = this.p.text.stories.get(e.story);
    if (!story) return;
    const max = story.length - 1;
    this.editing = { ...e, anchor: Math.max(0, Math.min(anchor, max)), head: Math.max(0, Math.min(head, max)) };
    this.pending = null;
    this.goalX = null;
    this.changed();
  }

  private applyText(edit: Edit, options: { typing?: boolean } = {}): void {
    const e = this.editing;
    if (!e) return;
    const sel = edit.selection;
    const ok = this.apply(edit, { ...options, after: { editing: { ...e, anchor: sel.anchor, head: sel.head } } });
    if (ok) {
      this.pending = null;
      this.goalX = null;
      if (options.typing) this.lastTyped = Date.now();
      // A cell's text can make its row taller: the table's frame follows.
      if (this.editingCell()) this.fitTable(e.owner);
    }
  }

  typeText(text: string): void {
    const sel = this.docSelection();
    if (!sel || !text) return;
    this.applyText(docInsertText(this.p.text, sel, text, this.pending), { typing: !text.includes('\n') });
  }

  enter(shift: boolean): void {
    const sel = this.docSelection();
    if (!sel) return;
    this.applyText(shift ? insertLineBreak(this.p.text, sel) : splitParagraph(this.p.text, sel));
  }

  backspace(word = false): void {
    const sel = this.docSelection();
    if (sel) this.applyText(docDeleteBackward(this.p.text, sel, word ? 'word' : 'char'), { typing: true });
  }

  deleteForward(word = false): void {
    const sel = this.docSelection();
    if (sel) this.applyText(docDeleteForward(this.p.text, sel, word ? 'word' : 'char'), { typing: true });
  }

  /** Moves the caret, or extends the selection. */
  moveCaret(move: 'left' | 'right' | 'up' | 'down' | 'lineStart' | 'lineEnd' | 'start' | 'end', options: { extend?: boolean; word?: boolean } = {}): void {
    const e = this.editing;
    if (!e) return;
    const story = this.p.text.stories.get(e.story);
    if (!story) return;
    const max = story.length - 1;
    let head = e.head;
    let goal: number | null = null;
    const collapsed = e.anchor === e.head;
    switch (move) {
      case 'left':
      case 'right': {
        const dir = move === 'left' ? -1 : 1;
        if (!options.extend && !collapsed) head = dir < 0 ? Math.min(e.anchor, e.head) : Math.max(e.anchor, e.head);
        else head = options.word ? nextWord(story, e.head, dir) : nextGrapheme(story, e.head, dir);
        break;
      }
      case 'start':
        head = 0;
        break;
      case 'end':
        head = max;
        break;
      case 'lineStart':
      case 'lineEnd':
      case 'up':
      case 'down': {
        const layout = this.editingLayout()?.layout ?? null;
        if (!layout) break;
        if (move === 'lineStart' || move === 'lineEnd') head = lineEdge(layout, e.head, move === 'lineStart' ? 'start' : 'end');
        else {
          const r = verticalMove(layout, e.head, move === 'up' ? -1 : 1, this.goalX, this.measurer);
          if (r) {
            head = r.pos;
            goal = r.x;
          }
        }
        break;
      }
    }
    head = Math.max(0, Math.min(head, max));
    this.editing = { ...e, head, anchor: options.extend ? e.anchor : head };
    this.pending = null;
    this.goalX = goal;
    this.changed();
  }

  selectAllText(): void {
    const e = this.editing;
    const story = e && this.p.text.stories.get(e.story);
    if (e && story) this.setCaret(0, story.length - 1);
  }

  selectWordAt(pos: number): void {
    const e = this.editing;
    const story = e && this.p.text.stories.get(e.story);
    if (!e || !story) return;
    const w = wordAt(story, pos);
    this.setCaret(w.from, w.to);
  }

  selectParagraphAt(pos: number): void {
    const e = this.editing;
    const story = e && this.p.text.stories.get(e.story);
    if (!e || !story) return;
    const para = paragraphAt(story, pos);
    this.setCaret(para.start, Math.max(para.start, para.end));
  }

  /** The plain text of the selected range of the open text. */
  selectedText(): string {
    const e = this.editing;
    const story = e && this.p.text.stories.get(e.story);
    if (!e || !story || e.anchor === e.head) return '';
    const { from, to } = selectionRange({ story: e.story, anchor: e.anchor, head: e.head });
    return story.text(from, to).replace(new RegExp(PARA, 'g'), '\n');
  }

  // ---------------------------------------------------------------- text formatting

  /** The direct text style at the caret, or of the first selected character. */
  textStyle(): TextStyle {
    const sel = this.docSelection();
    if (sel) return { ...styleForInsert(this.p.text, sel.story, selectionRange(sel).from), ...this.pending };
    const story = this.textTargets().flatMap((el) => this.textStories(el))[0];
    return story ? styleForInsert(this.p.text, story, 0) : {};
  }

  /** The size the text has at the caret (or of the first selected character): set on it, or the design's. */
  textSize(): number | undefined {
    const direct = this.textStyle().size;
    if (direct !== undefined) return direct;
    const el = this.textTargets()[0];
    if (!el) return undefined;
    const level = levelStyles(this.p, el)[levelOfStyle(this.paraProps().style)];
    return level?.text?.size ?? DEFAULT_TEXT_SIZE;
  }

  /** `#rrggbb` of a solid fill on the open page, its theme colour looked up; undefined for no fill and other fills. */
  fillHex(fill: Fill | undefined): string | undefined {
    if (fill?.type !== 'solid') return undefined;
    return resolveColor(fill.color, this.pageId ? colorContext(this.p, this.pageId) : undefined).hex;
  }

  paraProps() {
    const sel = this.docSelection();
    if (sel) return paragraphProps(this.p.text, sel.story, selectionRange(sel).from);
    const story = this.textTargets().flatMap((el) => this.textStories(el))[0];
    return story ? paragraphProps(this.p.text, story, 0) : {};
  }

  /** Formats the selected text; with only a caret it applies to what is typed next; with elements selected, to all their text. */
  formatText(patch: TextStylePatch): void {
    const sel = this.docSelection();
    if (sel) {
      if (isCollapsed(sel)) {
        const next: TextStyle = { ...this.pending };
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === undefined) delete (next as Record<string, unknown>)[k];
          else (next as Record<string, unknown>)[k] = v;
        }
        this.pending = next;
        this.changed();
        return;
      }
      this.apply({ type: 'text', op: docFormatText(sel, patch) });
      return;
    }
    const ops: Op[] = [];
    for (const id of this.textTargets().flatMap((el) => this.textStories(el))) {
      const story = this.p.text.stories.get(id);
      if (!story || story.length < 2) continue;
      ops.push(normalize({ type: 'text', op: docFormatText({ story: id, anchor: 0, head: story.length - 1 }, patch) }));
    }
    this.apply(batch(ops));
  }

  /** Toggles bold, italic, underline or strikethrough: off when all of it already has it. */
  toggleStyle(key: 'bold' | 'italic' | 'underline' | 'strike'): void {
    const on = !!this.textStyle()[key];
    this.formatText({ [key]: on ? null : true } as TextStylePatch);
  }

  alignText(align: 'left' | 'center' | 'right' | 'justify'): void {
    const sel = this.docSelection();
    if (sel) {
      this.apply(textOp(formatParagraphs(this.p.text, sel, { align } as ParaPatch)));
      return;
    }
    const ops: Op[] = [];
    for (const id of this.textTargets().flatMap((el) => this.textStories(el))) {
      const story = this.p.text.stories.get(id);
      if (!story) continue;
      ops.push(normalize({ type: 'text', op: formatParagraphs(this.p.text, { story: id, anchor: 0, head: Math.max(0, story.length - 1) }, { align } as ParaPatch) }));
    }
    this.apply(batch(ops));
  }

  /** Replaces a story's text by the smallest change (so two people editing notes merge by character). */
  replaceStoryText(story: string, next: string): void {
    const s = this.p.text.stories.get(story);
    if (!s) return;
    const old = s.text(0, Math.max(0, s.length - 1));
    const text = next.replace(/\r\n?|\n/g, PARA);
    if (old === text) return;
    let start = 0;
    while (start < old.length && start < text.length && old[start] === text[start]) start++;
    let endOld = old.length;
    let endNew = text.length;
    while (endOld > start && endNew > start && old[endOld - 1] === text[endNew - 1]) {
      endOld--;
      endNew--;
    }
    const ops: Op[] = [];
    if (endOld > start) ops.push({ type: 'text', op: { type: 'delete', story, from: start, to: endOld } });
    if (endNew > start) ops.push({ type: 'text', op: { type: 'insert', story, at: start, content: { text: text.slice(start, endNew) } } });
    this.apply(batch(ops), { typing: true });
  }

  /** The alternative text of the selected element (empty clears it). */
  setAlt(id: string, alt: string): void {
    if (!this.element(id)) return;
    this.apply({ type: 'set', id, patch: { alt: alt.trim() || null } });
  }

  setLink(url: string | null): void {
    const sel = this.docSelection();
    if (sel && !isCollapsed(sel)) {
      this.formatText({ link: url } as TextStylePatch);
      return;
    }
    for (const el of this.selectedElements()) this.apply({ type: 'set', id: el.id, patch: { link: url } });
  }

  // ---------------------------------------------------------------- theme

  /** Sets colours and fonts of the deck's theme (a theme gallery pick, the brand kit). */
  applyTheme(theme: { colors?: Record<string, string>; fonts?: { heading?: string; body?: string } }): void {
    const master = this.p.masters()[0];
    const node = master ? this.p.get(master.theme, 'theme') : this.p.themes()[0];
    if (!node) return;
    const patch: Record<string, unknown> = {};
    if (theme.colors) patch.colors = { ...node.colors, ...theme.colors };
    if (theme.fonts) patch.fonts = { ...node.fonts, ...theme.fonts };
    this.apply({ type: 'set', id: node.id, patch });
  }

  // ---------------------------------------------------------------- animations

  effects(slideId = this.slideId): EffectNode[] {
    return slideId ? this.p.effects(slideId) : [];
  }

  addEffect(effect: Omit<EffectNode, 'id' | 'kind' | 'slide' | 'order'>): string | null {
    const slide = this.slideId;
    if (!slide) return null;
    const list = this.p.effects(slide);
    const [order] = keysBetween(list.at(-1)?.order ?? null, null, 1);
    const node: EffectNode = { ...effect, id: newId(), kind: 'effect', slide, order: order! };
    this.apply({ type: 'create', nodes: [node] });
    return node.id;
  }

  setEffect(id: string, patch: Record<string, unknown>): void {
    this.apply({ type: 'set', id, patch });
  }

  removeEffect(id: string): void {
    this.apply({ type: 'delete', ids: [id] });
  }

  moveEffect(id: string, dir: 1 | -1): void {
    const slide = this.slideId;
    if (!slide) return;
    const list = this.p.effects(slide);
    const i = list.findIndex((e) => e.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    const without = list.filter((e) => e.id !== id);
    const [order] = keysBetween(without[j - 1]?.order ?? null, without[j]?.order ?? null, 1);
    this.apply({ type: 'set', id, patch: { order } });
  }

  // ---------------------------------------------------------------- comments

  /** Comment threads on the open slide. */
  comments(slideId = this.slideId): CommentNode[] {
    return slideId ? this.p.comments(slideId) : [];
  }

  /** Every thread of the deck, in slide order. */
  allComments(): CommentNode[] {
    return this.slides().flatMap((s) => this.p.comments(s.id));
  }

  /** The place of a new thread: on the selected element's corner, else the middle of the slide. */
  draftCommentSpot(): { target?: string; x: number; y: number } {
    const el = this.single;
    if (el) return { target: el.id, x: el.x + el.w, y: el.y };
    return { x: this.p.props.width / 2, y: this.p.props.height / 2 };
  }

  /** Records where a thread sits; what is said in it lives in the deck's record chat. */
  addComment(thread: string, spot = this.draftCommentSpot()): string | null {
    const slide = this.slideId;
    if (!slide) return null;
    const node: CommentNode = {
      id: newId(),
      kind: 'comment',
      slide,
      thread,
      x: spot.x,
      y: spot.y,
      ...(spot.target ? { target: spot.target } : {}),
      ...(this.options.userId ? { createdBy: this.options.userId } : {}),
    };
    this.apply({ type: 'create', nodes: [node] });
    return node.id;
  }

  setCommentResolved(id: string, resolved: boolean): void {
    this.apply({ type: 'set', id, patch: { resolved } });
  }

  deleteComment(id: string): void {
    this.apply({ type: 'delete', ids: [id] });
  }

  // ---------------------------------------------------------------- find and replace

  openFind(): void {
    this.find = this.find ?? { query: '', replace: '', matchCase: false, matches: [], index: 0 };
    this.changed();
  }

  closeFind(): void {
    this.find = null;
    this.changed();
  }

  setFind(patch: Partial<{ query: string; replace: string; matchCase: boolean }>): void {
    if (!this.find) return;
    const { query, matchCase } = this.find;
    this.find = { ...this.find, ...patch };
    const searched = this.find.query !== query || this.find.matchCase !== matchCase;
    if (searched) this.find.index = 0;
    this.refreshFind();
    // Another search shows its first place at once, so the next step goes to the second.
    const first = searched ? this.find.matches[0] : undefined;
    if (first) this.showMatch(first);
    else this.changed();
  }

  private refreshFind(): void {
    const f = this.find;
    if (!f) return;
    f.matches = f.query ? this.searchText(f.query, f.matchCase) : [];
    if (f.index >= f.matches.length) f.index = 0;
  }

  /** Every place a text occurs in element text and notes, in slide order. */
  searchText(query: string, matchCase: boolean): FindMatch[] {
    const needle = matchCase ? query : query.toLowerCase();
    const out: FindMatch[] = [];
    for (const slide of this.p.slides()) {
      const stories: { owner: string; story: string }[] = [
        ...this.p
          .paintOrder(slide.id)
          .filter((e) => e.type === 'shape' || e.type === 'table')
          .flatMap((e) => (e.type === 'shape' ? [textStoryId(e.id)] : this.cellStories(e)).map((story) => ({ owner: e.id, story }))),
        { owner: slide.id, story: notesStoryId(slide.id) },
      ];
      for (const { owner, story } of stories) {
        const s = this.p.text.stories.get(story);
        if (!s) continue;
        const hay0 = s.text(0, Math.max(0, s.length - 1));
        const hay = matchCase ? hay0 : hay0.toLowerCase();
        for (let at = hay.indexOf(needle); at >= 0 && needle; at = hay.indexOf(needle, at + needle.length)) {
          out.push({ owner, story, slide: slide.id, from: at, to: at + needle.length });
        }
      }
    }
    return out;
  }

  findStep(dir: 1 | -1): void {
    const f = this.find;
    if (!f || !f.matches.length) return;
    f.index = (f.index + dir + f.matches.length) % f.matches.length;
    this.showMatch(f.matches[f.index]!);
  }

  private showMatch(m: FindMatch): void {
    this.goToSlide(m.slide);
    this.editing = { owner: m.owner, story: m.story, anchor: m.from, head: m.to };
    this.selected = m.story.startsWith('n:') ? [] : [m.owner];
    this.changed();
  }

  replaceCurrent(): void {
    const f = this.find;
    const m = f?.matches[f.index];
    if (!f || !m) return;
    const index = f.index;
    if (!this.apply({ type: 'text', op: replaceRange(this.p.text, m.story, m.from, m.to, f.replace) })) {
      // Replaced by the same text: nothing changed, on to the next place.
      this.findStep(1);
      return;
    }
    // On to the next place, past the new text: that can hold the searched word itself ("the" in "they").
    const end = m.from + f.replace.length;
    let next = index;
    while (f.matches[next]?.story === m.story && f.matches[next]!.from >= m.from && f.matches[next]!.from < end) next++;
    f.index = next < f.matches.length ? next : 0;
    const match = f.matches[f.index];
    if (match) this.showMatch(match);
  }

  replaceAll(): number {
    const f = this.find;
    if (!f || !f.matches.length) return 0;
    const count = f.matches.length;
    // Later matches first, so earlier positions stay right.
    const ops = [...f.matches].reverse().map((m) => normalize({ type: 'text', op: replaceRange(this.p.text, m.story, m.from, m.to, f.replace) }));
    this.apply(batch(ops));
    return count;
  }

  // ---------------------------------------------------------------- tables

  /** A table's layout: the cells and where they are, cached until the deck changes. */
  tableGeometryOf(el: ElementNode): TableGeometry | null {
    const hit = this.tableCache.get(el.id);
    if (hit && hit.version === this.p.version) return hit.geometry;
    const geometry = tableGeometry(this.p, el, this.measurer);
    this.tableCache.set(el.id, { version: this.p.version, geometry });
    return geometry;
  }

  /** The cell being edited. */
  editingCell(): { table: string; row: number; col: number } | null {
    const e = this.editing;
    const ref = e && cellOfStory(this.p, e.story);
    return ref ? { table: ref.tableId, row: ref.row, col: ref.col } : null;
  }

  /** Opens a table cell for typing (the caret at `pos`, else the end of its text). */
  startEditingCell(tableId: string, row: number, col: number, pos?: number): void {
    if (this.readOnly) return;
    const el = this.element(tableId);
    if (el?.type !== 'table') return;
    const story = cellStoryAt(this.p.text, tableId, row, col);
    const s = story ? this.p.text.stories.get(story) : undefined;
    if (!story || !s) return;
    const at = Math.max(0, Math.min(pos ?? s.length - 1, s.length - 1));
    this.selected = [tableId];
    this.editing = { owner: tableId, story, anchor: at, head: at };
    this.cellRange = null;
    this.pending = null;
    this.goalX = null;
    this.changed();
  }

  /** Tab and Shift+Tab: the next or previous cell; past the last cell of the last row a row is added. */
  moveCell(dir: 1 | -1): void {
    const cell = this.editingCell();
    const el = cell && this.element(cell.table);
    const g = el && this.tableGeometryOf(el);
    if (!cell || !el || !g) return;
    const boxes = cellBoxes(g);
    const shown = cellShowingAt(g, cell.row, cell.col);
    const here = shown ? boxes.findIndex((b) => b.row === shown.row && b.col === shown.col) : -1;
    const next = here >= 0 ? boxes[here + dir] : undefined;
    if (next) {
      this.startEditingCell(cell.table, next.row, next.col);
      if (dir > 0) this.selectAllText();
      return;
    }
    if (dir > 0 && !this.readOnly) {
      const rows = this.p.text.tables.get(cell.table)?.rows.length ?? 0;
      if (this.insertTableRows(rows, 1)) this.startEditingCell(cell.table, rows, 0);
    }
  }

  /** The cells commands apply to: the selected range, the cell being edited, or the whole table when it is selected. */
  tableTarget(): { el: ElementNode; data: TableData; range: CellRange } | null {
    let id: string | undefined;
    if (this.cellRange) id = this.cellRange.table;
    else if (this.editing) id = this.editingCell()?.table;
    else id = this.single?.type === 'table' ? this.single.id : undefined;
    const el = id ? this.element(id) : undefined;
    const data = id ? this.p.text.tables.get(id) : undefined;
    if (!el || el.type !== 'table' || !data || !id) return null;
    let range: CellRange;
    if (this.cellRange) range = normalizeRange(this.cellRange);
    else {
      const cell = this.editingCell();
      range = cell ? { table: id, r1: cell.row, c1: cell.col, r2: cell.row, c2: cell.col } : { table: id, r1: 0, c1: 0, r2: data.rows.length - 1, c2: data.cols.length - 1 };
    }
    return { el, data, range };
  }

  /** Selects a rectangle of cells of a table (null clears it). */
  setCellRange(range: CellRange | null): void {
    this.cellRange = range;
    if (range) {
      this.selected = [range.table];
      this.editing = null;
    }
    this.changed();
  }

  /** The table element grows or shrinks to what its table takes up (rows grow with their text). Joined into the edit before it. */
  fitTable(id: string): void {
    const el = this.element(id);
    const g = el && this.tableGeometryOf(el);
    if (!el || !g) return;
    const w = Math.round(g.width * 100) / 100;
    const h = Math.round(g.height * 100) / 100;
    if (Math.abs(el.w - w) < 0.5 && Math.abs(el.h - h) < 0.5) return;
    this.apply({ type: 'set', id, patch: { w, h } }, { join: true });
  }

  /** Drags the edge after column `col` by `delta` points (the next column gives or takes; the last one resizes the table). */
  resizeTableColumn(id: string, col: number, delta: number, options: { join?: boolean } = {}): void {
    if (this.element(id)?.type !== 'table') return;
    if (this.apply(textOp(resizeColumn(this.p.text, id, col, delta)), options)) this.fitTable(id);
  }

  /** Inserts rows: `at` is the index of the first new row (0 = above the first). */
  insertTableRows(at: number, count = 1): boolean {
    const t = this.tableTarget();
    if (!t) return false;
    const done = this.apply(textOp(insertRows(this.p.text, t.el.id, at, count)));
    if (done) this.fitTable(t.el.id);
    return done;
  }

  insertTableRow(where: 'above' | 'below'): void {
    const t = this.tableTarget();
    if (t) this.insertTableRows(where === 'above' ? t.range.r1 : t.range.r2 + 1, 1);
  }

  insertTableCol(where: 'left' | 'right'): void {
    const t = this.tableTarget();
    if (!t) return;
    const at = where === 'left' ? t.range.c1 : t.range.c2 + 1;
    if (this.apply(textOp(insertCols(this.p.text, t.el.id, at, 1)))) this.fitTable(t.el.id);
  }

  /** Deletes the rows or columns the target covers; all of them delete the table. */
  deleteTableDims(axis: 'row' | 'col'): void {
    const t = this.tableTarget();
    if (!t) return;
    const from = axis === 'row' ? t.range.r1 : t.range.c1;
    const to = axis === 'row' ? t.range.r2 : t.range.c2;
    const count = to - from + 1;
    const total = axis === 'row' ? t.data.rows.length : t.data.cols.length;
    if (count >= total) {
      this.selected = [t.el.id];
      this.cellRange = null;
      this.deleteSelected();
      return;
    }
    const nearby = Math.min(from, total - count - 1);
    const done = this.apply(textOp(deleteDims(this.p.text, t.el.id, axis, from, count)), { after: { editing: null } });
    if (!done) return;
    this.cellRange = null;
    this.fitTable(t.el.id);
    this.startEditingCell(t.el.id, axis === 'row' ? nearby : 0, axis === 'col' ? nearby : 0);
  }

  mergeTableCells(): void {
    const t = this.tableTarget();
    if (!t) return;
    const { r1, c1, r2, c2 } = t.range;
    if (this.apply(textOp(mergeCells(this.p.text, t.el.id, r1, c1, r2, c2)))) {
      this.fitTable(t.el.id);
      this.startEditingCell(t.el.id, r1, c1);
    }
  }

  splitTableCell(): void {
    const t = this.tableTarget();
    if (!t) return;
    if (this.apply(textOp(unmergeCell(this.p.text, t.el.id, t.range.r1, t.range.c1)))) this.fitTable(t.el.id);
  }

  /** Whether the target is a merged cell (it can be split). */
  canSplitCell(): boolean {
    const t = this.tableTarget();
    if (!t) return false;
    const p = firstCellProps(t.data, t.range);
    return (p.rowSpan ?? 1) > 1 || (p.colSpan ?? 1) > 1;
  }

  /** Whether the target covers several cells (they can be merged). */
  canMergeCells(): boolean {
    const t = this.tableTarget();
    return !!t && (t.range.r1 !== t.range.r2 || t.range.c1 !== t.range.c2);
  }

  /** Fill, vertical alignment, borders and padding of the target cells; null clears a property. */
  formatTableCells(patch: Patch<Omit<CellProps, 'rowSpan' | 'colSpan'>>): void {
    const t = this.tableTarget();
    if (!t) return;
    const { r1, c1, r2, c2 } = t.range;
    this.apply(textOp(formatCells(this.p.text, t.el.id, r1, c1, r2, c2, patch)));
  }

  /** Borders of the target cells: every side, or only the table's (the range's) outer edge. A width of 0 takes them off. */
  setTableBorders(mode: 'all' | 'outer', line: { width: number; color: string }): void {
    const t = this.tableTarget();
    if (!t) return;
    const { r1, c1, r2, c2 } = t.range;
    const id = t.el.id;
    const doc = this.p.text;
    if (mode === 'all') {
      this.apply(textOp(formatCells(doc, id, r1, c1, r2, c2, { borders: { top: line, bottom: line, left: line, right: line } } as Patch<Omit<CellProps, 'rowSpan' | 'colSpan'>>)));
      return;
    }
    const side = (key: 'top' | 'bottom' | 'left' | 'right', a: number, b: number, c: number, d: number) => textOp(formatCells(doc, id, a, b, c, d, { borders: { [key]: line } } as Patch<Omit<CellProps, 'rowSpan' | 'colSpan'>>));
    this.apply(batch([side('top', r1, c1, r1, c2), side('bottom', r2, c1, r2, c2), side('left', r1, c1, r2, c1), side('right', r1, c2, r2, c2)]));
  }

  /** The first row is a header (its own look) or not. */
  setTableHeader(on: boolean): void {
    const t = this.tableTarget();
    if (t) this.apply(textOp(setHeaderRows(this.p.text, t.el.id, on ? 1 : 0)));
  }

  /** Empties the target cells (Delete over selected cells). */
  clearTableCells(): void {
    const t = this.tableTarget();
    if (!t) return;
    const { r1, c1, r2, c2 } = t.range;
    this.apply(textOp(clearCells(this.p.text, t.el.id, r1, c1, r2, c2)));
  }

  // ---------------------------------------------------------------- charts

  /** Puts a chart of a type, with sample data, on the open slide and selects it. */
  insertChart(type: ChartType, labels: { category: string; series: string; title?: string }): string | null {
    const [id] = this.insert([newChart(type, { width: this.p.props.width, height: this.p.props.height }, labels)]);
    return id ?? null;
  }

  /** The chart of the selected element, if it is one. */
  selectedChart(): { el: ElementNode; value: ChartValue } | null {
    const el = this.single;
    if (el?.type !== 'chart' || !chartOf(el.chart)) return null;
    return { el, value: el.chart as ChartValue };
  }

  /** Writes a table back as the chart's data (the chart follows). */
  setChartTable(id: string, rows: readonly (readonly ChartCell[])[]): void {
    const el = this.element(id);
    if (el?.type !== 'chart' || !chartOf(el.chart)) return;
    this.apply({ type: 'set', id, patch: { chart: setChartData(el.chart as ChartValue, rows) } });
  }

  /** Changes a chart's type, titles, legend or stacking. */
  setChartLook(id: string, patch: ChartPatch): void {
    const el = this.element(id);
    if (el?.type !== 'chart' || !chartOf(el.chart)) return;
    const next = setChartOptions(el.chart as ChartValue, patch);
    if (next !== el.chart) this.apply({ type: 'set', id, patch: { chart: next } }, { typing: 'title' in patch || 'xTitle' in patch || 'yTitle' in patch });
  }

  // ---------------------------------------------------------------- pictures

  /** Crop mode on or off for a picture: its handles cut the picture instead of resizing it. */
  setCropping(id: string | null): void {
    if (id !== null && this.element(id)?.type !== 'picture') return;
    this.cropping = id;
    if (id) this.select([id]);
    this.changed();
  }

  /** A picture's box and crop together (a crop handle drag; `join` keeps one undo step). */
  setCrop(id: string, box: CropBox, options: { join?: boolean } = {}): void {
    if (this.element(id)?.type !== 'picture') return;
    const empty = box.crop.l === 0 && box.crop.t === 0 && box.crop.r === 0 && box.crop.b === 0;
    this.apply({ type: 'set', id, patch: { x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h), crop: empty ? null : box.crop } }, options);
  }

  /** Shows the whole picture again. */
  resetCrop(id: string): void {
    const el = this.element(id);
    if (el?.type !== 'picture' || !el.crop) return;
    this.setCrop(id, uncropBox({ x: el.x, y: el.y, w: el.w, h: el.h, crop: el.crop ?? { ...NO_CROP } }));
  }

  /** Another image in the same place (the box, crop, border and alt text stay). */
  replacePicture(id: string, src: string): void {
    if (this.element(id)?.type !== 'picture') return;
    this.apply({ type: 'set', id, patch: { src } });
  }

  // ---------------------------------------------------------------- slide master

  private designNode(id: string): { kind: 'layout' | 'master' } | undefined {
    const node = this.p.nodes.get(id);
    return node && (node.kind === 'layout' || node.kind === 'master') ? { kind: node.kind } : undefined;
  }

  /** Opens the master view on the open slide's layout (or the one given). */
  openMaster(designId?: string): void {
    const slide = this.slide;
    const layout = designId ?? (slide ? this.p.effectiveLayout(slide)?.id : undefined) ?? this.p.masters()[0]?.id;
    if (!layout || !this.designNode(layout)) return;
    this.masterMode = true;
    this.designId = layout;
    this.selected = [];
    this.editing = null;
    this.cellRange = null;
    this.cropping = null;
    this.pending = null;
    this.changed();
  }

  /** Back to the slides. */
  closeMaster(notify = true): void {
    if (!this.masterMode) return;
    this.masterMode = false;
    this.designId = null;
    this.selected = [];
    this.editing = null;
    this.cellRange = null;
    this.cropping = null;
    this.pending = null;
    if (notify) this.changed();
  }

  goToDesign(id: string): void {
    if (!this.designNode(id)) return;
    this.masterMode = true;
    if (id !== this.designId) {
      this.designId = id;
      this.selected = [];
      this.editing = null;
      this.cellRange = null;
      this.cropping = null;
    }
    this.changed();
  }

  /** The master the open layout or master belongs to. */
  openMasterNode() {
    return masterOf(this.p, this.designId);
  }

  addLayout(): string | null {
    const master = this.openMasterNode();
    const made = master ? addLayout(this.p, master.id) : null;
    if (!made) return null;
    if (this.apply(made.op)) {
      this.goToDesign(made.layout);
      return made.layout;
    }
    return null;
  }

  duplicateLayout(id: string, name?: string): string | null {
    const made = duplicateLayout(this.p, id, name);
    if (!made) return null;
    if (this.apply(made.op)) {
      this.goToDesign(made.layout);
      return made.layout;
    }
    return null;
  }

  renameLayout(id: string, name: string): void {
    this.apply(renameLayout(this.p, id, name));
  }

  /** Deletes a layout; its slides move to another one. A master keeps at least one layout. */
  deleteLayout(id: string): boolean {
    const made = deleteLayout(this.p, id);
    if (!made) return false;
    const wasOpen = this.designId === id;
    const done = this.apply(made.op);
    if (done && wasOpen) this.goToDesign(made.replacement);
    return done;
  }

  /** Background of the open layout or master (null: from the master, or white). */
  /** A placeholder of `type` on the layout or master open in the master view. */
  insertPlaceholder(type: PlaceholderType): string | null {
    if (!this.masterMode || !this.designId || this.readOnly) return null;
    const taken = this.p.elements(this.designId).flatMap((el) => (el.placeholder ? [el.placeholder] : []));
    const w = this.p.props.width;
    const h = this.p.props.height;
    const [id] = this.insert([newPlaceholder(type, centered({ width: w, height: h }, Math.min(w - 160, 640), type === 'title' || type === 'ctrTitle' ? 80 : 240), taken)], { edit: false });
    return id ?? null;
  }

  /** Properties of the layout open in the master view (layouts only: whether the master's shapes show). */
  setDesignProps(patch: { showMaster?: boolean }): void {
    if (this.masterMode && this.designId) this.apply({ type: 'set', id: this.designId, patch });
  }

  setDesignBackground(fill: Fill | null): void {
    if (this.masterMode && this.designId) this.apply({ type: 'set', id: this.designId, patch: { background: fill } });
  }

  /** Opens a panel without toggling it shut when it is already open. */
  showPanel(panel: Exclude<RightPanel, null>): void {
    if (this.panel === panel) return;
    this.panel = panel;
    this.changed();
  }

  // ---------------------------------------------------------------- view

  setZoom(zoom: number | 'fit'): void {
    this.zoom = zoom === 'fit' ? 'fit' : Math.max(0.1, Math.min(4, zoom));
    this.changed();
  }

  setPanel(panel: RightPanel): void {
    this.panel = this.panel === panel ? null : panel;
    this.changed();
  }

  closePanel(): void {
    if (this.panel) this.setPanel(null);
  }

  openDialog(dialog: Dialog): void {
    this.dialog = dialog;
    this.changed();
  }

  toggle(key: 'showNotes' | 'showGrid' | 'showGuides' | 'snap'): void {
    this[key] = !this[key];
    this.changed();
  }

  /** Where the caret and selection of the open text are, in the element's own frame. */
  caretGeometry(): { caret: Rect | null; selection: Rect[] } | null {
    const e = this.editing;
    if (!e || e.story.startsWith('n:')) return null;
    const at = this.editingLayout();
    if (!at) return null;
    const { from, to } = selectionRange({ story: e.story, anchor: e.anchor, head: e.head });
    const move = (r: Rect): Rect => ({ ...r, x: r.x + at.origin.x, y: r.y + at.origin.y });
    const caret = caretRect(at.layout, e.head, this.measurer);
    return { caret: caret ? move(caret) : null, selection: selectionRects(at.layout, from, to, this.measurer).map(move) };
  }

  /** The laid-out text being edited, with where it starts in the element's frame: a shape's text, or a table cell's. */
  editingLayout(): { layout: TextBoxLayout; origin: { x: number; y: number } } | null {
    const e = this.editing;
    if (!e || e.story.startsWith('n:')) return null;
    const el = this.element(e.owner);
    if (!el) return null;
    if (el.type === 'table') {
      const g = this.tableGeometryOf(el);
      const ref = cellOfStory(this.p, e.story);
      const box = g && ref ? cellShowingAt(g, ref.row, ref.col) : null;
      return g && box ? { layout: cellTextLayout(g, box), origin: { x: box.x, y: box.y } } : null;
    }
    const layout = e.story.startsWith('t:') ? this.textLayout(el) : null;
    return layout ? { layout, origin: { x: 0, y: 0 } } : null;
  }

  /** The element's text as plain text, for the screen-reader outline. */
  elementText(el: ElementNode): string {
    return this.storyText(textStoryId(el.id));
  }

  /** Recently typed: shown to others as "typing". */
  get typing(): boolean {
    return Date.now() - this.lastTyped < 1500;
  }
}

/** The narrowest column and lowest row resizing a table leaves, in points. */
const MIN_TABLE_DIM = 6;

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Moves a text selection over someone else's edit of the same story. */
export function mapEditing(e: TextEditing, op: Op): TextEditing {
  const map = (pos: number, o: Op): number => {
    if (o.type === 'batch') return o.ops.reduce((p, x) => map(p, x), pos);
    if (o.type !== 'text') return pos;
    const t = o.op;
    if (!('story' in t) || t.story !== e.story) return pos;
    if (t.type === 'insert') return t.at <= pos ? pos + t.content.text.length : pos;
    if (t.type === 'delete') {
      if (pos <= t.from) return pos;
      return pos >= t.to ? pos - (t.to - t.from) : t.from;
    }
    return pos;
  };
  return { ...e, anchor: map(e.anchor, op), head: map(e.head, op) };
}
