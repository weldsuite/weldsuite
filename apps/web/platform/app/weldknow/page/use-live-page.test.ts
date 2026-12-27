import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { BlockNoteEditor } from '@blocknote/core';
import { yDocToBlocks } from '@blocknote/core/yjs';
import { FRAGMENT } from '@weldsuite/know-domain/protocol';
import { schema } from '@/components/block-editor/schema';
import { seedFromBlocks } from './use-live-page';

/** What the live editor shows for a seeded room: the document read back through BlockNote. */
function readBack(update: Uint8Array) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return yDocToBlocks(BlockNoteEditor.create({ schema }) as never, doc, FRAGMENT) as unknown as {
    id: string;
    type: string;
    props: Record<string, unknown>;
    content: { type: string; text: string; styles: Record<string, unknown> }[];
  }[];
}

describe('seeding a live page from the stored one', () => {
  it('turns the stored blocks into the document the editor binds to, ids and all', () => {
    const stored = [
      {
        id: 'blk_1',
        type: 'heading',
        props: { level: 2 },
        content: [{ type: 'text', text: 'Welcome', styles: {} }],
        children: [],
      },
      {
        id: 'blk_2',
        type: 'paragraph',
        content: [{ type: 'text', text: 'Read me first', styles: { bold: true } }],
        children: [],
      },
    ];

    const blocks = readBack(seedFromBlocks(stored));

    expect(blocks.map((block) => [block.id, block.type])).toEqual([
      ['blk_1', 'heading'],
      ['blk_2', 'paragraph'],
    ]);
    expect(blocks[0]!.props.level).toBe(2);
    expect(blocks[1]!.content).toEqual([{ type: 'text', text: 'Read me first', styles: { bold: true } }]);
  });

  it('carries a live block as its reference alone', () => {
    const source = JSON.stringify({ kind: 'crm_list', listId: 'lst_1' });
    const stored = [{ id: 'blk_1', type: 'live', props: { type: 'crmList', source }, children: [] }];

    const blocks = readBack(seedFromBlocks(stored));

    expect(blocks[0]).toMatchObject({ id: 'blk_1', type: 'live', props: { type: 'crmList', source } });
  });

  it('gives an empty page one paragraph to type in', () => {
    const blocks = readBack(seedFromBlocks([]));

    expect(blocks.map((block) => block.type)).toEqual(['paragraph']);
  });
});
