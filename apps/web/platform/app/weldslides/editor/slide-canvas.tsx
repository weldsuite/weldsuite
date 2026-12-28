import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { countClick, newClickTracker } from './model/click-count';
import { positionAt, type ElementNode } from '@weldsuite/slides-engine';
import { SlideView } from '@weldsuite/slides-renderer';
import { ContextMenu, ContextMenuTrigger } from '@weldsuite/ui/components/context-menu';
import { useI18n } from '@/lib/i18n/provider';
import { useResolveSrc } from './editor-env';
import {
  HANDLES,
  HANDLE_AT,
  angleFrom,
  center,
  hitsBox,
  normalizeBox,
  outerBox,
  resizeBox,
  rotatePoint,
  scaleBoxes,
  snapBox,
  touchesMarquee,
  type Box,
  type BoxLike,
  type Guide,
  type Handle,
  type PlacedBox,
} from './model/geometry';
import { copySelection, copySlides, CLIP_TYPE, parseClip, parseSlides, pasteCopied, pasteIntoText, pasteText, rememberClip } from './model/clipboard';
import { CanvasContextMenu, type CanvasMenuActions } from './context-menu';
import { cropByHandle, keepInPlace, panCrop, fullSize, NO_CROP, type CropBox } from './model/crop';
import { cellAtPoint, cellBoxes, cellTextLayout, normalizeRange } from './model/table-edit';
import { SLIDE_LIST } from './filmstrip';
import { usePageDisplay } from './use-page-display';
import { handleKey, type KeyHooks } from './model/keyboard';
import type { SlidesController } from './model/slides-controller';

/** Room kept around the slide when it fits the window, in CSS pixels. */
const PAD = 32;
/** A pointer must move this far (screen pixels) before a click becomes a drag. */
const DRAG_SLOP = 3;
/** Snap distance, in screen pixels. */
const SNAP_PX = 6;
/** Grid spacing, in points. */
const GRID = 48;
const HANDLE_CURSOR: Record<Handle, string> = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

type Gesture =
  | { kind: 'move'; x: number; y: number; ids: string[]; box: Box; others: Box[]; applied: { dx: number; dy: number }; moved: boolean }
  | { kind: 'resize'; handle: Handle; x: number; y: number; single: ElementNode | null; starts: PlacedBox[]; union: BoxLike; moved: boolean }
  | { kind: 'rotate'; id: string; box: BoxLike; moved: boolean }
  | { kind: 'marquee'; x: number; y: number; add: boolean; base: string[] }
  | { kind: 'text'; owner: string; anchor: number }
  | { kind: 'cell'; table: string; row: number; col: number; anchor: number }
  | { kind: 'column'; table: string; col: number; x: number; applied: number; moved: boolean }
  | { kind: 'crop'; id: string; handle: Handle | null; x: number; y: number; start: CropBox; rotation: number; moved: boolean };

/** Drawn over the slide while a gesture is on. */
interface Transient {
  guides: Guide[];
  marquee: Box | null;
}

type GestureOf<K extends Gesture['kind']> = Extract<Gesture, { kind: K }>;

type Point = { x: number; y: number };

/** Where and how the pointer is during a drag, in slide units. */
interface Drag {
  p: Point;
  shift: boolean;
  alt: boolean;
}

/** A press on the slide, with the handle it is on and how many clicks it counts. */
interface Press extends Drag {
  target: Element;
  handle: string | null;
  detail: number;
}

const NONE: Transient = { guides: [], marquee: null };

/**
 * Whether a pointer event is the slide's to handle: menus and pickers opened
 * from the slide are portals outside the frame, but React still bubbles their
 * events through it.
 */
const fromSlide = (e: React.PointerEvent<HTMLElement>) => e.currentTarget.contains(e.target as Node);

/** A clipboard event of React or of the document. */
type ClipboardLike = Pick<ClipboardEvent, 'preventDefault'> & { clipboardData: DataTransfer | null };

/**
 * The open slide, big: the slide's own rendering with the editing layer on
 * top (selection frames and handles, smart guides, the grid, the caret and
 * selected text, other people's selections), and the text input that takes
 * what is typed. Everything the
 * person does goes through the controller.
 */
