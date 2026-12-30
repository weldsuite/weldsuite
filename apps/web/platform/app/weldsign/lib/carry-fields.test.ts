import { describe, expect, it } from 'vitest';
import type { SignFieldDto } from '@weldsuite/app-api-client/schemas/weldsign';
import { carryFields } from './carry-fields';

const A4 = { width: 595, height: 842 };

function field(id: string, overrides: Partial<SignFieldDto> = {}): SignFieldDto {
  return { id, documentId: 'old', recipientId: 'rcp_1', type: 'signature', page: 0, x: 100, y: 700, width: 160, height: 40, required: true, label: null, ...overrides };
}

describe('carryFields', () => {
  it('moves the fields of the replaced document, where they are', () => {
    const other = field('b', { documentId: 'other' });
    expect(carryFields([field('a'), other], 'old', { id: 'new', pageSizes: [A4] })).toEqual([field('a', { documentId: 'new' }), other]);
  });

  it('leaves a field behind when its page is gone or too small now', () => {
    const second = field('a', { page: 1 });
    const low = field('b', { y: 780 });
    expect(carryFields([second, low], 'old', { id: 'new', pageSizes: [{ width: 595, height: 800 }] })).toEqual([second, low]);
  });
});
