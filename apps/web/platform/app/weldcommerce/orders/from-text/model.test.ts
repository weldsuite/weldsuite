import { afterEach, describe, expect, it, vi } from 'vitest';
import { isReadableFile, netTotal, segments, toBase64, withChange, withItem, type Draft, type DraftLine } from './model';

const line: DraftLine = {
  key: 'line-0',
  quote: '4 blue bowls',
  item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
  candidates: [],
  sure: false,
  because: 'name',
  quantity: 3,
  unitPrice: 0.1,
  free: 10,
};

afterEach(() => vi.unstubAllGlobals());

describe('the draft of an order from words', () => {
  it('marks each quote once, in the order of the text, and skips what is not in it', () => {
    const marks = [
      { key: 'b', quote: 'two cups' },
      { key: 'a', quote: 'a bowl' },
      { key: 'inside', quote: 'bowl' },
      { key: 'none', quote: '' },
      { key: 'gone', quote: 'plates' },
    ];
    const parts = segments('Send a bowl and two cups', marks);
    expect(parts.map((part) => part.mark)).toEqual([null, 'a', null, 'b']);
    expect(parts.map((part) => part.text).join('')).toBe('Send a bowl and two cups');
  });

  it('keeps the price of the same product and drops it for another', () => {
    const item = line.item!;
    expect(withItem(line, { ...item })).toMatchObject({ sure: true, unitPrice: 0.1, free: 10, because: 'name' });
    expect(withItem(line, { ...item, variantId: 'var_1' })).toMatchObject({ sure: true, unitPrice: null, free: null, because: null });
  });

  it('adds up in cents, without the lines that have no price', () => {
    expect(netTotal([line, { ...line, unitPrice: 0.2, quantity: 1 }, { ...line, unitPrice: null }])).toBe(0.5);
  });

  it('gives every line a key of its own after each change in words', () => {
    const item = line.item!;
    const plate = { ...item, productId: 'prod_3', name: 'Plate' };
    const undecided = { ...line, key: 'line-2', item: null };
    const draft = { customer: null, lines: [line, { ...line, key: 'line-1' }, undecided] } as unknown as Draft;
    const once = withChange(draft, [
      { line: 1, item, quantity: 9, unitPrice: 2 },
      { line: null, item: plate, quantity: 1, unitPrice: 3 },
    ]);
    expect(once.lines.map(({ key, quantity }) => [key, quantity])).toEqual([['line-1', 9], ['added-1', 1], ['line-2', 3]]);
    // What was not certain still has to be asked.
    expect(once.lines.map(({ sure }) => sure)).toEqual([false, true, false]);
    const twice = withChange(once, [
      { line: 1, item: plate, quantity: 1, unitPrice: 3 },
      { line: null, item: { ...item, productId: 'prod_4' }, quantity: 5, unitPrice: null },
    ]);
    expect(twice.lines.map(({ key }) => key)).toEqual(['added-1', 'added-2', 'line-2']);
  });

  it('reads PDFs and photos', async () => {
    expect(['application/pdf', 'image/jpeg', 'text/csv', ''].map(isReadableFile)).toEqual([true, true, false, false]);
    await expect(toBase64(new File(['hi'], 'a.pdf'))).resolves.toBe(btoa('hi'));
  });

  it('fails for a file the browser cannot read', async () => {
    class BrokenReader {
      error = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.onerror?.();
      }
    }
    vi.stubGlobal('FileReader', BrokenReader);
    await expect(toBase64(new File(['hi'], 'a.pdf'))).rejects.toThrow('unreadable');
  });
});
