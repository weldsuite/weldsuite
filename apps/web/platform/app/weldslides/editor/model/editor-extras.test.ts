import { describe, expect, it } from 'vitest';
import { cellStoryAt } from '@weldsuite/docs-engine';
import { chartOf, chartRows, newPresentation } from '@weldsuite/slides-engine';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { SlidesController } from './slides-controller';
import { newShape } from './shapes';
import { CHART_TYPE_LIST, gridLimits, newChart, parseCell, sampleRows, tidyRows } from './charts';
import { cropByHandle, cropSideBox, fullSize, keepInPlace, panCrop, uncropBox, NO_CROP, type CropBox } from './crop';
import { layoutUses } from './design';

const measurer: TextMeasurer = {
  measure: (text) => text.length * 6,
  metrics: (font) => ({ ascent: font.size * 0.8, descent: font.size * 0.2 }),
};

const controller = () => new SlidesController(newPresentation().toSnapshot(), { measurer, userId: 'u1' });

function cellText(ctl: SlidesController, table: string, row: number, col: number): string {
  const story = cellStoryAt(ctl.p.text, table, row, col);
  const s = story ? ctl.p.text.stories.get(story) : undefined;
  return s ? s.text().replace(/\n$/, '') : '';
}

describe('tables', () => {
  it('inserts a table, types into cells, tabs between them and adds a row past the last cell', () => {
    const ctl = controller();
    const id = ctl.insertTable({ type: 'table', x: 100, y: 100, w: 300, h: 100 }, 2, 2)!;
    expect(ctl.element(id)?.type).toBe('table');
    expect(ctl.editingCell()).toEqual({ table: id, row: 0, col: 0 });
    ctl.typeText('a');
    ctl.moveCell(1);
    ctl.typeText('b');
    ctl.moveCell(1);
    ctl.typeText('c');
    ctl.moveCell(-1);
    expect(ctl.editingCell()).toEqual({ table: id, row: 0, col: 1 });
    expect(cellText(ctl, id, 0, 0)).toBe('a');
    expect(cellText(ctl, id, 0, 1)).toBe('b');
    expect(cellText(ctl, id, 1, 0)).toBe('c');
    ctl.startEditingCell(id, 1, 1);
    ctl.moveCell(1);
    expect(ctl.p.text.tables.get(id)?.rows).toHaveLength(3);
    expect(ctl.editingCell()).toEqual({ table: id, row: 2, col: 0 });
  });

  it('inserts and deletes rows and columns, and undoes them', () => {
    const ctl = controller();
    const id = ctl.insertTable({ type: 'table', x: 100, y: 100, w: 300, h: 100 }, 2, 2)!;
    ctl.insertTableRow('below');
    expect(ctl.p.text.tables.get(id)?.rows).toHaveLength(3);
    ctl.insertTableCol('right');
    expect(ctl.p.text.tables.get(id)?.cols).toHaveLength(3);
    ctl.deleteTableDims('col');
    expect(ctl.p.text.tables.get(id)?.cols).toHaveLength(2);
    ctl.undo();
    expect(ctl.p.text.tables.get(id)?.cols).toHaveLength(3);
  });

  it('merges and splits cells, and formats a range', () => {
    const ctl = controller();
    const id = ctl.insertTable({ type: 'table', x: 100, y: 100, w: 300, h: 100 }, 2, 2)!;
    ctl.setCellRange({ table: id, r1: 0, c1: 0, r2: 0, c2: 1 });
    expect(ctl.canMergeCells()).toBe(true);
    ctl.mergeTableCells();
    const key = Object.keys(ctl.p.text.tables.get(id)?.cells ?? {})[0]!;
    expect(ctl.p.text.tables.get(id)?.cells?.[key]?.colSpan).toBe(2);
    ctl.startEditingCell(id, 0, 0);
    expect(ctl.canSplitCell()).toBe(true);
    ctl.splitTableCell();
    expect(Object.values(ctl.p.text.tables.get(id)?.cells ?? {}).some((c) => (c.colSpan ?? 1) > 1)).toBe(false);
    ctl.setCellRange({ table: id, r1: 1, c1: 0, r2: 1, c2: 1 });
    ctl.formatTableCells({ background: '#ff0000' });
    expect(Object.values(ctl.p.text.tables.get(id)?.cells ?? {}).filter((c) => c.background === '#ff0000')).toHaveLength(2);
  });

  it('resizes a column', () => {
    const ctl = controller();
    const id = ctl.insertTable({ type: 'table', x: 100, y: 100, w: 300, h: 100 }, 2, 2)!;
    const before = ctl.p.text.tables.get(id)!.cols.map((c) => c.width);
    ctl.resizeTableColumn(id, 0, 20);
    const after = ctl.p.text.tables.get(id)!.cols.map((c) => c.width);
    expect(after[0]).toBeCloseTo(before[0]! + 20);
    expect(after[1]).toBeCloseTo(before[1]! - 20);
  });
});

