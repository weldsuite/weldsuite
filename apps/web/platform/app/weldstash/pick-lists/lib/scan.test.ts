import { describe, expect, it, vi } from 'vitest';
import type { PickLine } from './picking';
import { applyScan, forgetLine, type ConfirmLine, type ScanState } from './scan';

function line(id: string, overrides: Partial<PickLine> = {}): PickLine {
  return {
    id,
    pickListId: 'pl_1',
    productId: `prd_${id}`,
    name: `Item ${id}`,
    sku: `SKU-${id}`,
    locationCode: 'A-01',
    quantityRequired: 2,
    status: 'pending',
    pickSequence: Number(id.replace(/\D/g, '')) || 1,
    ...overrides,
  };
}

const empty: ScanState = { counts: {}, codes: {} };
const ok: ConfirmLine = vi.fn(async () => ({}));
const mismatch = () => Object.assign(new Error('no'), { body: { error: { details: { code: 'SCAN_MISMATCH' } } } });

describe('applyScan', () => {
  it('ignores an empty scan', async () => {
    const result = await applyScan([line('1')], '  ', empty, ok);
    expect(result.outcome.kind).toBe('empty');
  });

  it('counts a SKU scan up one unit at a time (case and spaces do not matter)', async () => {
    const confirm = vi.fn(async () => ({}));
    const result = await applyScan([line('1')], ' sku-1 ', empty, confirm);
    expect(result.outcome).toMatchObject({ kind: 'counted', counted: 1 });
    expect(result.state.counts).toEqual({ '1': 1 });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('confirms the line with its full quantity when the count reaches it', async () => {
    const confirm = vi.fn(async () => ({}));
    const lines = [line('1')];
    const first = await applyScan(lines, 'SKU-1', empty, confirm);
    const second = await applyScan(lines, 'SKU-1', first.state, confirm);
    expect(second.outcome.kind).toBe('picked');
    expect(confirm).toHaveBeenCalledWith(lines[0], { quantity: 2, productBarcode: 'SKU-1', locationBarcode: 'A-01' });
    expect(second.state).toEqual(empty);
  });

  it('says so when nothing matches: every open one-unit line refuses the code', async () => {
    const confirm = vi.fn(async () => {
      throw mismatch();
    });
    const result = await applyScan([line('1', { quantityRequired: 1 }), line('2', { quantityRequired: 1 })], '999', empty, confirm);
    expect(result.outcome).toEqual({ kind: 'no-match', code: '999' });
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('tries a barcode on the next line when the first refuses it', async () => {
    const confirm = vi.fn(async (l: PickLine) => {
      if (l.id === '1') throw mismatch();
      return {};
    });
    const result = await applyScan([line('1', { quantityRequired: 1 }), line('2', { quantityRequired: 1 })], '8710', empty, confirm);
    expect(result.outcome).toMatchObject({ kind: 'picked', line: { id: '2' } });
  });

  it('counts an unknown barcode on a multi-unit line and keeps it for that line', async () => {
    const lines = [line('1')];
    const first = await applyScan(lines, '8710', empty, ok);
    expect(first.outcome).toMatchObject({ kind: 'counted', counted: 1 });
    expect(first.state.codes).toEqual({ '1': '8710' });
    // another code does not count on a line already counting 8710
    const other = await applyScan(lines, '9999', first.state, ok);
    expect(other.outcome.kind).toBe('no-match');
    const second = await applyScan(lines, '8710', first.state, ok);
    expect(second.outcome.kind).toBe('picked');
  });

  it('starts a line over when the backend refuses its counted barcode', async () => {
    const confirm = vi.fn(async () => {
      throw mismatch();
    });
    const lines = [line('1')];
    const first = await applyScan(lines, '8710', empty, confirm);
    const second = await applyScan(lines, '8710', first.state, confirm);
    expect(second.outcome.kind).toBe('no-match');
    expect(second.state).toEqual(empty);
  });

  it('prefers the SKU match over the first line in walk order', async () => {
    const result = await applyScan([line('1'), line('2')], 'SKU-2', empty, ok);
    expect(result.outcome).toMatchObject({ kind: 'counted', line: { id: '2' } });
  });

  it('skips resolved lines and reports when none is open', async () => {
    const done = [line('1', { status: 'picked' })];
    expect((await applyScan(done, 'SKU-1', empty, ok)).outcome.kind).toBe('no-open-lines');
  });

  it('reports a failed save as an error and keeps the state', async () => {
    const confirm = vi.fn(async () => {
      throw new Error('network');
    });
    const result = await applyScan([line('1', { quantityRequired: 1 })], 'SKU-1', empty, confirm);
    expect(result.outcome.kind).toBe('error');
    expect(result.state).toEqual(empty);
  });
});

describe('forgetLine', () => {
  it("drops one line's count and code and keeps the others", () => {
    const state: ScanState = { counts: { a: 1, b: 2 }, codes: { a: '999', b: 'SKU-B' } };
    expect(forgetLine(state, 'a')).toEqual({ counts: { b: 2 }, codes: { b: 'SKU-B' } });
    expect(state.counts.a).toBe(1);
  });
});
