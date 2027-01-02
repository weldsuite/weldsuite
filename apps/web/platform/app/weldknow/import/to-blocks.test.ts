/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { toBlocks } from './to-blocks';

const kinds = (blocks: Record<string, unknown>[]) => blocks.map((block) => block.type);

describe('toBlocks', () => {
  it('turns Markdown into blocks', () => {
    expect(kinds(toBlocks({ format: 'markdown', body: '## Oil\n\nTwice.\n\n- one\n- two' }))).toEqual(['heading', 'paragraph', 'bulletListItem', 'bulletListItem']);
  });

  it('keeps a link around code, and a table', () => {
    const [text, table] = toBlocks({ format: 'markdown', body: 'See [`oil.md`](oil.md).\n\n| a | b |\n|---|---|\n| `x` | 2 |' });
    expect(text!.content).toContainEqual(expect.objectContaining({ type: 'link', href: 'oil.md' }));
    expect(table!.type).toBe('table');
  });

  it('keeps a link to a file in a folder below', () => {
    const [text] = toBlocks({ format: 'markdown', body: 'See [oil](docs/oil.md), [water](../water.md) and [us](https://example.com/us).' });
    const links = (text!.content as { type: string; href?: string }[]).filter((part) => part.type === 'link');
    expect(links.map((link) => link.href)).toEqual(['./docs/oil.md', '../water.md', 'https://example.com/us']);
  });

  it('turns a web page into blocks', () => {
    expect(kinds(toBlocks({ format: 'html', body: '<h2>Oil</h2><p>Twice.</p>' }))).toEqual(['heading', 'paragraph']);
  });
});
