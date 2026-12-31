/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { toBlocks } from './to-blocks';

const kinds = (blocks: Record<string, unknown>[]) => blocks.map((block) => block.type);

describe('toBlocks', () => {
  it('turns Markdown into blocks', () => {
    expect(kinds(toBlocks({ format: 'markdown', body: '## Oil\n\nTwice.\n\n- one\n- two' }))).toEqual(['heading', 'paragraph', 'bulletListItem', 'bulletListItem']);
  });

  it('turns a web page into blocks', () => {
    expect(kinds(toBlocks({ format: 'html', body: '<h2>Oil</h2><p>Twice.</p>' }))).toEqual(['heading', 'paragraph']);
  });
});
