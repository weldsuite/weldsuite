import { parseRange, readValues, resolveRef, valuesOp, type Op, type Range } from '@weldsuite/sheets-engine';
import type { CellRef, WorkChangeVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import type { SheetController } from '@/app/weldsheets/editor/model/sheet-controller';

type Cells = NonNullable<WorkChangeVisual['before']>;

/** The tab a place names; without one the tab on screen for a link, else the first one that shows. */
function tabOf(controller: SheetController, name: string | undefined) {
  const { workbook } = controller.engine;
  if (name) return workbook.getSheetByName(name);
  return controller.sheet ?? workbook.sheets.find((s) => !s.props.hidden);
}

/** The cells a place is, or null when its tab is gone or it is no range. */
export function placeIn(controller: SheetController, at: Partial<CellRef>): { sheetId: string; range: Range } | null {
  const tab = tabOf(controller, at.tab);
  if (!tab || !at.range) return null;
  const range = parseRange(at.range) ?? resolveRef(controller.engine, at.range, tab.id)?.range;
  return range ? { sheetId: tab.id, range } : null;
}

/** Points at cells in an open sheet, as the agent. False when they are not there (anymore). */
export function pointAtCells(controller: SheetController, places: readonly Partial<CellRef>[], agentName: string): boolean {
  const found = places.flatMap((at) => placeIn(controller, at) ?? []);
  const [first] = found;
  if (!first) return false;
  controller.pointAt({
    sheetId: first.sheetId,
    name: agentName,
    ranges: found.filter((at) => at.sheetId === first.sheetId).map((at) => at.range),
  });
  return true;
}

const text = (value: Cells[number][number] | undefined) => String(value ?? '');

interface Edit {
  at: { sheetId: string; range: Range };
  now: Cells;
  next: Cells;
}

/**
 * Whether the cells still hold what the chat last put there: nobody changed
 * them since. `edits` come in the order they are put back, so a cell written
 * twice only has to hold what the last write left.
 */
function untouched(controller: SheetController, edits: readonly Edit[]): boolean {
  const seen = new Set<string>();
  return edits.every(({ at, now }) => {
    const { r1, c1 } = at.range;
    const width = Math.max(1, ...now.map((row) => row.length));
    const range = { r1, c1, r2: r1 + now.length - 1, c2: c1 + width - 1 };
    const { values, formulas } = readValues(controller.engine, at.sheetId, range, now.length * width);
    return now.every((row, r) =>
      row.every((cell, c) => {
        const key = `${at.sheetId}:${r1 + r}:${c1 + c}`;
        if (seen.has(key)) return true;
        seen.add(key);
        return text(formulas[r]?.[c] ?? values[r]?.[c]) === text(cell);
      }),
    );
  });
}

export type ChangeOutcome = 'done' | 'changed-since' | 'read-only' | 'gone';

/**
 * Puts the cells of a change back (`before`), or in again (`after`), as this
 * person's own edit: it goes to everyone in the sheet and into the undo
 * history. Refused when someone changed the cells since.
 */
export function putCells(controller: SheetController, changes: readonly WorkChangeVisual[], to: 'before' | 'after'): ChangeOutcome {
  if (controller.readOnly) return 'read-only';
  const from = to === 'before' ? 'after' : 'before';
  // Undone last first, so cells written twice end as they were before the first.
  const ordered = to === 'before' ? [...changes].reverse() : changes;
  const edits = ordered.flatMap((change): Edit[] => {
    const at = placeIn(controller, change);
    const { after } = change;
    // The agent may write rows of different lengths; what the cells held comes
    // as a full rectangle. Only cells it wrote are put back or compared.
    const before = change.before?.map((row, r) => row.slice(0, after?.[r]?.length ?? 0));
    const contents = { before, after };
    const [now, next] = [contents[from], contents[to]];
    return at && now && next ? [{ at, now, next }] : [];
  });
  if (edits.length === 0 || edits.length < changes.length) return 'gone';
  if (!untouched(controller, edits)) return 'changed-since';
  const ops = edits.map(({ at, next }) => valuesOp(at.sheetId, { row: at.range.r1, col: at.range.c1 }, next));
  const [only] = ops;
  const op: Op = only && ops.length === 1 ? only : { type: 'batch', ops };
  return controller.apply(op) ? 'done' : 'gone';
}
