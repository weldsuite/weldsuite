import { describe, expect, it } from 'vitest';
import {
  buildConfirmInput,
  canComplete,
  isLineResolved,
  isListPickable,
  needsStart,
  pickErrorCode,
  sortLines,
  summarize,
  type PickLine,
} from './picking';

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
    ...overrides,
  };
}

describe('line and list states', () => {
  it('treats the backend terminal statuses as resolved', () => {
    for (const status of ['picked', 'partial', 'short', 'skipped']) expect(isLineResolved({ status })).toBe(true);
    expect(isLineResolved({ status: 'pending' })).toBe(false);
    expect(isLineResolved({ status: null })).toBe(false);
  });

  it('starts only pending and assigned lists, and picks only unfinished ones', () => {
    expect(needsStart('pending')).toBe(true);
    expect(needsStart('assigned')).toBe(true);
    expect(needsStart('in_progress')).toBe(false);
    expect(isListPickable('in_progress')).toBe(true);
    expect(isListPickable('completed')).toBe(false);
    expect(isListPickable('packed')).toBe(false);
  });

  it('enables complete only when every line is resolved (picked, short or skipped)', () => {
    expect(canComplete([line('1', { status: 'picked' }), line('2')])).toBe(false);
    expect(canComplete([line('1', { status: 'picked' }), line('2', { status: 'short' })])).toBe(true);
    expect(canComplete([line('1', { status: 'partial' }), line('2', { status: 'skipped' })])).toBe(true);
  });

  it('summarizes progress', () => {
    expect(summarize([line('1', { status: 'picked' }), line('2'), line('3')])).toEqual({ total: 3, resolved: 1, open: 2 });
  });

  it('walks lines by pick sequence, then location', () => {
    const sorted = sortLines([
      line('c', { pickSequence: 3 }),
      line('b', { pickSequence: null, locationCode: 'B-01' }),
      line('a', { pickSequence: 1 }),
      line('d', { pickSequence: null, locationCode: 'A-02' }),
    ]);
    expect(sorted.map((l) => l.id)).toEqual(['a', 'c', 'd', 'b']);
  });
});

describe('buildConfirmInput', () => {
  it('confirms with the line own SKU and location code', () => {
    expect(buildConfirmInput(line('1'), 2)).toEqual({ quantity: 2, productBarcode: 'SKU-1', locationBarcode: 'A-01' });
  });

  it('prefers the scanned code, clamps the quantity and marks a short pick', () => {
    expect(buildConfirmInput(line('1'), 9, { scanned: ' 123 ' })?.quantity).toBe(2);
    expect(buildConfirmInput(line('1'), -1)?.quantity).toBe(0);
    expect(buildConfirmInput(line('1'), 1, { scanned: '123', short: true })).toEqual({
      quantity: 1,
      productBarcode: '123',
      locationBarcode: 'A-01',
      short: true,
    });
  });

  it('leaves out the location of a line without one', () => {
    expect(buildConfirmInput(line('1', { locationCode: null }), 1)).not.toHaveProperty('locationBarcode');
  });

  it('cannot confirm a line without a SKU unless a code was scanned', () => {
    expect(buildConfirmInput(line('1', { sku: null }), 1)).toBeNull();
    expect(buildConfirmInput(line('1', { sku: null }), 1, { scanned: '8710000' })?.productBarcode).toBe('8710000');
  });
});

describe('pickErrorCode', () => {
  it('reads the pick code of an API error response', () => {
    expect(pickErrorCode({ body: { error: { code: 'BAD_REQUEST', details: { code: 'SCAN_MISMATCH' } } } })).toBe('SCAN_MISMATCH');
    expect(pickErrorCode(new Error('x'))).toBeNull();
    expect(pickErrorCode(null)).toBeNull();
  });
});
