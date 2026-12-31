import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { toast } from 'sonner';
import { fillTarget } from '../model/autofill';
import { cellHint, selectedHintCell, type CellHintStrings } from '../model/cell-hint';
import { copySelection, moveCells, pasteInto } from '../model/clipboard';
import { CellAssistPopup, useFormulaAssist } from '../formula-assist';
import { acceptsReference, referenceText, refsInEdit } from '../model/formula-edit';
import { handleEditKey, handleGridKey } from '../model/keyboard';
import { MAX_COLS, MAX_ROWS, type CellStyle, type Chart, type Range } from '@weldsuite/sheets-engine';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { chartAt, chartRect, draggedChart, HANDLE_CURSOR, samePlace, type ChartHandle } from '../charts/chart-geometry';
import { removeChart, saveChart } from '../model/charts';
import {
  cellSelection,
  clampToGrid,
  contextMenuSelection,
  extendTo,
  isWholeColumns,
  isWholeRows,
  primaryRange,
  rangeFrom,
  wholeColumns,
  wholeRows,
  type CellPos,
} from '../model/selection';
import type { SheetController } from '../model/sheet-controller';
import { fitToData, fittedHeight } from './autofit';
import { GridContextMenu } from './grid-context-menu';
import { TableChip } from './table-chip';
import { FloatingAskCard, FloatingCommentCard } from '../comments/floating-card';
import {
  colLeft,
  computeLayout,
  hiddenMarkerAt,
  hitTest,
  physicalScrollSize,
  rangeRect,
  rowHeaderWidth,
  rowTop,
  scrollContentSize,
  scrollIntoView,
  toLogicalScroll,
  toPhysicalScroll,
  COL_HEADER_HEIGHT,
  type GridLayout,
  type Hit,
  type Rect,
} from './geometry';
import {
  checkboxRect,
  dropdownRect,
  fillHandleCenter,
  filterButtonRect,
  fontFor,
  hasFilterButton,
  horizontalAlign,
  measureText,
  renderGrid,
  type HAlign,
  type RefHighlight,
  textBaseline,
  wrapLines,
  wrappedBox,
  type RemoteCursor,
} from './renderer';
import { FilterMenu, ListMenu } from '../rules/cell-menus';
import { defaultTextClass, EDITOR_FRAME_CLASS, ownTextColor, readGridTheme, REFERENCE_COLORS, type GridTheme } from './theme';

/** How long someone's name shows after they move; after that only while the pointer is on their cell. */
const NAME_LABEL_MS = 3000;

type Drag =
  | { kind: 'select'; anchor: CellPos; additive: boolean }
  | { kind: 'columns'; from: number }
  | { kind: 'rows'; from: number }
  | { kind: 'resize'; axis: 'row' | 'col'; index: number; startPos: number; startSize: number; size: number }
  | { kind: 'point'; anchor: CellPos; start: number; end: number }
  | { kind: 'chart'; chart: Chart; handle: ChartHandle | null; startX: number; startY: number; preview: Chart | null }
  /** The fill handle: `target` is where it would fill, `toggle` whether Ctrl is held (copy instead of a series). */
  | { kind: 'fill'; source: Range; target: Range; toggle: boolean }
  /** A block dragged by its outline, held at `grab` (its offset in the block); `at` is where it would land. */
  | { kind: 'move'; source: Range; grab: CellPos; at: CellPos | null; copy: boolean; down: CellPos }
  /** Selected whole rows or columns dragged by their headers, to go before `to`. */
  | { kind: 'moveDims'; axis: 'row' | 'col'; from: number; count: number; to: number | null; down: number; moved: boolean };

/** What a drag shows on the grid while it lasts. */
interface DragPreview {
  range: Range | null;
  hint: string | null;
  dim: { axis: 'row' | 'col'; at: number } | null;
}

/** Pixels around the fill handle and a selection's outline that grab them. */
const HANDLE_GRIP = 5;
const EDGE_GRIP = 3;

/** The bar under the last row that adds rows at the bottom, as in Google Sheets. */
const ADD_ROWS_HEIGHT = 48;
const ADD_ROWS_DEFAULT = '1000';
const TABLE_CHIP_HEIGHT = 22;
const HINT_ID = 'sheet-cell-hint';
/** An agent's colour on the grid, in both themes (`--agent`; white text on it stays readable). */
const AGENT_COLOR = '#7c53e0';
/** For the canvas: an edit is going on, in no cell of the sheet it draws. */
const ELSEWHERE = { row: -1, col: -1 };

interface Props {
  controller: SheetController;
  /** The formula bar's input: point mode inserts references there when it is being typed in. */
  barInputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Opens the "Create pivot table" dialog (context menu). */
  onCreatePivot?: () => void;
  /** What each connected table lists, by its id: the name on its chip. */
  tableLabels?: Record<string, string>;
  /** The comment card (the page's: it needs the sheet's chat), floated beside its cell. */
  commentCard?: ReactNode;
  /** Beside the active cell, while no comment is there: asking an agent about it. */
  askCard?: ReactNode;
}

/**
 * Where the other people in a co-edited sheet are, on this sheet, and when the
 * next name is due to hide. Their name shows for a moment after they move (it
 * covers the cell above theirs), and while the pointer is on their cell.
 */
function remoteCursors(controller: SheetController, hoverCell: CellPos | null): { remote: RemoteCursor[]; nextHide: number } {
  const now = Date.now();
  const { sheet, pointer } = controller;
  const hovered = hoverCell ? (sheet.mergeAt(hoverCell.row, hoverCell.col) ?? { r1: hoverCell.row, c1: hoverCell.col }) : null;
  let nextHide = Number.POSITIVE_INFINITY;
  const remote: RemoteCursor[] = controller.peers.flatMap((p) => {
    if (p.presence?.sheetId !== controller.activeSheetId) return [];
    const { active, ranges } = p.presence;
    const until = (controller.peerMovedAt(p.clientId) ?? 0) + NAME_LABEL_MS;
    if (until > now) nextHide = Math.min(nextHide, until);
    const pointedAt = hovered?.r1 === active.row && hovered.c1 === active.col;
    return [{ name: p.name, color: p.color, ranges, active, showName: until > now || pointedAt }];
  });
  // What the agent in the chat beside the sheet points at, named like the people are: the outline stays.
  const [pointed] = pointer?.sheetId === controller.activeSheetId ? pointer.ranges : [];
  if (pointer && pointed) {
    const until = controller.pointerMovedAt + NAME_LABEL_MS;
    if (until > now) nextHide = Math.min(nextHide, until);
    const pointedAt = !!hovered && pointer.ranges.some((at) => hovered.r1 >= at.r1 && hovered.r1 <= at.r2 && hovered.c1 >= at.c1 && hovered.c1 <= at.c2);
    remote.push({ name: pointer.name, color: AGENT_COLOR, ranges: pointer.ranges, active: { row: pointed.r1, col: pointed.c1 }, outline: true, showName: until > now || pointedAt });
  }
  return { remote, nextHide };
}

/**
 * The spreadsheet grid: a canvas under a transparent native scroller (which
 * supplies scrollbars and wheel/touch scrolling), and one textarea that is
 * both the keyboard sink and the in-cell editor.
 */