describe('charts', () => {
  it('inserts a chart of each type and edits its data and look', () => {
    const ctl = controller();
    for (const type of CHART_TYPE_LIST) {
      const id = ctl.insertChart(type, { category: 'Category', series: 'Series' });
      expect(chartOf(ctl.element(id!)?.chart)?.chart.type).toBe(type);
    }
    const id = ctl.insertChart('column', { category: 'Category', series: 'Series' })!;
    ctl.setChartTable(id, [
      ['Q', 'Sales'],
      ['Q1', 10],
      ['Q2', 20],
    ]);
    expect(chartRows(ctl.element(id)!.chart as never)).toEqual([
      ['', 'Sales'],
      ['Q1', 10],
      ['Q2', 20],
    ]);
    ctl.setChartLook(id, { type: 'bar', title: 'Sales', stacking: 'stacked' });
    const chart = chartOf(ctl.element(id)!.chart)!.chart;
    expect(chart).toMatchObject({ type: 'bar', title: 'Sales', stacking: 'stacked' });
    ctl.undo();
    expect(chartOf(ctl.element(id)!.chart)!.chart.type).toBe('column');
  });

  it('parses and tidies grid cells', () => {
    expect(parseCell(' 12,5 ')).toBe(12.5);
    expect(parseCell('')).toBeNull();
    expect(parseCell('1st')).toBe('1st');
    expect(tidyRows([['a', 'b'], [1, 2], [null, null], [null]])).toEqual([
      ['a', 'b'],
      [1, 2],
    ]);
    expect(gridLimits().cols).toBe(11);
    expect(sampleRows('pie', { category: 'C', series: 'S' })[0]).toHaveLength(2);
    expect(newChart('line', { width: 960, height: 540 }, { category: 'C', series: 'S' }).type).toBe('chart');
  });
});