export function SlideCanvas({ controller: ctl, keyHooks, onFiles, menuActions }: { controller: SlidesController; keyHooks: KeyHooks; onFiles: (files: File[]) => void; menuActions: CanvasMenuActions }) {
  useSyncExternalStore(ctl.subscribe, ctl.getVersion);
  const scroller = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 500 });

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Ctrl + wheel zooms (a listener of its own: React's wheel handler cannot cancel the page zoom).
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const fit = Math.max(0.05, Math.min((el.clientWidth - PAD * 2) / ctl.p.props.width, (el.clientHeight - PAD * 2) / ctl.p.props.height));
      const current = ctl.zoom === 'fit' ? fit : ctl.zoom;
      ctl.setZoom(Math.round(current * (e.deltaY < 0 ? 1.1 : 1 / 1.1) * 100) / 100);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ctl]);

  const pageId = ctl.pageId;
  const W = ctl.p.props.width;
  const H = ctl.p.props.height;
  const fit = Math.max(0.05, Math.min((size.w - PAD * 2) / W, (size.h - PAD * 2) / H));
  const scale = ctl.zoom === 'fit' ? fit : ctl.zoom;
  // Zooming in or out from "fit" (the toolbar's − and +) starts here; nothing renders from it.
  useLayoutEffect(() => {
    ctl.fitScale = fit;
  }, [ctl, fit]);

  // A press beside the slide lets go of what is selected, and keeps the keyboard with the slide.
  const onBesidePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    e.preventDefault();
    ctl.clearSelection();
    ctl.returnFocus();
  };

  return (
    <div ref={scroller} className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-muted/60" data-slot="slide-scroller">
      <div className="flex min-h-full min-w-full items-center justify-center" onPointerDown={onBesidePointerDown} style={{ padding: PAD, width: Math.max(size.w, W * scale + PAD * 2), height: Math.max(size.h, H * scale + PAD * 2) }}>
        {pageId && <CanvasSlide controller={ctl} slideId={pageId} scale={scale} keyHooks={keyHooks} onFiles={onFiles} menuActions={menuActions} />}
      </div>
    </div>
  );
}

