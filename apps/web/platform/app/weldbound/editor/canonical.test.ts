import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical';
import { documentsEqual } from './document-ops';
import type { BoundDocument } from '@weldsuite/app-api-client/schemas/bound';

describe('canonicalJson', () => {
  it('ignores key order at every depth but keeps array order', () => {
    expect(canonicalJson({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(canonicalJson({ b: { d: [1, 2], c: 2 }, a: 1 }));
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  it('treats a document the server returned with reordered keys as unchanged', () => {
    const sent = {
      version: 1,
      settings: {},
      blocks: [{ id: 'b1', type: 'heading', props: { text: 'Hi', level: 2, align: 'left', color: '#000000' } }],
    } as unknown as BoundDocument;
    const returned = {
      blocks: [{ props: { align: 'left', color: '#000000', level: 2, text: 'Hi' }, type: 'heading', id: 'b1' }],
      settings: {},
      version: 1,
    } as unknown as BoundDocument;
    expect(documentsEqual(sent, returned)).toBe(true);
  });
});
