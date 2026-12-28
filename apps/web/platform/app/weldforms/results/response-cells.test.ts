import { describe, expect, it } from 'vitest';
import type { FormResponseColumn } from '@weldsuite/app-api-client/schemas/weldforms';
import { columnLabel } from './response-cells';

const column = (over: Partial<FormResponseColumn>) => ({ key: 'submittedAt', label: 'Submitted at', type: 'meta', ...over }) as FormResponseColumn;
const labels = { submittedAt: 'Ingezonden' };

describe('columnLabel', () => {
  it("names a metadata column in the app's language", () => {
    expect(columnLabel(column({}), labels)).toBe('Ingezonden');
  });

  it('keeps the name of a column it does not know', () => {
    expect(columnLabel(column({ key: 'toString', label: 'Other' }), labels)).toBe('Other');
  });

  it('keeps what the maker of the form wrote', () => {
    expect(columnLabel(column({ blockId: 'b_1', label: 'Topic' }), labels)).toBe('Topic');
    expect(columnLabel(column({ type: 'hidden', label: 'submittedAt' }), labels)).toBe('submittedAt');
  });
});