describe('crop', () => {
  const box: CropBox = { x: 100, y: 100, w: 200, h: 100, crop: { ...NO_CROP } };

  it('crops from a handle, keeps the opposite edge and cannot go past the image', () => {
    const next = cropByHandle(box, 'e', -50, 0);
    expect(next.w).toBe(150);
    expect(next.x).toBe(100);
    expect(next.crop.r).toBeCloseTo(0.25);
    const padded = cropByHandle(box, 'e', 80, 0);
    expect(padded.crop.r).toBeLessThanOrEqual(0);
    expect(fullSize(next).w).toBeCloseTo(200);
  });

  it('pans the image under the frame and restores it', () => {
    const cropped = cropByHandle(cropByHandle(box, 'w', 40, 0), 'e', -40, 0);
    const panned = panCrop(cropped, 20, 0);
    expect(panned.w).toBe(cropped.w);
    expect(panned.crop.l).toBeLessThan(cropped.crop.l);
    const restored = uncropBox(cropped);
    expect(restored.w).toBeCloseTo(200);
    expect(restored.x).toBeCloseTo(100);
  });

  it('sets one side from a percentage', () => {
    const next = cropSideBox(box, 'l', 25);
    expect(next.crop.l).toBe(0.25);
    expect(next.w).toBe(150);
    expect(next.x).toBe(150);
  });

  it('keeps the uncut edge in place on screen when the picture is turned', () => {
    const turned = cropByHandle(box, 'w', 40, 0);
    const fixed = keepInPlace(box, turned, 90);
    // The right edge midpoint, rotated about each box's own centre, is where it was.
    const edge = (b: CropBox) => {
      const [cx, cy] = [b.x + b.w / 2, b.y + b.h / 2];
      const [dx, dy] = [b.w / 2, 0];
      return [cx - dy, cy + dx];
    };
    const [ax, ay] = edge(box);
    const [bx, by] = edge(fixed);
    expect(bx).toBeCloseTo(ax);
    expect(by).toBeCloseTo(ay);
  });

  it('crops a picture through the controller as one undo step', () => {
    const ctl = controller();
    const [id] = ctl.insert([{ type: 'picture', x: 100, y: 100, w: 200, h: 100, src: 'a.png' } as never]);
    ctl.setCrop(id!, cropByHandle({ x: 100, y: 100, w: 200, h: 100, crop: { ...NO_CROP } }, 'e', -50, 0));
    expect(ctl.element(id!)?.crop?.r).toBeCloseTo(0.25);
    ctl.resetCrop(id!);
    expect(ctl.element(id!)?.crop).toBeFalsy();
    ctl.replacePicture(id!, 'b.png');
    expect(ctl.element(id!)?.src).toBe('b.png');
  });
});

describe('slide master', () => {
  it('opens the master view, edits a layout and leaves', () => {
    const ctl = controller();
    ctl.openMaster();
    expect(ctl.masterMode).toBe(true);
    const design = ctl.designId!;
    const before = ctl.topLevel().length;
    ctl.insert([newShape('rect', { x: 10, y: 10, w: 50, h: 50 })]);
    expect(ctl.p.elements(design)).toHaveLength(before + 1);
    ctl.undo();
    expect(ctl.p.elements(design)).toHaveLength(before);
    ctl.closeMaster();
    expect(ctl.masterMode).toBe(false);
  });

  it('adds, duplicates, renames and deletes layouts, moving slides off a deleted one', () => {
    const ctl = controller();
    ctl.openMaster();
    const master = ctl.openMasterNode()!;
    const count = ctl.p.layouts(master.id).length;
    const added = ctl.addLayout()!;
    expect(ctl.p.layouts(master.id)).toHaveLength(count + 1);
    ctl.renameLayout(added, ' Mine ');
    expect(ctl.p.get(added, 'layout')?.name).toBe('Mine');
    const copy = ctl.duplicateLayout(added)!;
    expect(ctl.p.layouts(master.id)).toHaveLength(count + 2);
    ctl.closeMaster();
    ctl.setLayout(added);
    expect(layoutUses(ctl.p, added)).toBeGreaterThan(0);
    ctl.openMaster();
    expect(ctl.deleteLayout(added)).toBe(true);
    expect(layoutUses(ctl.p, added)).toBe(0);
    expect(ctl.p.get(copy, 'layout')).toBeDefined();
    expect(ctl.slide?.layout).not.toBe(added);
  });

  it('is read-only on a phone, and back after', () => {
    const ctl = controller();
    ctl.setCompact(true);
    expect(ctl.readOnly).toBe(true);
    const before = ctl.topLevel().length;
    ctl.insert([newShape('rect', { x: 10, y: 10, w: 50, h: 50 })]);
    expect(ctl.topLevel()).toHaveLength(before);
    ctl.setCompact(false);
    expect(ctl.readOnly).toBe(false);
  });
});