export function SheetGrid({ controller, barInputRef, onCreatePivot, tableLabels, commentCard, askCard }: Props) {
  const version = useSyncExternalStore(controller.subscribe, controller.getVersion);
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [resizeGhost, setResizeGhost] = useState<number | null>(null);
  /** A chart being moved or resized, where it would land. */
  const [chartPreview, setChartPreview] = useState<Chart | null>(null);
  const [dragPreview, setDragPreview] = useState<DragPreview | null>(null);
  const [caret, setCaret] = useState(0);
  /** The cell under the pointer, tracked only while someone else is on this sheet. */
  const [hoverCell, setHoverCell] = useState<CellPos | null>(null);
  /** The cell under the pointer whose error or invalid value has a hint to show. */
  const [tipCell, setTipCell] = useState<CellPos | null>(null);
  /** An open filter menu (on a filter header cell) or dropdown list (on a list cell). */
  const [cellMenu, setCellMenu] = useState<{ kind: 'filter' | 'list'; row: number; col: number } | null>(null);
  const [, setLabelClock] = useState(0);
  const [addRowsCount, setAddRowsCount] = useState(ADD_ROWS_DEFAULT);
  const themeRef = useRef<GridTheme | null>(null);
  const layoutRef = useRef<GridLayout | null>(null);
  const dragRef = useRef<Drag | null>(null);
  /** Where the pointer is during a drag, and whether Ctrl (⌘) is held. */
  const pointerRef = useRef<{ clientX: number; clientY: number; mod: boolean } | null>(null);
  /** The animation frame that scrolls the grid while a drag is held past its edge. */
  const scrollFrame = useRef<number | null>(null);
  const autoScrollRef = useRef<() => void>(() => {});
  /** Ctrl+Shift+V was pressed: the paste that follows pastes values only. */
  const pasteValues = useRef(false);
  const lastActive = useRef<string>('');
  /** A table chip's menu is open: the grid leaves the focus with it. */
  const chipMenuOpen = useRef(false);

  const sheet = controller.sheet;
  /** The edit going on, maybe on another sheet: a formula being typed there points at the cells of this one. */
  const edit = controller.editing;
  /** The edit when it is in a cell of this sheet. */
  const editing = controller.editingHere;
  const canAddRows = !controller.readOnly && sheet.rowCount < MAX_ROWS;
  // The scroll space ends past the last row by the add-rows bar.
  const cells = scrollContentSize(sheet);
  const content = { width: cells.width, height: cells.height + (canAddRows ? ADD_ROWS_HEIGHT : 0) };
  const headerW = rowHeaderWidth(sheet.rowCount);
  const frozenW = sheet.cols.offsetOf(Math.min(sheet.freeze.cols, sheet.colCount));
  const frozenH = sheet.rows.offsetOf(Math.min(sheet.freeze.rows, sheet.rowCount));
  const viewW = Math.max(0, size.width - headerW - frozenW);
  const viewH = Math.max(0, size.height - COL_HEADER_HEIGHT - frozenH);
  const layout = computeLayout(sheet, size.width, size.height, scroll.x, scroll.y);
  layoutRef.current = layout;

  // Rows grow to fit wrapped text (the canvas measures it), and refusals show as toasts.
  const freezeRefused = t.weldsheets.freeze.splitsMerge;
  const moveRefused = t.weldsheets.editor.moveSplitsMerge;
  const pivotRefused = t.weldsheets.editor.pivotResults;
  useEffect(() => {
    controller.autoFit = (row) => fittedHeight(controller, row, measureText);
    const texts = { freezeSplitsMerge: freezeRefused, moveSplitsMerge: moveRefused, pivotResults: pivotRefused };
    // One toast for each kind: typing on in a pivot table repeats the refusal with every key.
    controller.notify = (notice) => toast.error(texts[notice], { id: `sheet-${notice}` });
    return () => {
      controller.autoFit = null;
      controller.notify = null;
    };
  }, [controller, freezeRefused, moveRefused, pivotRefused]);

  // Size and theme.
  useLayoutEffect(() => {
    const el = containerRef.current;
    const scroller = scrollerRef.current;
    if (!el || !scroller) return;
    // The grid ends where the scrollbars start (those that take room), so they cover no row or column.
    const observer = new ResizeObserver(() => {
      const width = el.clientWidth - (scroller.offsetWidth - scroller.clientWidth);
      const height = el.clientHeight - (scroller.offsetHeight - scroller.clientHeight);
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    observer.observe(el);
    observer.observe(scroller);
    themeRef.current = readGridTheme(el);
    const themeObserver = new MutationObserver(() => {
      themeRef.current = readGridTheme(el);
      setScroll((s) => ({ ...s }));
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      observer.disconnect();
      themeObserver.disconnect();
    };
  }, []);

  // Formula references to outline while editing.
  const highlights: RefHighlight[] = edit
    ? refsInEdit(edit.text, sheet.name, controller.options.formulaLocale, controller.editSheetName).map((r) => ({
        range: r.range,
        color: REFERENCE_COLORS[r.colorIndex % REFERENCE_COLORS.length]!,
      }))
    : [];

  const { pointer } = controller;
  const { remote, nextHide } = remoteCursors(controller, hoverCell);

  // Draw again when the next name is due to hide.
  useEffect(() => {
    if (nextHide === Number.POSITIVE_INFINITY) return;
    const timer = window.setTimeout(() => setLabelClock((n) => n + 1), nextHide - Date.now() + 20);
    return () => window.clearTimeout(timer);
  }, [nextHide]);

  // Draw after every render. Renders only happen on a change (edit, selection,
  // scroll, resize), so painting synchronously is cheap and never lags a frame;
  // requestAnimationFrame would also stall while the page is in the background.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const theme = themeRef.current;
    if (!canvas || !theme || size.width === 0 || size.height === 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== size.width * dpr || canvas.height !== size.height * dpr) {
      canvas.width = size.width * dpr;
      canvas.height = size.height * dpr;
      canvas.style.width = `${size.width}px`;
      canvas.style.height = `${size.height}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderGrid(ctx, {
      layout,
      controller,
      theme,
      selection: controller.selection,
      editing: editing ? { row: editing.row, col: editing.col } : edit && ELSEWHERE,
      highlights,
      remote,
      chartPreview,
      emptyChartLabel: t.weldsheets.charts.noData,
      dropRange: dragPreview?.range,
      fillHint: dragPreview?.hint,
      dimDrop: dragPreview?.dim,
    });
    if (resizeGhost !== null) drawResizeGhost(ctx, layout, resizeGhost, dragRef.current, theme);
  });

  // A side panel narrows the grid, which can scroll the active cell or a chart into view: once it closes, the
  // sheet goes back to where it was, unless the person scrolled in the meantime. Before the two effects that scroll.
  const narrowed = useRef<{ sheetId: string; width: number; from: number; to: number } | null>(null);
  const lastWidth = useRef(0);
  useEffect(() => {
    const was = lastWidth.current;
    lastWidth.current = size.width;
    const scroller = scrollerRef.current;
    const l = layoutRef.current;
    if (!scroller || !l || was === 0 || was === size.width) return;
    const at = toLogicalScroll(scroller.scrollLeft, content.width, viewW);
    if (size.width < was) {
      narrowed.current ??= { sheetId: sheet.id, width: was, from: at, to: at };
      return;
    }
    const before = narrowed.current;
    if (!before || size.width < before.width) return;
    narrowed.current = null;
    // Wider, the sheet may not scroll as far as it did.
    const reach = Math.max(0, content.width - viewW);
    if (before.sheetId !== sheet.id || Math.abs(at - Math.min(before.to, reach)) > 1) return;
    const { row, col } = controller.selection.active;
    const inView = scrollIntoView({ ...l, scrollX: before.from }, sheet, row, col);
    scroller.scrollLeft = toPhysicalScroll(inView?.scrollX ?? before.from, content.width, viewW);
  }, [controller, sheet, size.width, content.width, viewW]);

  // Keep the active cell in view after keyboard moves.
  useEffect(() => {
    const { row, col } = controller.selection.active;
    // The width is in the key: a side panel opening or closing re-checks the cell is still in view.
    const key = `${controller.activeSheetId}:${row}:${col}:${size.width}`;
    if (key === lastActive.current) return;
    lastActive.current = key;
    const l = layoutRef.current;
    const scroller = scrollerRef.current;
    if (!l || !scroller || l.width === 0 || dragRef.current) return;
    const next = scrollIntoView(l, sheet, row, col);
    if (next) {
      if (narrowed.current) narrowed.current.to = next.scrollX;
      scroller.scrollLeft = toPhysicalScroll(next.scrollX, content.width, viewW);
      scroller.scrollTop = toPhysicalScroll(next.scrollY, content.height, viewH);
    }
    // On the last row, go on to the end so the add-rows bar under it shows too.
    if (canAddRows && row === sheet.rowCount - 1) scroller.scrollTop = scroller.scrollHeight;
  }, [version, controller, sheet, content.width, content.height, viewW, viewH, size.width, canAddRows]);

  // What an agent points at scrolls into view when it points somewhere else, after the active cell's own scrolling.
  const lastPointer = useRef<typeof pointer>(null);
  useEffect(() => {
    if (pointer === lastPointer.current) return;
    const l = layoutRef.current;
    const scroller = scrollerRef.current;
    const at = pointer?.sheetId === sheet.id ? pointer.ranges[0] : undefined;
    // Not laid out yet: the next render with a size scrolls.
    if (pointer && (!l || !scroller || l.width === 0)) return;
    lastPointer.current = pointer;
    if (!at || !l || !scroller) return;
    const next = scrollIntoView(l, sheet, Math.min(at.r1, sheet.rowCount - 1), Math.min(at.c1, sheet.colCount - 1));
    if (!next) return;
    scroller.scrollLeft = toPhysicalScroll(next.scrollX, content.width, viewW);
    scroller.scrollTop = toPhysicalScroll(next.scrollY, content.height, viewH);
  }, [pointer, version, sheet, size.width, content.width, content.height, viewW, viewH]);

  // A chart that gets picked (a new one lands where it covers no data, maybe below the fold) or that
  // a side panel narrows the grid around scrolls into view, whole when it fits; its top left wins when it doesn't.
  const lastChart = useRef<string | null>(null);
  useEffect(() => {
    const id = controller.selectedChart;
    const key = id && `${id}:${size.width}:${controller.panel}`;
    if (key === lastChart.current) return;
    lastChart.current = key;
    const chart = id ? sheet.charts.find((c) => c.id === id) : undefined;
    const scroller = scrollerRef.current;
    const l = layoutRef.current;
    if (!chart || !scroller || !l || l.width === 0 || dragRef.current) return;
    const rect = chartRect(l, sheet, chart);
    const shift = (start: number, end: number, from: number, to: number) => {
      let by = end > to ? end - to : 0;
      if (start - by < from) by = start - from;
      return by;
    };
    const dx = chart.anchor.col < l.frozenCols ? 0 : shift(rect.x, rect.x + rect.w, l.rowHeaderWidth + l.frozenWidth, l.width);
    const dy = chart.anchor.row < l.frozenRows ? 0 : shift(rect.y, rect.y + rect.h, l.colHeaderHeight + l.frozenHeight, l.height);
    if (dx === 0 && dy === 0) return;
    if (narrowed.current) narrowed.current.to = Math.max(0, l.scrollX + dx);
    scroller.scrollLeft = toPhysicalScroll(Math.max(0, l.scrollX + dx), content.width, viewW);
    scroller.scrollTop = toPhysicalScroll(Math.max(0, l.scrollY + dy), content.height, viewH);
  }, [version, controller, sheet, content.width, content.height, viewW, viewH, size.width, size.height]);

  // This wrapper clips the grid and must never be scrolled: the browser does it on its own to reveal the editor's
  // caret, which shifts the canvas off its row numbers. It and every clipping ancestor snap back.
  useEffect(() => {
    const clipped = new Map<HTMLElement, { x: boolean; y: boolean }>();
    const snapBack = (e: Event) => {
      const el = e.currentTarget as HTMLElement;
      const axes = clipped.get(el);
      if (axes?.x && el.scrollLeft !== 0) el.scrollLeft = 0;
      if (axes?.y && el.scrollTop !== 0) el.scrollTop = 0;
    };
    for (let el: HTMLElement | null = containerRef.current; el && el !== document.body; el = el.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(el);
      if (overflowX === 'hidden' || overflowY === 'hidden') clipped.set(el, { x: overflowX === 'hidden', y: overflowY === 'hidden' });
    }
    for (const el of clipped.keys()) el.addEventListener('scroll', snapBack);
    return () => {
      for (const el of clipped.keys()) el.removeEventListener('scroll', snapBack);
    };
  }, []);

  // Opening an existing value for editing puts the caret at its end.
  const wasEditing = useRef(false);
  useEffect(() => {
    const isEditing = !!controller.editing;
    if (isEditing && !wasEditing.current && controller.editing?.origin === 'cell') {
      placeCaret(controller.editing.text.length);
    }
    wasEditing.current = isEditing;
  });

  // The editor follows the active cell and keeps focus unless the formula bar has it,
  // or a field in a side panel, dialog, the find bar or the add-rows bar does (a chart panel saves as it is typed in).
  useEffect(() => {
    if (chipMenuOpen.current) return;
    if (edit?.origin === 'bar') {
      // A click on a tab, to point at another sheet, took the focus from the formula.
      if (document.activeElement?.closest('[role="tab"]')) barInputRef?.current?.focus({ preventScroll: true });
      return;
    }
    // A sheet tab's rename field too.
    if (document.activeElement?.closest('aside, form, [role="dialog"], [role="search"], [role="tablist"] input')) return;
    editorRef.current?.focus({ preventScroll: true });
  }, [version, edit?.origin, barInputRef]);

  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    setScroll({
      x: toLogicalScroll(el.scrollLeft, content.width, viewW),
      y: toLogicalScroll(el.scrollTop, content.height, viewH),
    });
  }, [content.width, content.height, viewW, viewH]);

  const pointAt = (e: { clientX: number; clientY: number }): { hit: Hit; x: number; y: number } => {
    const rect = containerRef.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    return { hit: hitTest(layoutRef.current!, sheet, x, y), x, y };
  };

  /**
   * Where a drag is over: the pointer held inside the cells (past an edge it
   * means the cell at that edge), against the scroll position as it is now,
   * which may be ahead of the last render while the grid scrolls itself.
   */
  const dragPointAt = (e: { clientX: number; clientY: number }): { hit: Hit; x: number; y: number } => {
    const rect = containerRef.current!.getBoundingClientRect();
    const x = clamp(e.clientX - rect.left, headerW, Math.max(headerW, size.width - 1));
    const y = clamp(e.clientY - rect.top, COL_HEADER_HEIGHT, Math.max(COL_HEADER_HEIGHT, size.height - 1));
    return { hit: hitTest(dragLayout(), sheet, x, y), x, y };
  };

  /** The layout for the scroll position the scroller has now. */
  const dragLayout = (): GridLayout => {
    const el = scrollerRef.current;
    if (!el) return layout;
    return computeLayout(sheet, size.width, size.height, toLogicalScroll(el.scrollLeft, content.width, viewW), toLogicalScroll(el.scrollTop, content.height, viewH));
  };

  /** The fill handle of the selection, while it can be dragged. */
  const onFillHandle = (x: number, y: number): boolean => {
    const source = controller.readOnly || edit ? null : controller.fillSource();
    if (!source) return false;
    const [hx, hy] = fillHandleCenter(rangeRect(layout, sheet, source));
    return Math.abs(x - hx) <= HANDLE_GRIP && Math.abs(y - hy) <= HANDLE_GRIP;
  };

  /** On the outline of the selected block (whole rows and columns excepted): grabs it to move it. */
  const onSelectionEdge = (x: number, y: number): boolean => {
    if (controller.readOnly || edit || controller.selection.ranges.length !== 1) return false;
    const primary = primaryRange(controller.selection);
    if (isWholeColumns(primary) || isWholeRows(primary)) return false;
    const r = rangeRect(layout, sheet, primary);
    const near = (a: number, b: number) => Math.abs(a - b) <= EDGE_GRIP;
    const alongX = x >= r.x - EDGE_GRIP && x <= r.x + r.w + EDGE_GRIP;
    const alongY = y >= r.y - EDGE_GRIP && y <= r.y + r.h + EDGE_GRIP;
    return (alongY && (near(x, r.x) || near(x, r.x + r.w))) || (alongX && (near(y, r.y) || near(y, r.y + r.h)));
  };

  /** A press on a header of selected whole rows or columns: picks them up to move them. */
  const onSelectedHeader = (hit: Hit): 'row' | 'col' | null => {
    if (controller.readOnly || hit.resize || controller.selection.ranges.length !== 1) return null;
    const p = primaryRange(controller.selection);
    if (hit.area === 'colHeader' && isWholeColumns(p) && !isWholeRows(p) && hit.col >= p.c1 && hit.col <= p.c2) return 'col';
    if (hit.area === 'rowHeader' && isWholeRows(p) && !isWholeColumns(p) && hit.row >= p.r1 && hit.row <= p.r2) return 'row';
    return null;
  };

  /**
   * Keeps a drag going past the edge of the grid: scrolls towards the
   * pointer each frame (faster the further out it is) and extends the drag
   * over what scrolls in. Stops when the pointer comes back or the grid
   * cannot scroll further.
   */
  autoScrollRef.current = () => {
    scrollFrame.current = null;
    const drag = dragRef.current;
    const p = pointerRef.current;
    const scroller = scrollerRef.current;
    const container = containerRef.current;
    if (!drag || !p || !scroller || !container || drag.kind === 'resize' || drag.kind === 'chart') return;
    const rect = container.getBoundingClientRect();
    const across = drag.kind !== 'rows' && !(drag.kind === 'moveDims' && drag.axis === 'row');
    const down = drag.kind !== 'columns' && !(drag.kind === 'moveDims' && drag.axis === 'col');
    const dx = across ? edgeSpeed(p.clientX - rect.left, headerW + frozenW, size.width) : 0;
    const dy = down ? edgeSpeed(p.clientY - rect.top, COL_HEADER_HEIGHT + frozenH, size.height) : 0;
    const before = [scroller.scrollLeft, scroller.scrollTop];
    scroller.scrollLeft += dx;
    scroller.scrollTop += dy;
    if (scroller.scrollLeft === before[0] && scroller.scrollTop === before[1]) return;
    dragTo(drag, dragPointAt(p));
    scrollFrame.current = requestAnimationFrame(() => autoScrollRef.current());
  };

  const stopAutoScroll = () => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
    scrollFrame.current = null;
  };

  // -------------------------------------------------------------------------
  // Pointer
  // -------------------------------------------------------------------------

  const cellRect = (row: number, col: number): Rect => rangeRect(layout, sheet, sheet.mergeAt(row, col) ?? { r1: row, c1: col, r2: row, c2: col });

  /** The chart at a point over the cells, or the picked chart's handle there (one can reach over the headers). */
  const chartUnder = (hit: Hit, x: number, y: number) => {
    const found = chartAt(layout, sheet, x, y, controller.selectedChart);
    return hit.area === 'cell' || found?.handle ? found : null;
  };

  /** A click on a filter button, a checkbox or a dropdown arrow: handled here instead of selecting. */
  const clickedControl = (hit: Hit, x: number, y: number): boolean => {
    if (hit.area !== 'cell' || controller.readOnly) return false;
    const cell = cellRect(hit.row, hit.col);
    const inside = (r: Rect) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    if (hasFilterButton(sheet, hit.row, hit.col) && inside(filterButtonRect(cell))) {
      setCellMenu({ kind: 'filter', row: hit.row, col: hit.col });
      return true;
    }
    const rule = controller.validationAt(hit.row, hit.col);
    if (rule?.criteria.type === 'checkbox' && inside(checkboxRect(cell))) {
      controller.select(cellSelection(hit.row, hit.col));
      controller.toggleCheckbox(hit.row, hit.col);
      return true;
    }
    const isList = rule?.criteria.type === 'list' || rule?.criteria.type === 'listRange';
    if (rule?.dropdown && isList && inside(dropdownRect(cell))) {
      controller.select(cellSelection(hit.row, hit.col));
      setCellMenu({ kind: 'list', row: hit.row, col: hit.col });
      return true;
    }
    return false;
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const { hit, x, y } = pointAt(e);
    if (x >= layout.width || y >= layout.height) return; // the scrollbars
    const marker = hiddenMarkerAt(layout, sheet, x, y);
    if (marker) {
      // The mark where rows or columns are hidden shows them again.
      e.preventDefault();
      controller.apply({ type: 'hideDims', sheetId: controller.activeSheetId, axis: marker.axis, indices: marker.indices, hidden: false });
      activeInput()?.focus({ preventScroll: true });
      return;
    }
    const onChart = chartUnder(hit, x, y);
    if (onChart) {
      pickChart(onChart.chart, onChart.handle ?? null, e);
      return;
    }
    if (hit.area === 'cell' && grabSelection(hit, x, y, e)) return;
    if (!edit && clickedControl(hit, x, y)) {
      e.preventDefault();
      return;
    }
    startPress(hit, e);
  };

  /** A press on a cell or header: points at it for the formula being typed, else commits the edit and selects. */
  const startPress = (hit: Hit, e: React.PointerEvent<HTMLDivElement>) => {
    const input = activeInput();
    const caretPos = input?.selectionStart ?? 0;
    const pointing = hit.area === 'cell' && !!edit && acceptsReference(edit.text, caretPos);
    if (!pointing && !controller.commitAndStay()) {
      // Refused by a strict validation rule: keep editing that cell.
      e.preventDefault();
      input?.focus({ preventScroll: true });
      return;
    }
    if (pointing) startPointMode(hit, caretPos);
    else startSelection(hit, e);
    pointerRef.current = { clientX: e.clientX, clientY: e.clientY, mod: e.ctrlKey || e.metaKey };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    (pointing ? input : editorRef.current)?.focus({ preventScroll: true });
  };

  /** A press on the fill handle starts a fill, on the selection's outline a move. False when it is on neither. */
  const grabSelection = (hit: Hit, x: number, y: number, e: React.PointerEvent<HTMLDivElement>): boolean => {
    const onHandle = onFillHandle(x, y);
    if (!onHandle && !onSelectionEdge(x, y)) return false;
    const source = clampToGrid(primaryRange(controller.selection), sheet.rowCount, sheet.colCount);
    const mod = e.ctrlKey || e.metaKey;
    if (onHandle) {
      dragRef.current = { kind: 'fill', source, target: source, toggle: mod };
    } else {
      const grab = { row: clamp(hit.row, source.r1, source.r2) - source.r1, col: clamp(hit.col, source.c1, source.c2) - source.c1 };
      dragRef.current = { kind: 'move', source, grab, at: null, copy: mod, down: { row: hit.row, col: hit.col } };
      e.currentTarget.style.cursor = 'grabbing';
    }
    pointerRef.current = { clientX: e.clientX, clientY: e.clientY, mod };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    editorRef.current?.focus({ preventScroll: true });
    return true;
  };

  /** A press on a chart picks it, and starts moving it (or resizing it, on a handle). */
  const pickChart = (chart: Chart, handle: ChartHandle | null, e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!controller.commitAndStay()) {
      activeInput()?.focus({ preventScroll: true });
      return;
    }
    controller.selectChart(chart.id);
    if (!controller.readOnly) {
      dragRef.current = { kind: 'chart', chart, handle, startX: e.clientX, startY: e.clientY, preview: null };
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    editorRef.current?.focus({ preventScroll: true });
  };

  /** Where the current edit is typed: the formula bar or the in-cell editor. */
  const activeInput = () => (controller.editing?.origin === 'bar' ? barInputRef?.current : editorRef.current) ?? null;

  const startPointMode = (hit: Hit, caretPos: number) => {
    const edit = controller.editing!;
    const ref = referenceText({ r1: hit.row, c1: hit.col, r2: hit.row, c2: hit.col }, sheet.name, controller.editSheetName);
    const text = edit.text.slice(0, caretPos) + ref + edit.text.slice(caretPos);
    controller.updateEdit(text);
    dragRef.current = { kind: 'point', anchor: { row: hit.row, col: hit.col }, start: caretPos, end: caretPos + ref.length };
    placeCaret(caretPos + ref.length);
  };

  const startResize = ({ axis, index }: NonNullable<Hit['resize']>, e: React.PointerEvent) => {
    const startSize = axis === 'col' ? sheet.cols.sizeOf(index) : sheet.rows.sizeOf(index);
    dragRef.current = { kind: 'resize', axis, index, startPos: axis === 'col' ? e.clientX : e.clientY, startSize, size: startSize };
    setResizeGhost(startSize);
  };

  /** A press on a header of selected whole columns or rows picks them up to move them. False when it is not on one. */
  const pickUpHeaders = (hit: Hit): boolean => {
    const axis = onSelectedHeader(hit);
    if (!axis) return false;
    const p = primaryRange(controller.selection);
    const [from, last] = axis === 'col' ? [p.c1, p.c2] : [p.r1, p.r2];
    dragRef.current = { kind: 'moveDims', axis, from, count: last - from + 1, to: null, down: axis === 'col' ? hit.col : hit.row, moved: false };
    return true;
  };

  const startSelection = (hit: Hit, e: React.PointerEvent) => {
    const sel = controller.selection;
    if (hit.resize) {
      startResize(hit.resize, e);
      return;
    }
    if (!e.shiftKey && pickUpHeaders(hit)) return;
    switch (hit.area) {
      case 'corner':
        controller.select({ ranges: [{ r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 }], active: { row: 0, col: 0 }, anchor: { row: 0, col: 0 } });
        return;
      case 'colHeader': {
        const from = e.shiftKey ? sel.anchor.col : hit.col;
        controller.select({ ranges: [wholeColumns(from, hit.col)], active: { row: 0, col: from }, anchor: { row: 0, col: from } });
        dragRef.current = { kind: 'columns', from };
        return;
      }
      case 'rowHeader': {
        const from = e.shiftKey ? sel.anchor.row : hit.row;
        controller.select({ ranges: [wholeRows(from, hit.row)], active: { row: from, col: 0 }, anchor: { row: from, col: 0 } });
        dragRef.current = { kind: 'rows', from };
        return;
      }
      default:
        selectCell(hit, e);
    }
  };

  const selectCell = (hit: Hit, e: React.PointerEvent) => {
    const sel = controller.selection;
    const merge = sheet.mergeAt(hit.row, hit.col);
    const cell = merge ? { row: merge.r1, col: merge.c1 } : { row: hit.row, col: hit.col };
    if (e.shiftKey) {
      controller.select(extendTo(sel, cell));
      dragRef.current = { kind: 'select', anchor: sel.anchor, additive: false };
      return;
    }
    const additive = e.ctrlKey || e.metaKey;
    if (additive) {
      controller.select({ ranges: [...sel.ranges, rangeFrom(cell, cell)], active: cell, anchor: cell });
    } else {
      controller.select(cellSelection(cell.row, cell.col));
    }
    dragRef.current = { kind: 'select', anchor: cell, additive };
  };

  const trackHover = (e: React.PointerEvent<HTMLDivElement>) => {
    const { hit } = pointAt(e);
    const cell = hit.area === 'cell' ? { row: hit.row, col: hit.col } : null;
    const same = (h: CellPos | null) => (h?.row === cell?.row && h?.col === cell?.col ? h : cell);
    if (remote.length === 0) {
      if (hoverCell) setHoverCell(null);
    } else {
      setHoverCell(same);
    }
    // Only a cell with something to say gets a hint.
    const merged = cell && (sheet.mergeAt(cell.row, cell.col) ?? undefined);
    const anchor = cell && merged ? { row: merged.r1, col: merged.c1 } : cell;
    const hinted = anchor && !controller.editing && cellHint(controller, anchor.row, anchor.col, t.weldsheets.cellHints) ? anchor : null;
    setTipCell((h) => (h?.row === hinted?.row && h?.col === hinted?.col ? h : hinted));
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) {
      updateCursor(e);
      trackHover(e);
      return;
    }
    if (drag.kind === 'chart') {
      drag.preview = draggedChart(sheet, drag.chart, drag.handle, e.clientX - drag.startX, e.clientY - drag.startY);
      setChartPreview(drag.preview);
      return;
    }
    if (drag.kind === 'resize') {
      const delta = (drag.axis === 'col' ? e.clientX : e.clientY) - drag.startPos;
      drag.size = Math.max(drag.axis === 'col' ? 20 : 12, drag.startSize + delta);
      setResizeGhost(drag.size);
      return;
    }
    pointerRef.current = { clientX: e.clientX, clientY: e.clientY, mod: e.ctrlKey || e.metaKey };
    dragTo(drag, dragPointAt(e));
    if (scrollFrame.current === null) scrollFrame.current = requestAnimationFrame(() => autoScrollRef.current());
  };

  const dragTo = (drag: Exclude<Drag, { kind: 'resize' | 'chart' }>, { hit, x, y }: { hit: Hit; x: number; y: number }) => {
    const sel = controller.selection;
    switch (drag.kind) {
      case 'fill':
      case 'move':
      case 'moveDims':
        dragBlock(drag, { hit, x, y });
        return;
      case 'select': {
        const range = expandForMerges(rangeFrom(drag.anchor, hit));
        const ranges = drag.additive ? [...sel.ranges.slice(0, -1), range] : [range];
        controller.select({ ranges, active: drag.anchor, anchor: drag.anchor });
        return;
      }
      case 'columns':
        controller.select({ ...sel, ranges: [wholeColumns(drag.from, hit.col)] });
        return;
      case 'rows':
        controller.select({ ...sel, ranges: [wholeRows(drag.from, hit.row)] });
        return;
      case 'point': {
        const edit = controller.editing;
        if (!edit) return;
        const ref = referenceText(rangeFrom(drag.anchor, hit), sheet.name, controller.editSheetName);
        controller.updateEdit(edit.text.slice(0, drag.start) + ref + edit.text.slice(drag.end));
        drag.end = drag.start + ref.length;
        placeCaret(drag.end);
      }
    }
  };

  /** A fill, a moved block or moved headers following the pointer: where they would land, previewed. */
  const dragBlock = (drag: Extract<Drag, { kind: 'fill' | 'move' | 'moveDims' }>, { hit, x, y }: { hit: Hit; x: number; y: number }) => {
    const mod = pointerRef.current?.mod ?? false;
    if (drag.kind === 'fill') {
      drag.target = fillTarget(drag.source, hit.row, hit.col);
      drag.toggle = mod;
      setDragPreview({ range: drag.target, hint: controller.fillHint(drag.target, drag.toggle), dim: null });
      return;
    }
    if (drag.kind === 'move') {
      const s = drag.source;
      const top = clamp(hit.row - drag.grab.row, 0, sheet.rowCount - 1 - (s.r2 - s.r1));
      const left = clamp(hit.col - drag.grab.col, 0, sheet.colCount - 1 - (s.c2 - s.c1));
      drag.copy = mod;
      if (!drag.at && top === s.r1 && left === s.c1) return;
      drag.at = { row: top, col: left };
      setDragPreview({ range: { r1: top, c1: left, r2: top + s.r2 - s.r1, c2: left + s.c2 - s.c1 }, hint: null, dim: null });
      return;
    }
    const index = drag.axis === 'col' ? hit.col : hit.row;
    const live = dragLayout();
    const seg = (drag.axis === 'col' ? live.cols : live.rows).find((s) => s.index === index);
    const pos = drag.axis === 'col' ? x : y;
    const at = seg && pos > seg.start + seg.size / 2 ? index + 1 : index;
    if (index !== drag.down) drag.moved = true;
    drag.to = at >= drag.from && at <= drag.from + drag.count ? null : at;
    setDragPreview(drag.to === null ? null : { range: null, hint: null, dim: { axis: drag.axis, at: drag.to } });
  };

  const expandForMerges = (r: ReturnType<typeof rangeFrom>) => {
    let out = r;
    for (const m of sheet.merges) {
      if (m.r1 <= out.r2 && m.r2 >= out.r1 && m.c1 <= out.c2 && m.c2 >= out.c1) {
        out = { r1: Math.min(out.r1, m.r1), c1: Math.min(out.c1, m.c1), r2: Math.max(out.r2, m.r2), c2: Math.max(out.c2, m.c2) };
      }
    }
    return out;
  };

  const onPointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    pointerRef.current = null;
    stopAutoScroll();
    if (drag?.kind === 'fill' || drag?.kind === 'move' || drag?.kind === 'moveDims') {
      setDragPreview(null);
      dropDrag(drag);
      return;
    }
    if (drag?.kind === 'chart') {
      setChartPreview(null);
      // The chart as it is now (a co-editor may have changed it meanwhile), in its new place.
      const current = sheet.charts.find((c) => c.id === drag.chart.id);
      if (current && drag.preview && !samePlace(drag.preview, drag.chart)) {
        saveChart(controller, { ...current, anchor: drag.preview.anchor, width: drag.preview.width, height: drag.preview.height });
      }
      return;
    }
    if (drag?.kind === 'resize') {
      setResizeGhost(null);
      if (drag.size !== drag.startSize) {
        const indices = controller.selectedIndices(drag.axis).includes(drag.index) && isWholeAxisSelected(drag.axis) ? controller.selectedIndices(drag.axis) : [drag.index];
        controller.resize(drag.axis, indices, Math.round(drag.size));
      }
    }
  };

  /** Lets go of a fill, a moved block or moved headers. A press that never moved selects what it was on. */
  const dropDrag = (drag: Extract<Drag, { kind: 'fill' | 'move' | 'moveDims' }>) => {
    switch (drag.kind) {
      case 'fill':
        controller.fill(drag.target, drag.toggle);
        return;
      case 'move': {
        if (drag.at) {
          moveCells(controller, drag.source, drag.at.row, drag.at.col, drag.copy);
          return;
        }
        const merge = sheet.mergeAt(drag.down.row, drag.down.col);
        controller.select(cellSelection(merge?.r1 ?? drag.down.row, merge?.c1 ?? drag.down.col));
        return;
      }
      case 'moveDims':
        if (drag.to !== null) controller.moveDimsTo(drag.axis, drag.from, drag.count, drag.to);
        else if (!drag.moved) {
          const at = drag.down;
          const pos = drag.axis === 'col' ? { row: 0, col: at } : { row: at, col: 0 };
          controller.select({ ranges: [drag.axis === 'col' ? wholeColumns(at, at) : wholeRows(at, at)], active: pos, anchor: pos });
        }
    }
  };

  const isWholeAxisSelected = (axis: 'row' | 'col') =>
    controller.selection.ranges.every((r) => (axis === 'col' ? isWholeColumns(r) : isWholeRows(r)));

  const updateCursor = (e: React.PointerEvent<HTMLDivElement>) => {
    const { hit, x, y } = pointAt(e);
    // The mark where rows or columns are hidden: a press shows them again.
    const marker = controller.readOnly ? undefined : hiddenMarkerAt(layout, sheet, x, y);
    const unhide = marker?.axis === 'col' ? t.weldsheets.menu.unhideColumns : t.weldsheets.menu.unhideRows;
    const title = marker ? unhide : '';
    if (e.currentTarget.title !== title) e.currentTarget.title = title;
    e.currentTarget.style.cursor = marker ? 'pointer' : cursorAt(hit, x, y);
  };

  /** What a press at this point would do, as a cursor. */
  const cursorAt = (hit: Hit, x: number, y: number): string => {
    const onChart = chartUnder(hit, x, y);
    if (onChart) return chartCursor(onChart.handle, controller.readOnly);
    if (hit.resize) return hit.resize.axis === 'col' ? 'col-resize' : 'row-resize';
    if (hit.area !== 'cell') return onSelectedHeader(hit) ? 'grab' : 'default';
    if (onFillHandle(x, y)) return 'crosshair';
    return onSelectionEdge(x, y) ? 'grab' : 'cell';
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const { hit, x, y } = pointAt(e);
    const onChart = chartUnder(hit, x, y);
    if (onChart) {
      if (!controller.readOnly) controller.openPanel('chart');
      return;
    }
    if (hit.area === 'cell' && onFillHandle(x, y)) {
      controller.fillToAdjacent();
      return;
    }
    if (hit.resize) {
      // Fits the column or row to its contents; every selected one when it is part of the selection.
      const { axis, index } = hit.resize;
      const selected = controller.selectedIndices(axis);
      fitToData(controller, axis, isWholeAxisSelected(axis) && selected.includes(index) ? selected : [index], measureText);
      return;
    }
    if (hit.area === 'cell') controller.beginEdit();
  };

  const onContextMenuOpen = (e: React.MouseEvent<HTMLDivElement>) => {
    // The right button's press put the focus on the page around the grid: take
    // it back before the menu opens, so the menu hands it back here when it
    // closes and the keys (Ctrl+Z, arrows) keep working.
    activeInput()?.focus({ preventScroll: true });
    const { hit, x, y } = pointAt(e);
    const onChart = chartUnder(hit, x, y);
    if (onChart) {
      if (controller.commitAndStay()) controller.selectChart(onChart.chart.id);
      return;
    }
    // Right-clicking outside the selection selects what was clicked first: the
    // cell, or the whole row or column under a header, so the menu acts on it.
    const target = contextMenuSelection(controller.selection, hit);
    if (target && controller.commitAndStay()) controller.select(target);
  };

  // -------------------------------------------------------------------------
  // Keyboard, typing, clipboard (all on the textarea)
  // -------------------------------------------------------------------------

  const placeCaret = (pos: number) => {
    const text = controller.editing?.text;
    requestAnimationFrame(() => {
      const el = activeInput();
      // Typed on in the meantime (a barcode scanner, a fast typist): the caret is where it should be.
      if (!el || controller.editing?.text !== text) return;
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });
  };

  // Function and name suggestions, and the argument hint, for an in-cell edit (the formula bar has its own).
  const assist = useFormulaAssist(controller, editing?.origin === 'cell' ? editing.text : null, caret, (text, pos) => {
    controller.updateEdit(text);
    placeCaret(pos);
  });

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    // The browser pastes on its own (the paste event below); remember it was Ctrl+Shift+V.
    pasteValues.current = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v';
    if (controller.selectedChart && !controller.editing && handleChartKey(e)) {
      e.preventDefault();
      return;
    }
    if (assist.onKeyDown(e)) return;
    const handled = controller.editing ? handleEditKey(controller, e) : handleGridKey(controller, e, pageRows());
    if (handled) e.preventDefault();
  };

  /**
   * Keys while a chart is picked: Delete removes it, Enter opens its editor,
   * Escape puts it down. Typing does not start a cell edit; other keys (arrows)
   * go back to the cells.
   */
  const handleChartKey = (e: React.KeyboardEvent): boolean => {
    const id = controller.selectedChart!;
    if (e.key === 'Escape') controller.selectChart(null);
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (!controller.readOnly) removeChart(controller, id);
    } else if (e.key === 'Enter') {
      if (!controller.readOnly) controller.openPanel('chart');
    } else return e.key.length === 1 && !e.ctrlKey && !e.metaKey;
    return true;
  };

  const pageRows = () => Math.max(1, Math.floor(viewH / sheet.rows.defaultSize) - 1);

  const onChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    // With a chart picked, typing (an IME's too) is not a cell edit.
    if (controller.selectedChart && !controller.editing) return;
    const text = e.target.value;
    const pos = e.target.selectionStart ?? text.length;
    setCaret(pos);
    assist.noteTyping(text, pos);
    if (controller.editing) controller.updateEdit(text, 'cell');
    else controller.beginEdit({ text });
  };

  const onCopy = (e: React.ClipboardEvent<HTMLTextAreaElement>, cut = false) => {
    if (controller.editing) return;
    // A read-only sheet cannot give its cells away: cutting copies.
    const payload = copySelection(controller, cut && !controller.readOnly);
    e.clipboardData.setData('text/plain', payload.text);
    e.clipboardData.setData('text/html', payload.html);
    e.preventDefault();
  };

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    if (controller.editing) return;
    const valuesOnly = pasteValues.current;
    pasteValues.current = false;
    pasteInto(controller, e.clipboardData.getData('text/plain'), e.clipboardData.getData('text/html') || null, valuesOnly);
    e.preventDefault();
  };

  // -------------------------------------------------------------------------
  // Editor placement
  // -------------------------------------------------------------------------

  const active = editing ?? controller.selection.active;
  const activeMerge = sheet.mergeAt(active.row, active.col);
  const editRect = rangeRect(layout, sheet, activeMerge ?? { r1: active.row, c1: active.col, r2: active.row, c2: active.col });
  const editStyle = controller.engine.workbook.style(sheet, active.row, active.col);
  const editorVisible = !!editing;
  // A value being changed keeps its side of the cell; new text and formulas are typed from the left.
  const editedValue = editing && !editing.replace && !editing.text.startsWith('=') ? controller.engine.getValue(sheet.id, active.row, active.col) : null;
  const editor = editing
    ? editorBox(editing.text, editRect, editStyle, horizontalAlign(editStyle, editedValue), { room: size.height - editRect.y, left: headerW, right: size.width })
    : null;
  const addRowsTop = canAddRows ? rowTop(layout, sheet, sheet.rowCount) : size.height;

  // The chip of the connected table the active cell is in, on the table's top edge
  // (over the column headers when the table starts at the top).
  const activeTable = edit ? undefined : controller.dataTableAt(controller.selection.active.row, controller.selection.active.col);
  const chipPlace = (() => {
    if (!activeTable) return null;
    const { r1, c1, r2 } = activeTable.range;
    const top = rowTop(layout, sheet, r1) - TABLE_CHIP_HEIGHT;
    if (rowTop(layout, sheet, r2) + sheet.rows.sizeOf(r2) <= COL_HEADER_HEIGHT || top >= size.height) return null;
    return { top: Math.max(0, top), left: Math.max(headerW + 2, colLeft(layout, sheet, c1)), height: TABLE_CHIP_HEIGHT };
  })();

  const addRows = (e: React.FormEvent) => {
    e.preventDefault();
    const count = Number.parseInt(addRowsCount, 10);
    if (Number.isNaN(count) || count <= 0) {
      setAddRowsCount(ADD_ROWS_DEFAULT);
      return;
    }
    if (!controller.commitAndStay()) return;
    controller.addRows(count);
    editorRef.current?.focus({ preventScroll: true });
  };

  /** The add-rows bar and the headers are not in the scroller: wheel turns over them still scroll the grid. */
  const scrollBy = (e: React.WheelEvent) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop += e.deltaY;
    el.scrollLeft += e.deltaX;
  };

  // The comment card's cell: the new comment's, else the active cell's thread (not while that cell is being typed in).
  const commentCell = (() => {
    if (!commentCard) return null;
    const draft = controller.commentDraft;
    if (draft) return draft.tabId === controller.activeSheetId ? cellRect(draft.row, draft.col) : null;
    const thread = edit ? null : controller.pickedThread();
    return thread?.comment.cell ? cellRect(thread.comment.cell.row, thread.comment.cell.col) : null;
  })();

  const hint = visibleHint(controller, {
    // Not beside an open cell menu, which covers part of it.
    pointer: cellMenu ? null : tipCell,
    busy: !!edit || !!dragRef.current || !!cellMenu,
    strings: t.weldsheets.cellHints,
    cellRect,
    view: { ...size, headerW },
  });

  return (
    // The headers' colour shows where the canvas stops short of a scrollbar.
    <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden bg-muted select-none" data-testid="sheet-grid" data-sheet-grid="">
      <canvas ref={canvasRef} className="pointer-events-none absolute left-0 top-0" aria-hidden />
      <GridContextMenu controller={controller} onCreatePivot={onCreatePivot}>
        <div
          className="absolute inset-0"
          style={{ cursor: 'cell' }}
          onWheel={(e) => {
            if (!scrollerRef.current?.contains(e.target as Node)) scrollBy(e);
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => {
            setHoverCell(null);
            setTipCell(null);
          }}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenuOpen}
          role="grid"
          // Focusable as the grid it is; the keyboard itself stays in the cell editor inside it.
          tabIndex={-1}
          aria-rowcount={sheet.rowCount}
          aria-colcount={sheet.colCount}
          aria-label={sheet.name}
        >
          {/* Under the column letters and beside the row numbers, so its scrollbars don't run over them. */}
          <div ref={scrollerRef} className="absolute bottom-0 right-0 overflow-auto" style={{ top: COL_HEADER_HEIGHT, left: headerW }} onScroll={onScroll}>
            <div style={{ width: frozenW + physicalScrollSize(content.width), height: frozenH + physicalScrollSize(content.height) }} />
          </div>
        </div>
      </GridContextMenu>
      {activeTable && chipPlace && (
        <TableChip
          label={tableLabels?.[activeTable.id] ?? t.weldsheets.dataSources.table}
          style={chipPlace}
          readOnly={controller.readOnly}
          filtered={controller.tableFiltered(activeTable.id)}
          onPick={() => controller.selectDataTable(activeTable.id)}
          onAction={(action) => controller.requestTableAction(activeTable.id, action)}
          onToggleFilter={() => controller.toggleTableFilter(activeTable.id)}
          onOpenChange={(open) => {
            chipMenuOpen.current = open;
          }}
          onClosed={() => editorRef.current?.focus({ preventScroll: true })}
        />
      )}
      {addRowsTop < size.height && (
        <form
          onSubmit={addRows}
          onWheel={scrollBy}
          className="absolute z-10 flex items-center gap-2 text-sm text-muted-foreground"
          style={{ top: addRowsTop, left: headerW + 12, height: ADD_ROWS_HEIGHT }}
          data-testid="add-rows"
        >
          <Button type="submit" variant="outline" size="sm" className="h-7">
            {t.weldsheets.editor.addRows}
          </Button>
          <Input
            type="number"
            min={1}
            max={MAX_ROWS - sheet.rowCount}
            value={addRowsCount}
            onChange={(e) => setAddRowsCount(e.target.value)}
            aria-label={t.weldsheets.editor.addRowsCount}
            className="h-7 w-24"
          />
          <span>{t.weldsheets.editor.addRowsSuffix}</span>
        </form>
      )}
      <textarea
        ref={editorRef}
        rows={editor?.rows ?? 1}
        value={edit ? edit.text : ''}
        onChange={onChange}
        onKeyDown={onKeyDown}
        onKeyUp={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onClick={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
        onCopy={(e) => onCopy(e)}
        onCut={(e) => onCopy(e, true)}
        onPaste={onPaste}
        spellCheck={false}
        autoComplete="off"
        data-sheet-editor=""
        aria-label={controller.barText(active.row, active.col)}
        aria-describedby={hint ? HINT_ID : undefined}
        className={cn(
          'absolute z-10 resize-none overflow-hidden whitespace-pre-wrap break-words border-2 bg-background px-[3px] text-foreground outline-none',
          EDITOR_FRAME_CLASS,
          editorVisible && !editStyle?.color && defaultTextClass(editStyle?.fill),
        )}
        style={
          editor
            ? {
                left: editor.left,
                top: editRect.y - 1,
                minWidth: editRect.w + 2,
                minHeight: editRect.h + 2,
                height: 'auto',
                font: fontFor(editStyle),
                ...editor.style,
                color: ownTextColor(editStyle?.color, editStyle?.fill, themeRef.current?.dark ?? false),
                backgroundColor: editStyle?.fill,
              }
            : { left: clamp(editRect.x, 0, Math.max(0, size.width - 2)), top: clamp(editRect.y, 0, Math.max(0, size.height - 2)), width: 1, height: 1, opacity: 0, padding: 0, border: 0 }
        }
      />
      {cellMenu?.kind === 'filter' && sheet.filter && (
        <FilterMenu controller={controller} col={cellMenu.col} rect={cellRect(cellMenu.row, cellMenu.col)} onClose={() => setCellMenu(null)} />
      )}
      {cellMenu?.kind === 'list' && (
        <ListMenu controller={controller} row={cellMenu.row} col={cellMenu.col} rect={cellRect(cellMenu.row, cellMenu.col)} onClose={() => setCellMenu(null)} />
      )}
      {hint && <CellHintTooltip text={hint.text} rect={hint.rect} width={size.width} height={size.height} />}
      {commentCard && (
        <FloatingCommentCard cell={commentCell} view={{ ...size, headerW }} onWheel={scrollBy}>
          {commentCard}
        </FloatingCommentCard>
      )}
      <FloatingAskCard
        cell={cellRect(controller.selection.active.row, controller.selection.active.col)}
        covered={[commentCell, edit]}
        view={{ ...size, headerW }}
        onWheel={scrollBy}
      >
        {askCard}
      </FloatingAskCard>
      {editorVisible && (
        <CellAssistPopup
          assist={assist}
          controller={controller}
          cell={{ left: editRect.x, top: editRect.y, bottom: editRect.y + (editor?.height ?? editRect.h) }}
          view={size}
        />
      )}
    </div>
  );
}

/**
 * How the cell editor holds `text`, its first line where the grid draws it.
 * Wrapped text keeps the cell's width and line breaks, and the editor grows
 * down (`view.room` is what is left of the grid there); other text runs on
 * over the cells beside it, away from the side it is aligned to, and wraps
 * where the cells in view end (`view.left`, `view.right`).
 */
function editorBox(
  text: string,
  rect: Rect,
  style: CellStyle | undefined,
  align: HAlign,
  view: { room: number; left: number; right: number },
): { rows: number; height: number; left: number; style: React.CSSProperties } {
  const measurer = { measureText: (t: string) => ({ width: measureText(t, style) }) };
  const wrapped = style?.wrap === 'wrap';
  const place = wrapped ? { left: rect.x - 1, width: rect.w + 2 } : runOn(rect, align, measureEditor(text, style) + 16, view);
  // The editor's borders and padding leave exactly the width the grid wraps to.
  const rows = wrapLines(measurer, text, place.width - 10).length;
  const { px, lineHeight, top: wrappedTop } = wrappedBox(rect.h, rows, style);
  const top = wrapped ? wrappedTop : textBaseline({ y: 0, h: rect.h }, style) - px * 0.85;
  return {
    rows,
    height: Math.max(rect.h, top + rows * lineHeight),
    left: place.left,
    // A line box puts its text a little lower than the grid does, and the border already takes a pixel of the top.
    style: {
      width: place.width,
      maxHeight: Math.max(rect.h + 2, view.room),
      lineHeight: `${lineHeight}px`,
      paddingTop: Math.max(0, top - 1 - px * 0.12),
      textAlign: align,
      fieldSizing: 'content',
    },
  };
}

/** Where an editor `needed` wide goes: over its cell, and past it on the side its text is not aligned to (both sides when centred). */
function runOn(rect: Rect, align: HAlign, needed: number, view: { left: number; right: number }): { left: number; width: number } {
  const room = align === 'right' ? 600 : Math.min(600, view.right - rect.x + 1);
  const width = Math.max(rect.w + 2, Math.min(room, needed));
  const extra = width - (rect.w + 2);
  const over = { left: 0, center: extra / 2, right: extra }[align];
  const left = rect.x - 1 - over;
  if (over === 0 || left >= view.left) return { left, width };
  // No room on the left: right-aligned text wraps there, centred text moves over.
  const kept = Math.min(rect.x - 1, view.left);
  return { left: kept, width: align === 'right' ? rect.x + rect.w + 1 - kept : width };
}

function measureEditor(text: string, style: Parameters<typeof fontFor>[0]): number {
  return Math.max(...text.split('\n').map((line) => measureText(line, style)));
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

/**
 * The hint to show: of the cell under the pointer, else of the selected one (what a keyboard user reaches).
 * Not while editing or dragging out a selection (it would cover what that spans), and not for a cell scrolled out of view.
 */
function visibleHint(
  controller: SheetController,
  opts: {
    pointer: CellPos | null;
    busy: boolean;
    strings: CellHintStrings;
    cellRect: (row: number, col: number) => Rect;
    view: { width: number; height: number; headerW: number };
  },
): { text: string; rect: Rect } | null {
  const at = opts.pointer ?? (opts.busy ? null : selectedHintCell(controller));
  const text = at && cellHint(controller, at.row, at.col, opts.strings);
  if (!at || !text) return null;
  const rect = opts.cellRect(at.row, at.col);
  const { width, height, headerW } = opts.view;
  const inView = rect.y >= COL_HEADER_HEIGHT && rect.y < height && rect.x + rect.w > headerW && rect.x < width;
  return inView ? { text, rect } : null;
}

/** A cell's hint under it, or above it when there is no room below; kept inside the grid's width. */
function CellHintTooltip({ text, rect, width, height }: { text: string; rect: Rect; width: number; height: number }) {
  const below = rect.y + rect.h + 64 <= height;
  return (
    <div
      id={HINT_ID}
      role="tooltip"
      className="pointer-events-none absolute z-20 max-w-64 rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      style={{
        left: clamp(rect.x, 4, Math.max(4, width - 268)),
        ...(below ? { top: rect.y + rect.h + 4 } : { top: rect.y - 4, transform: 'translateY(-100%)' }),
      }}
    >
      {text}
    </div>
  );
}

/** Pixels a frame to scroll a drag held at `p`, before `lo` (back) or within a few pixels of `hi` (on): faster further out. */
function edgeSpeed(p: number, lo: number, hi: number): number {
  if (p < lo) return -Math.min(60, Math.ceil((lo - p) / 3) + 2);
  if (p > hi - 4) return Math.min(60, Math.ceil((p - hi + 4) / 3) + 2);
  return 0;
}

function chartCursor(handle: ChartHandle | undefined, readOnly: boolean): string {
  if (readOnly) return 'default';
  return handle ? HANDLE_CURSOR[handle] : 'move';
}

function drawResizeGhost(ctx: CanvasRenderingContext2D, layout: GridLayout, size: number, drag: Drag | null, theme: GridTheme): void {
  if (!drag || drag.kind !== 'resize') return;
  const segments = drag.axis === 'col' ? layout.cols : layout.rows;
  const seg = segments.find((s) => s.index === drag.index);
  if (!seg) return;
  ctx.fillStyle = theme.selectionBorder;
  if (drag.axis === 'col') ctx.fillRect(seg.start + size - 1, 0, 2, layout.height);
  else ctx.fillRect(0, seg.start + size - 1, layout.width, 2);
}
