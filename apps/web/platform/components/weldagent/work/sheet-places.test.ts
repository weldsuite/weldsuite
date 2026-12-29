import { describe, expect, it } from 'vitest';
import { EN_LOCALE, valuesOp } from '@weldsuite/sheets-engine';
import type { WorkChangeVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { SheetController } from '@/app/weldsheets/editor/model/sheet-controller';
import { placeIn, pointAtCells, putCells } from './sheet-places';

function make(rows: (string | number | null)[][]) {
  const controller = new SheetController(null, { locale: EN_LOCALE, formulaLocale: { decimal: '.' } });
  controller.apply(valuesOp(controller.activeSheetId, { row: 0, col: 0 }, rows));
  return controller;
}

const value = (controller: SheetController, row: number, col: number) =>
  controller.engine.getValue(controller.activeSheetId, row, col);

const change = (range: string, before: WorkChangeVisual['before'], after: WorkChangeVisual['after']): WorkChangeVisual => ({
  type: 'work-change',
  changeId: 'chg_1',
  kind: 'sheet',
  id: 'sht_1',
  title: 'Renewals',
  range,
  before,
  after,
});

describe('placeIn', () => {
  it('finds cells on the tab on screen, and nothing on a tab that is gone', () => {
    const controller = make([['a']]);
    expect(placeIn(controller, { range: 'B2:C9' })).toMatchObject({ range: { r1: 1, c1: 1, r2: 8, c2: 2 } });
    expect(placeIn(controller, { range: 'B2', tab: 'Gone' })).toBeNull();
  });
});

describe('pointAtCells', () => {
  it('points as the agent', () => {
    const controller = make([['a']]);
    expect(pointAtCells(controller, [{ range: 'A1' }, { range: 'C3' }], 'Ticket triage')).toBe(true);
    expect(controller.pointer?.name).toBe('Ticket triage');
    expect(controller.pointer?.ranges).toHaveLength(2);
    expect(pointAtCells(controller, [{ range: 'A1', tab: 'Gone' }], 'Ticket triage')).toBe(false);
  });
});

describe('putCells', () => {
  it('puts cells back and in again', () => {
    const controller = make([['Price'], [3200]]);
    const changes = [change('A2', [[3900]], [[3200]])];
    expect(putCells(controller, changes, 'before')).toBe('done');
    expect(value(controller, 1, 0)).toBe(3900);
    expect(putCells(controller, changes, 'after')).toBe('done');
    expect(value(controller, 1, 0)).toBe(3200);
  });

  it('puts a formula back as a formula', () => {
    const controller = make([[2], [3], [99]]);
    expect(putCells(controller, [change('A3', [['=A1+A2']], [[99]])], 'before')).toBe('done');
    expect(value(controller, 2, 0)).toBe(5);
  });

  it('undoes the last of two writes to one cell first', () => {
    const controller = make([['third']]);
    const changes = [change('A1', [['first']], [['second']]), change('A1', [['second']], [['third']])];
    expect(putCells(controller, changes, 'before')).toBe('done');
    expect(value(controller, 0, 0)).toBe('first');
  });

  it('leaves cells alone that someone changed since', () => {
    const controller = make([[4000]]);
    expect(putCells(controller, [change('A1', [[3900]], [[3200]])], 'before')).toBe('changed-since');
    expect(value(controller, 0, 0)).toBe(4000);
  });

  it('leaves the cells beside a short row to whoever fills them', () => {
    const controller = make([[1, 2], [3]]);
    const changes = [change('A1:B2', [[7, 8], [9, null]], [[1, 2], [3]])];
    controller.apply(valuesOp(controller.activeSheetId, { row: 1, col: 1 }, [['theirs']]));
    expect(putCells(controller, changes, 'before')).toBe('done');
    expect(value(controller, 1, 0)).toBe(9);
    expect(value(controller, 1, 1)).toBe('theirs');
    expect(putCells(controller, changes, 'after')).toBe('done');
    expect(value(controller, 1, 1)).toBe('theirs');
  });

  it('says so when the sheet is view only or its tab is gone', () => {
    const controller = make([[3200]]);
    const one = change('A1', [[3900]], [[3200]]);
    expect(putCells(controller, [{ ...one, tab: 'Gone' }], 'before')).toBe('gone');
    controller.setReadOnly(true);
    expect(putCells(controller, [one], 'before')).toBe('read-only');
  });
});