function CanvasSlide({ controller: ctl, slideId, scale, keyHooks, onFiles, menuActions }: { controller: SlidesController; slideId: string; scale: number; keyHooks: KeyHooks; onFiles: (files: File[]) => void; menuActions: CanvasMenuActions }) {
  const { t, format } = useI18n();
  const tc = t.weldslides.canvas;
  const resolveSrc = useResolveSrc();
  const frame = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const clicks = useRef(newClickTracker());
  const composing = useRef(false);
  const pasted = useRef({ json: '', times: 0 });
  const [transient, setTransient] = useState<Transient>(NONE);
  const [announce, setAnnounce] = useState('');
  const W = ctl.p.props.width;
  const H = ctl.p.props.height;

  const prompt = useCallback((placeholder: { type: string }) => (tc.prompts as Record<string, string>)[placeholder.type] ?? null, [tc]);
  const display = usePageDisplay(ctl.p, slideId, ctl.masterMode, ctl.version, { prompt });

  useEffect(() => {
    ctl.setFocusTarget(() => input.current?.focus({ preventScroll: true }));
    return () => ctl.setFocusTarget(null);
  }, [ctl]);

  // What a screen reader hears when the selection changes.
  const selectedKey = ctl.selected.join(',');
  useEffect(() => {
    const els = ctl.selectedElements();
    if (!els.length) {
      setAnnounce('');
      return;
    }
    const name = (el: ElementNode) => {
      const label = el.alt || el.name || (tc.elementTypes as Record<string, string>)[el.type] || el.type;
      const text = el.type === 'shape' ? ctl.elementText(el).trim().slice(0, 80) : '';
      return text ? `${label}: ${text}` : label;
    };
    setAnnounce(els.length === 1 ? format(tc.selectedOne, { name: name(els[0]!) }) : format(tc.selectedMany, { count: els.length }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, ctl, slideId]);

  const toSlide = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const rect = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale };
  };

  /** A point in an element's own frame (before its rotation), for text hit testing. */
  const textPosAt = (el: ElementNode, x: number, y: number): number | null => {
    const layout = ctl.textLayout(el);
    if (!layout) return null;
    const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
    const [lx, ly] = rotatePoint(x, y, cx, cy, -(el.rotation ?? 0));
    const measurer = ctl.measurer;
    return positionAt(layout, lx - el.x, ly - el.y, (text, run) => measurer.measure(text, run.style.font) + (run.style.spacing ?? 0) * text.length);
  };

  const topLevel = () => ctl.topLevel().filter((el) => !el.hidden);

  const startMove = (p: { x: number; y: number }): void => {
    const ids = ctl.selected.filter((id) => !ctl.element(id)?.locked);
    if (!ids.length) return;
    const boxes = ids.map((id) => outerBox(ctl.element(id)!));
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const box = { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
    const others = topLevel().filter((el) => !ids.includes(el.id)).map(outerBox);
    gesture.current = { kind: 'move', x: p.x, y: p.y, ids, box, others, applied: { dx: 0, dy: 0 }, moved: false };
  };

  /** The crop gesture's start: the picture's box and crop, and its frame's turn. */
  const startCrop = (el: ElementNode, handle: Handle | null, p: { x: number; y: number }): void => {
    gesture.current = { kind: 'crop', id: el.id, handle, x: p.x, y: p.y, start: { x: el.x, y: el.y, w: el.w, h: el.h, crop: el.crop ?? { ...NO_CROP } }, rotation: el.rotation ?? 0, moved: false };
  };

  /** Where the pointer is in a table cell: the cell and the caret position in its text. */
  const cellAt = (el: ElementNode, p: { x: number; y: number }) => {
    const g = ctl.tableGeometryOf(el);
    const box = g && cellAtPoint(g, p.x - el.x, p.y - el.y);
    if (!g || !box) return null;
    const m = ctl.measurer;
    const pos = positionAt(cellTextLayout(g, box), p.x - el.x - box.x, p.y - el.y - box.y, (text, run) => m.measure(text, run.style.font) + (run.style.spacing ?? 0) * text.length) ?? 0;
    return { box, pos };
  };

  /** One click places the caret, two select the word, three the paragraph. */
  const selectByClicks = (detail: number, pos: number): void => {
    if (detail >= 3) ctl.selectParagraphAt(pos);
    else if (detail === 2) ctl.selectWordAt(pos);
  };

  // What a press can start. Each returns whether it took the press.

  /** The edge of a table's column. */
  const pressColumnEdge = ({ target, p }: Press): boolean => {
    const edge = target.closest('[data-coledge]');
    if (!edge || ctl.readOnly || ctl.single?.type !== 'table') return false;
    gesture.current = { kind: 'column', table: ctl.single.id, col: Number(edge.getAttribute('data-coledge')), x: p.x, applied: 0, moved: false };
    return true;
  };

  /** Crop mode: the handles cut the picture, a drag inside moves the image under the frame. */
  const pressCrop = ({ handle, p }: Press): boolean => {
    const cropEl = ctl.cropping ? ctl.element(ctl.cropping) : undefined;
    if (!cropEl || ctl.readOnly) return false;
    if (handle) {
      if (handle === 'rotate' || handle === 'move') return false;
      startCrop(cropEl, handle as Handle, p);
      return true;
    }
    if (hitsBox(cropEl, p.x, p.y, 0)) {
      startCrop(cropEl, null, p);
      return true;
    }
    ctl.setCropping(null);
    return false;
  };

  const startResize = (els: ElementNode[], handle: Handle, p: Point): void => {
    const single = els.length === 1 ? els[0]! : null;
    const union = single ? { x: single.x, y: single.y, w: single.w, h: single.h, rotation: single.rotation } : (ctl.selectionBox() as BoxLike);
    // What is in a group is resized with it.
    const starts = ctl.boxesOf(els.map((el) => el.id)).filter((b) => b.id !== single?.id);
    gesture.current = { kind: 'resize', handle, x: p.x, y: p.y, single, starts, union, moved: false };
  };

  /** A handle of the selection: move, turn or resize. */
  const pressHandle = ({ handle, p }: Press): boolean => {
    if (!handle || ctl.readOnly) return false;
    if (handle === 'move') {
      startMove(p);
      return true;
    }
    const els = ctl.selectedElements();
    if (handle === 'rotate') {
      if (els.length !== 1) return false;
      const el = els[0]!;
      gesture.current = { kind: 'rotate', id: el.id, box: el, moved: false };
      return true;
    }
    if (!els.length) return false;
    startResize(els, handle as Handle, p);
    return true;
  };

  /** Inside the text being edited: place the caret. */
  const pressText = (hit: ElementNode, { p, detail, shift }: Press): boolean => {
    if (hit.type === 'table' || !ctl.editing || hit.id !== ctl.editing.owner) return false;
    const pos = textPosAt(hit, p.x, p.y);
    if (pos === null) return true;
    const { anchor } = ctl.editing;
    if (detail >= 2) selectByClicks(detail, pos);
    else if (shift) ctl.setCaret(anchor, pos);
    else ctl.setCaret(pos);
    gesture.current = { kind: 'text', owner: hit.id, anchor: shift ? (ctl.editing?.anchor ?? anchor) : pos };
    return true;
  };

  /** The cell a Shift press in `table` extends from: a selected range's first cell, or the one being edited. */
  const cellAnchor = (table: string): { row: number; col: number } | null => {
    const range = ctl.cellRange;
    if (range?.table === table) return { row: range.r1, col: range.c1 };
    const current = ctl.editingCell();
    return current?.table === table ? current : null;
  };

  /** A table cell: the caret goes there; dragging over other cells selects a range. */
  const pressCell = (hit: ElementNode, { p, detail, shift, alt }: Press): boolean => {
    if (hit.type !== 'table' || ctl.readOnly || alt) return false;
    const at = cellAt(hit, p);
    if (!at) return false;
    const { row, col } = at.box;
    const anchor = shift ? cellAnchor(hit.id) : null;
    if (anchor) {
      ctl.setCellRange({ table: hit.id, r1: anchor.row, c1: anchor.col, r2: row, c2: col });
      gesture.current = { kind: 'cell', table: hit.id, row: anchor.row, col: anchor.col, anchor: at.pos };
      return true;
    }
    ctl.startEditingCell(hit.id, row, col, at.pos);
    selectByClicks(detail, at.pos);
    gesture.current = { kind: 'cell', table: hit.id, row, col, anchor: at.pos };
    return true;
  };

  /** Double click: a shape's text is edited, with the word under the pointer selected; a chart opens its data. */
  const openElement = (hit: ElementNode, p: Point): boolean => {
    if (hit.type === 'shape') {
      const pos = textPosAt(hit, p.x, p.y);
      ctl.startEditing(hit.id, pos ?? undefined);
      if (pos !== null) ctl.selectWordAt(pos);
    } else if (hit.type === 'chart') ctl.openDialog('chartData');
    else return false;
    gesture.current = null;
    return true;
  };

  /** An element: it is selected, and dragged from here. */
  const pressElement = (hit: ElementNode, { p, detail, shift }: Press): void => {
    if (ctl.editing) ctl.stopEditing();
    if (shift) ctl.toggleSelect(hit.id);
    else if (!ctl.selected.includes(hit.id)) ctl.select([hit.id]);
    if (ctl.readOnly) return;
    if (detail === 2 && openElement(hit, p)) return;
    if (!hit.locked && ctl.selected.includes(hit.id)) startMove(p);
  };

  /** Empty space: a marquee, which replaces the selection unless Shift is held. */
  const pressEmpty = ({ p, shift }: Press): void => {
    if (ctl.editing) ctl.stopEditing();
    const base = shift ? [...ctl.selected] : [];
    if (!shift) ctl.clearSelection();
    gesture.current = { kind: 'marquee', x: p.x, y: p.y, add: shift, base };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const detail = countClick(clicks.current, e.timeStamp, e.clientX, e.clientY);
    // The text input keeps focus, so typing goes on after a click.
    e.preventDefault();
    input.current?.focus({ preventScroll: true });
    const p = toSlide(e);
    const target = e.target as Element;
    const handle = target.closest('[data-handle]')?.getAttribute('data-handle') ?? null;
    frame.current?.setPointerCapture(e.pointerId);

    const press: Press = { target, handle, p, detail, shift: e.shiftKey, alt: e.altKey };
    if (pressColumnEdge(press) || pressCrop(press) || pressHandle(press)) return;
    const hit = ctl.elementAt(p.x, p.y, (el, x, y) => hitsBox(el, x, y, el.type === 'connector' ? 6 / scale : 0));
    if (!hit) pressEmpty(press);
    else if (!pressText(hit, press) && !pressCell(hit, press)) pressElement(hit, press);
  };

  /** Whether a drag has gone far enough to be one, rather than a click. */
  const isDrag = (g: { x: number; y: number; moved: boolean }, p: Point): boolean => g.moved || Math.hypot(p.x - g.x, p.y - g.y) * scale >= DRAG_SLOP;

  const dragMove = (g: GestureOf<'move'>, { p, shift, alt }: Drag): void => {
    if (!isDrag(g, p)) return;
    let dx = p.x - g.x;
    let dy = p.y - g.y;
    g.moved = true;
    if (shift) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    let guides: Guide[] = [];
    if (ctl.snap && !alt) {
      const snapped = snapBox({ ...g.box, x: g.box.x + dx, y: g.box.y + dy }, g.others, { width: W, height: H }, SNAP_PX / scale);
      dx += snapped.dx;
      dy += snapped.dy;
      guides = snapped.guides;
    }
    const stepX = dx - g.applied.dx;
    const stepY = dy - g.applied.dy;
    if (stepX || stepY) {
      ctl.apply(ctl.moveBy(g.ids, stepX, stepY), { join: g.applied.dx !== 0 || g.applied.dy !== 0 });
      g.applied = { dx, dy };
    }
    setTransient({ guides: ctl.showGuides ? guides : [], marquee: null });
  };

  const dragResize = (g: GestureOf<'resize'>, { p, shift, alt }: Drag): void => {
    if (!isDrag(g, p)) return;
    const picture = g.single?.type === 'picture';
    const next = resizeBox(g.union, g.handle, p.x - g.x, p.y - g.y, { keepAspect: shift || picture, fromCenter: alt });
    const scaled = scaleBoxes(g.starts, g.union, next);
    ctl.setBoxes(g.single ? [{ id: g.single.id, x: next.x, y: next.y, w: next.w, h: next.h }, ...scaled] : scaled, { join: g.moved });
    g.moved = true;
  };

  const dragRotate = (g: GestureOf<'rotate'>, { p, shift }: Drag): void => {
    const [cx, cy] = center(g.box);
    const angle = angleFrom(cx, cy, p.x, p.y, shift ? 15 : undefined);
    ctl.setBoxes([{ id: g.id, x: g.box.x, y: g.box.y, w: g.box.w, h: g.box.h, rotation: angle }], { join: g.moved });
    g.moved = true;
  };

  const dragMarquee = (g: GestureOf<'marquee'>, { p }: Drag): void => {
    const box = normalizeBox(g.x, g.y, p.x, p.y);
    const ids = topLevel().filter((el) => touchesMarquee(el, box)).map((el) => el.id);
    ctl.select(g.add ? [...new Set([...g.base, ...ids])] : ids);
    setTransient({ guides: [], marquee: box });
  };

  const dragText = (g: GestureOf<'text'>, { p }: Drag): void => {
    const el = ctl.element(g.owner);
    const pos = el ? textPosAt(el, p.x, p.y) : null;
    if (pos !== null) ctl.setCaret(g.anchor, pos);
  };

  const dragCell = (g: GestureOf<'cell'>, { p }: Drag): void => {
    const el = ctl.element(g.table);
    const at = el && cellAt(el, p);
    if (!at) return;
    if (at.box.row !== g.row || at.box.col !== g.col) {
      ctl.setCellRange({ table: g.table, r1: g.row, c1: g.col, r2: at.box.row, c2: at.box.col });
    } else if (ctl.cellRange) {
      ctl.startEditingCell(g.table, g.row, g.col, g.anchor);
    } else if (ctl.editing) {
      ctl.setCaret(g.anchor, at.pos);
    }
  };

  const dragColumn = (g: GestureOf<'column'>, { p }: Drag): void => {
    const dx = p.x - g.x;
    if (!g.moved && Math.abs(dx) * scale < DRAG_SLOP) return;
    ctl.resizeTableColumn(g.table, g.col, dx - g.applied, { join: g.moved });
    g.applied = dx;
    g.moved = true;
  };

  const dragCrop = (g: GestureOf<'crop'>, { p }: Drag): void => {
    if (!isDrag(g, p)) return;
    const dx = p.x - g.x;
    const dy = p.y - g.y;
    // The drag in the picture's own frame, so a turned picture crops along its edges.
    const a = (-g.rotation * Math.PI) / 180;
    const lx = dx * Math.cos(a) - dy * Math.sin(a);
    const ly = dx * Math.sin(a) + dy * Math.cos(a);
    const next = g.handle ? keepInPlace(g.start, cropByHandle(g.start, g.handle, lx, ly), g.rotation) : panCrop(g.start, lx, ly);
    ctl.setCrop(g.id, next, { join: g.moved });
    g.moved = true;
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    if (!g) return;
    const drag: Drag = { p: toSlide(e), shift: e.shiftKey, alt: e.altKey };
    switch (g.kind) {
      case 'move':
        return dragMove(g, drag);
      case 'resize':
        return dragResize(g, drag);
      case 'rotate':
        return dragRotate(g, drag);
      case 'marquee':
        return dragMarquee(g, drag);
      case 'text':
        return dragText(g, drag);
      case 'cell':
        return dragCell(g, drag);
      case 'column':
        return dragColumn(g, drag);
      case 'crop':
        return dragCrop(g, drag);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    gesture.current = null;
    if (frame.current?.hasPointerCapture(e.pointerId)) frame.current.releasePointerCapture(e.pointerId);
    setTransient(NONE);
  };

  const onContextMenu = (e: React.MouseEvent) => {
    const p = toSlide(e);
    const hit = ctl.elementAt(p.x, p.y, (el, x, y) => hitsBox(el, x, y, 0));
    if (hit && !ctl.selected.includes(hit.id)) {
      if (ctl.editing) ctl.stopEditing();
      ctl.select([hit.id]);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (handleKey(ctl, e, keyHooks)) e.preventDefault();
  };

  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const text = e.currentTarget.value;
    // During an IME composition the text is taken when it ends.
    if (composing.current) return;
    e.currentTarget.value = '';
    if (text && ctl.editing && !ctl.readOnly) ctl.typeText(text);
  };

  const onCopy = (e: ClipboardLike, cut: boolean) => {
    if (!e.clipboardData) return;
    if (ctl.editing) {
      const text = ctl.selectedText();
      if (!text) return;
      e.clipboardData.setData('text/plain', text);
      e.preventDefault();
      if (cut && !ctl.readOnly) ctl.backspace();
      return;
    }
    const data = copySelection(ctl);
    if (!data) return;
    e.clipboardData.setData(CLIP_TYPE, data.json);
    e.clipboardData.setData('text/plain', data.text);
    e.preventDefault();
    pasted.current = { json: data.json, times: 0 };
    rememberClip(data.json);
    if (cut && !ctl.readOnly) ctl.deleteSelected();
  };

  const onPaste = (e: ClipboardLike) => {
    if (!e.clipboardData) return;
    e.preventDefault();
    if (ctl.readOnly) return;
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (files.length && !ctl.editing) {
      onFiles(files);
      return;
    }
    const json = e.clipboardData.getData(CLIP_TYPE);
    const slides = !ctl.editing && json ? parseSlides(json) : null;
    if (slides) {
      ctl.pasteSlides(slides);
      return;
    }
    const copied = !ctl.editing && json ? parseClip(json) : null;
    if (copied) {
      pasted.current = { json, times: pasted.current.json === json ? pasted.current.times + 1 : 1 };
      pasteCopied(ctl, copied, pasted.current.times);
      return;
    }
    const text = e.clipboardData.getData('text/plain');
    if (ctl.editing) pasteIntoText(ctl, text);
    else pasteText(ctl, text);
  };

  // With the focus in the slide list, Copy takes the slides selected there; Paste works as on the slide.
  const listClipboard = useRef<(e: ClipboardEvent) => void>(() => undefined);
  useLayoutEffect(() => {
    listClipboard.current = (e) => {
      if (!document.activeElement?.closest(`[data-slot="${SLIDE_LIST}"]`)) return;
      if (e.type === 'paste') {
        if (ctl.editing) ctl.stopEditing();
        onPaste(e);
        return;
      }
      if (!e.clipboardData || !ctl.selectedSlides.length) return;
      const json = copySlides(ctl);
      e.clipboardData.setData(CLIP_TYPE, json);
      e.preventDefault();
      rememberClip(json);
    };
  });
  useEffect(() => {
    const listener = (e: ClipboardEvent) => listClipboard.current(e);
    document.addEventListener('copy', listener);
    document.addEventListener('paste', listener);
    return () => {
      document.removeEventListener('copy', listener);
      document.removeEventListener('paste', listener);
    };
  }, []);

  const onDrop = (e: React.DragEvent) => {
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'));
    if (!files.length || ctl.readOnly) return;
    e.preventDefault();
    onFiles(files);
  };

  const editing = ctl.editing && !ctl.editing.story.startsWith('n:') ? ctl.editing : null;
  const selectedEls = ctl.selectedElements().filter((el) => el.owner === slideId);
  const tableEl = selectedEls.length === 1 && selectedEls[0]!.type === 'table' ? selectedEls[0]! : null;
  const tableGeo = tableEl ? ctl.tableGeometryOf(tableEl) : null;
  const range = ctl.cellRange && tableEl && ctl.cellRange.table === tableEl.id ? normalizeRange(ctl.cellRange) : null;
  const cropEl = ctl.cropping ? ctl.element(ctl.cropping) : undefined;
  const showHandles = !ctl.readOnly && !editing && selectedEls.length > 0 && selectedEls.every((el) => el.type !== 'table') && !cropEl;
  const hs = 9 / scale;
  const line = 1.5;

  const peerFrames = useMemo(
    () =>
      ctl.peers
        .filter((peer) => peer.presence?.slide === slideId && peer.presence.selection?.length)
        .flatMap((peer) =>
          (peer.presence!.selection ?? [])
            .map((id) => ctl.element(id))
            .filter((el): el is ElementNode => !!el && el.owner === slideId)
            .map((el) => ({ key: `${peer.clientId}:${el.id}`, el, color: peer.color, name: peer.name })),
        ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctl.peers, slideId, ctl.version],
  );

  const geometry = editing ? ctl.caretGeometry() : null;
  const editingEl = editing ? ctl.element(editing.owner) : undefined;
  const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  return (
    <ContextMenu>
    <ContextMenuTrigger asChild>
    <div
      ref={frame}
      onContextMenu={onContextMenu}
      className="relative shrink-0 select-none bg-white shadow-[0_1px_3px_rgba(60,64,67,0.3),0_4px_8px_3px_rgba(60,64,67,0.15)]"
      style={{ width: W * scale, height: H * scale, touchAction: 'none', cursor: 'default' }}
      data-slot="slide-frame"
      onPointerDown={(e) => {
        if (fromSlide(e)) onPointerDown(e);
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDragOver={(e) => e.preventDefault()}
      onDrop={onDrop}
    >
      <SlideView display={display} width={W * scale} resolveSrc={resolveSrc} label={ctl.slide ? ctl.slideLabel(ctl.slide) : undefined}>
        <g data-slot="editing-layer">
          {ctl.showGrid &&
            Array.from({ length: Math.ceil(W / GRID) }, (_, i) => <line key={`gx${i}`} x1={i * GRID} x2={i * GRID} y1={0} y2={H} stroke="#000" strokeOpacity={0.12} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
          {ctl.showGrid &&
            Array.from({ length: Math.ceil(H / GRID) }, (_, i) => <line key={`gy${i}`} y1={i * GRID} y2={i * GRID} x1={0} x2={W} stroke="#000" strokeOpacity={0.12} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}

          {peerFrames.map(({ key, el, color, name }) => (
            <g key={key} transform={`rotate(${el.rotation ?? 0} ${el.x + el.w / 2} ${el.y + el.h / 2})`} pointerEvents="none">
              <rect x={el.x} y={el.y} width={el.w} height={el.h} fill="none" stroke={color} strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
              <text x={el.x} y={el.y - 4 / scale} fontSize={11 / scale} fill={color} fontFamily="system-ui, sans-serif">
                {name}
              </text>
            </g>
          ))}

          {selectedEls.map((el) => (
            <rect
              key={el.id}
              x={el.x}
              y={el.y}
              width={el.w}
              height={el.h}
              transform={`rotate(${el.rotation ?? 0} ${el.x + el.w / 2} ${el.y + el.h / 2})`}
              fill="none"
              className="stroke-primary"
              strokeWidth={line}
              strokeDasharray={editing?.owner === el.id ? '5 3' : undefined}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ))}

          {editing && geometry && editingEl && (
            <g transform={`rotate(${editingEl.rotation ?? 0} ${editingEl.x + editingEl.w / 2} ${editingEl.y + editingEl.h / 2}) translate(${editingEl.x} ${editingEl.y})`} pointerEvents="none">
              {geometry.selection.map((r, i) => (
                <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} className="fill-primary" fillOpacity={0.28} />
              ))}
              {geometry.caret && editing.anchor === editing.head && (
                <rect x={geometry.caret.x} y={geometry.caret.y} width={1.5 / scale} height={geometry.caret.h} fill="#111">
                  {!reduceMotion && <animate attributeName="opacity" values="1;1;0;0" keyTimes="0;0.5;0.5;1" dur="1.06s" repeatCount="indefinite" calcMode="discrete" />}
                </rect>
              )}
            </g>
          )}

          {cropEl && !ctl.readOnly && <CropLayer el={cropEl} src={resolveSrc(cropEl.src ?? '')} scale={scale} />}
          {tableEl && tableGeo && (
            <g transform={`translate(${tableEl.x} ${tableEl.y})`} data-slot="table-layer">
              {range &&
                cellBoxes(tableGeo)
                  .filter((b) => b.row >= range.r1 && b.row + b.rowSpan - 1 <= range.r2 && b.col >= range.c1 && b.col + b.colSpan - 1 <= range.c2)
                  .map((b) => <rect key={b.story} x={b.x} y={b.y} width={b.w} height={b.h} className="fill-primary" fillOpacity={0.22} pointerEvents="none" />)}
              {!ctl.readOnly &&
                [...new Map(cellBoxes(tableGeo).map((b) => [b.col + b.colSpan - 1, b])).values()].map((b) => (
                  <rect key={b.col + b.colSpan} data-coledge={b.col + b.colSpan - 1} x={b.x + b.w - 3 / scale} y={0} width={6 / scale} height={tableGeo.height} fill="transparent" style={{ cursor: 'col-resize' }} />
                ))}
              {!ctl.readOnly && (
                <rect data-handle="move" x={-hs * 1.6} y={-hs * 1.6} width={hs * 1.2} height={hs * 1.2} rx={hs * 0.2} className="fill-background stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ cursor: 'move' }} />
              )}
            </g>
          )}
          {showHandles && <Handles els={selectedEls} union={selectedEls.length > 1 ? ctl.selectionBox() : null} hs={hs} scale={scale} />}

          {transient.guides.map((g, i) =>
            g.axis === 'x' ? (
              <line key={i} x1={g.at} x2={g.at} y1={g.from} y2={g.to} stroke="#e11d48" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
            ) : (
              <line key={i} y1={g.at} y2={g.at} x1={g.from} x2={g.to} stroke="#e11d48" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
            ),
          )}
          {transient.marquee && (
            <rect x={transient.marquee.x} y={transient.marquee.y} width={transient.marquee.w} height={transient.marquee.h} className="fill-primary stroke-primary" fillOpacity={0.1} strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
          )}
        </g>
      </SlideView>
      {/* Takes the keys and what is typed; a screen reader finds the slide's controls here. */}
      <textarea
        ref={input}
        aria-label={tc.input}
        aria-describedby="slides-live-region"
        className="absolute left-0 top-0 size-px resize-none overflow-hidden border-0 bg-transparent p-0 opacity-0 outline-none"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onInput={onInput}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={(e) => {
          composing.current = false;
          const text = e.data;
          e.currentTarget.value = '';
          if (text && ctl.editing && !ctl.readOnly) ctl.typeText(text);
        }}
        onCopy={(e) => onCopy(e, false)}
        onCut={(e) => onCopy(e, true)}
        onPaste={onPaste}
      />
      <div id="slides-live-region" role="status" aria-live="polite" className="sr-only">
        {announce}
      </div>
    </div>
    </ContextMenuTrigger>
    <CanvasContextMenu controller={ctl} actions={menuActions} />
    </ContextMenu>
  );
}

/** The handles of the selection: eight around it and one above for rotating. */
function Handles({ els, union, hs, scale }: { els: ElementNode[]; union: Box | null; hs: number; scale: number }) {
  const box: BoxLike = union ?? els[0]!;
  const rotation = union ? 0 : (els[0]!.rotation ?? 0);
  const [cx, cy] = center(box);
  const rotatable = !union;
  return (
    <g transform={`rotate(${rotation} ${cx} ${cy})`} data-slot="handles">
      {rotatable && (
        <>
          <line x1={cx} x2={cx} y1={box.y} y2={box.y - 22 / scale} className="stroke-primary" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
          <circle data-handle="rotate" cx={cx} cy={box.y - 22 / scale} r={hs * 0.6} className="fill-background stroke-primary" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ cursor: 'grab' }} />
        </>
      )}
      {HANDLES.map((h) => {
        const [fx, fy] = HANDLE_AT[h];
        return (
          <rect
            key={h}
            data-handle={h}
            x={box.x + fx * box.w - hs / 2}
            y={box.y + fy * box.h - hs / 2}
            width={hs}
            height={hs}
            rx={hs * 0.15}
            className="fill-background stroke-primary"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            style={{ cursor: HANDLE_CURSOR[h] }}
          />
        );
      })}
    </g>
  );
}

/** Crop mode over a picture: the whole image faint behind the part that shows, and black handles on the cut. */
function CropLayer({ el, src, scale }: { el: ElementNode; src: string | null; scale: number }) {
  const crop = el.crop ?? NO_CROP;
  const full = fullSize({ x: el.x, y: el.y, w: el.w, h: el.h, crop });
  const [cx, cy] = [el.x + el.w / 2, el.y + el.h / 2];
  const len = Math.min(el.w, el.h) * 0.12;
  const t = 3 / scale;
  const { x, y, w, h } = el;
  const corner = (px: number, py: number, sx: number, sy: number, key: string) => (
    <path key={key} d={`M ${px} ${py + sy * len} L ${px} ${py} L ${px + sx * len} ${py}`} fill="none" stroke="#111" strokeWidth={t} data-handle={key} style={{ cursor: HANDLE_CURSOR[key as Handle] }} />
  );
  const bar = (px: number, py: number, horizontal: boolean, key: string) => (
    <rect key={key} data-handle={key} x={horizontal ? px - len / 2 : px - t / 2} y={horizontal ? py - t / 2 : py - len / 2} width={horizontal ? len : t} height={horizontal ? t : len} fill="#111" style={{ cursor: HANDLE_CURSOR[key as Handle] }} />
  );
  return (
    <g transform={`rotate(${el.rotation ?? 0} ${cx} ${cy})`} data-slot="crop-layer">
      {src && <image href={src} x={x - crop.l * full.w} y={y - crop.t * full.h} width={full.w} height={full.h} preserveAspectRatio="none" opacity={0.35} pointerEvents="none" />}
      <rect x={x} y={y} width={w} height={h} fill="none" stroke="#111" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
      {corner(x, y, 1, 1, 'nw')}
      {corner(x + w, y, -1, 1, 'ne')}
      {corner(x, y + h, 1, -1, 'sw')}
      {corner(x + w, y + h, -1, -1, 'se')}
      {bar(x + w / 2, y, true, 'n')}
      {bar(x + w / 2, y + h, true, 's')}
      {bar(x, y + h / 2, false, 'w')}
      {bar(x + w, y + h / 2, false, 'e')}
    </g>
  );
}
