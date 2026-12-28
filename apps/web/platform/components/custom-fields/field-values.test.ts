import { describe, expect, it } from 'vitest';
import { customFieldsToGridColumns } from './to-grid-columns';
import { fieldCurrency, storedFileNames, storedFiles } from './field-values';

describe('storedFiles', () => {
  it('names a file whichever way it was stored', () => {
    expect(storedFileNames({ name: 'manual.pdf', url: 'https://files.example/a1' })).toBe('manual.pdf');
    expect(storedFileNames({ fileKey: 'custom-fields/ws/plan.docx' })).toBe('plan.docx');
    expect(storedFileNames([{ name: 'a.pdf' }, { name: 'b.pdf' }])).toBe('a.pdf, b.pdf');
    expect(storedFileNames('https://files.example/x/photo.png?v=2')).toBe('photo.png');
    expect(storedFileNames('loose note')).toBe('loose note');
    expect(storedFileNames(null)).toBe('');
    expect(storedFileNames({})).toBe('');
  });

  it('links to web addresses only', () => {
    expect(storedFiles({ name: 'x', url: 'javascript:alert(1)' })).toEqual([{ name: 'x', url: null }]);
    expect(storedFiles({ name: 'x', url: 'https://files.example/x' })[0]!.url).toBe('https://files.example/x');
  });
});

describe('customFieldsToGridColumns', () => {
  const column = (fieldType: string, extra = {}) =>
    customFieldsToGridColumns<Record<string, unknown>>(
      [{ id: 'f', slug: 'f', name: 'F', fieldType, ...extra } as never],
      { getCustomFields: (row) => row },
    )[0]!;

  it('has the labels of a multiple choice, as of a single one', () => {
    const options = [{ value: 'in_use', label: 'In use' }];
    expect(column('multi_select', { options }).selectConfig?.in_use?.label).toBe('In use');
    expect(column('single_select', { options }).selectConfig?.in_use?.label).toBe('In use');
  });

  it('is in the currency of the field, euro when none was chosen', () => {
    expect(column('currency').getCurrency?.({})).toBe('EUR');
    expect(column('currency', { config: { currency: 'USD' } }).getCurrency?.({})).toBe('USD');
    expect(fieldCurrency({ config: null } as never)).toBe('EUR');
  });

  it('gives a file as its name and a person as a member', () => {
    expect(column('file').getValue({ f: { name: 'manual.pdf' } })).toBe('manual.pdf');
    expect(column('user_ref').type).toBe('member');
  });
});
