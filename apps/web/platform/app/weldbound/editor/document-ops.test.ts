import { describe, expect, it } from 'vitest';
import type { BoundDocument } from '@weldsuite/app-api-client/schemas/bound';
import {
  BOUND_MAX_BLOCKS,
  blockIdOfIssue,
  canAddBlocks,
  canMoveBlock,
  countBlocks,
  createBlock,
  duplicateBlock,
  emptyDocument,
  findBlock,
  insertBlock,
  mergeTagText,
  moveBlockBy,
  moveTopLevelBlock,
  removeBlock,
  setColumnCount,
  updateBlockProps,
  updateSettings,
  validateDocument,
} from './document-ops';

function docWith(...ids: string[]): BoundDocument {
  const doc = emptyDocument();
  return { ...doc, blocks: ids.map((id) => createBlock('spacer', id)) };
}

const ids = (doc: BoundDocument) => doc.blocks.map((block) => block.id);

describe('createBlock', () => {
  it('makes a valid document out of every block type', () => {
    const types = ['logo', 'heading', 'text', 'image', 'button', 'divider', 'spacer', 'columns', 'social', 'html', 'footer'] as const;
    const doc = { ...emptyDocument(), blocks: types.map((type) => createBlock(type)) };
    // Empty logo/image sources and labels are allowed by the schema; the server's checks catch them at schedule time.
    expect(validateDocument(doc)).toEqual([]);
  });

  it('gives each block its own id', () => {
    expect(createBlock('text').id).not.toBe(createBlock('text').id);
  });
});

describe('insertBlock', () => {
  it('inserts at the top level at the index, clamped', () => {
    const doc = docWith('a', 'b');
    expect(ids(insertBlock(doc, createBlock('spacer', 'x'), { parentId: null, index: 1 }))).toEqual(['a', 'x', 'b']);
    expect(ids(insertBlock(doc, createBlock('spacer', 'x'), { parentId: null, index: 99 }))).toEqual(['a', 'b', 'x']);
    expect(ids(insertBlock(doc, createBlock('spacer', 'x'), { parentId: null, index: -4 }))).toEqual(['x', 'a', 'b']);
  });

  it('does not change the input', () => {
    const doc = docWith('a');
    insertBlock(doc, createBlock('spacer', 'x'), { parentId: null, index: 0 });
    expect(ids(doc)).toEqual(['a']);
  });

  it('inserts into a column and refuses types that cannot be nested', () => {
    let doc = insertBlock(emptyDocument(), createBlock('columns', 'c'), { parentId: null, index: 0 });
    doc = insertBlock(doc, createBlock('heading', 'h'), { parentId: 'c', column: 1, index: 0 });
    expect(findBlock(doc, 'h')).toMatchObject({ parentId: 'c', column: 1, index: 0 });
    const refused = insertBlock(doc, createBlock('columns', 'c2'), { parentId: 'c', column: 0, index: 0 });
    expect(refused).toBe(doc);
    expect(insertBlock(doc, createBlock('footer', 'f'), { parentId: 'c', column: 0, index: 0 })).toBe(doc);
  });

  it('refuses a column that does not exist', () => {
    const doc = insertBlock(emptyDocument(), createBlock('columns', 'c'), { parentId: null, index: 0 });
    expect(insertBlock(doc, createBlock('text', 't'), { parentId: 'c', column: 2, index: 0 })).toBe(doc);
  });

  it('stops at the block limit, nested blocks counting too', () => {
    const full = docWith(...Array.from({ length: BOUND_MAX_BLOCKS }, (_, i) => `b${i}`));
    expect(countBlocks(full)).toBe(BOUND_MAX_BLOCKS);
    expect(canAddBlocks(full)).toBe(false);
    expect(insertBlock(full, createBlock('spacer', 'x'), { parentId: null, index: 0 })).toBe(full);

    let nearly = docWith(...Array.from({ length: BOUND_MAX_BLOCKS - 2 }, (_, i) => `b${i}`));
    nearly = insertBlock(nearly, createBlock('columns', 'c'), { parentId: null, index: 0 });
    expect(countBlocks(nearly)).toBe(BOUND_MAX_BLOCKS - 1);
    nearly = insertBlock(nearly, createBlock('text', 't'), { parentId: 'c', column: 0, index: 0 });
    expect(countBlocks(nearly)).toBe(BOUND_MAX_BLOCKS);
    expect(canAddBlocks(nearly)).toBe(false);
  });
});

describe('removeBlock', () => {
  it('removes a top-level block and a nested one', () => {
    let doc = insertBlock(docWith('a'), createBlock('columns', 'c'), { parentId: null, index: 1 });
    doc = insertBlock(doc, createBlock('text', 't'), { parentId: 'c', column: 0, index: 0 });
    expect(findBlock(removeBlock(doc, 't'), 't')).toBeNull();
    expect(ids(removeBlock(doc, 'a'))).toEqual(['c']);
    expect(countBlocks(removeBlock(doc, 'c'))).toBe(1);
  });

  it('ignores an unknown id', () => {
    const doc = docWith('a');
    expect(removeBlock(doc, 'nope')).toBe(doc);
  });
});

describe('moving', () => {
  it('moves a top-level block up and down and stops at the ends', () => {
    const doc = docWith('a', 'b', 'c');
    expect(ids(moveBlockBy(doc, 'b', -1))).toEqual(['b', 'a', 'c']);
    expect(ids(moveBlockBy(doc, 'b', 1))).toEqual(['a', 'c', 'b']);
    expect(moveBlockBy(doc, 'a', -1)).toBe(doc);
    expect(moveBlockBy(doc, 'c', 1)).toBe(doc);
    expect(canMoveBlock(doc, 'a', -1)).toBe(false);
    expect(canMoveBlock(doc, 'a', 1)).toBe(true);
    expect(canMoveBlock(doc, 'c', 1)).toBe(false);
  });

  it('moves a nested block inside its own column only', () => {
    let doc = insertBlock(emptyDocument(), createBlock('columns', 'c'), { parentId: null, index: 0 });
    doc = insertBlock(doc, createBlock('text', 't1'), { parentId: 'c', column: 0, index: 0 });
    doc = insertBlock(doc, createBlock('text', 't2'), { parentId: 'c', column: 0, index: 1 });
    doc = insertBlock(doc, createBlock('text', 't3'), { parentId: 'c', column: 1, index: 0 });
    expect(canMoveBlock(doc, 't1', -1)).toBe(false);
    expect(canMoveBlock(doc, 't1', 1)).toBe(true);
    expect(canMoveBlock(doc, 't3', 1)).toBe(false);
    const moved = moveBlockBy(doc, 't1', 1);
    expect(findBlock(moved, 't1')).toMatchObject({ column: 0, index: 1 });
    expect(findBlock(moved, 't2')).toMatchObject({ column: 0, index: 0 });
    expect(findBlock(moved, 't3')).toMatchObject({ column: 1, index: 0 });
  });

  it('reorders by drag and drop', () => {
    const doc = docWith('a', 'b', 'c', 'd');
    expect(ids(moveTopLevelBlock(doc, 'a', 'c'))).toEqual(['b', 'c', 'a', 'd']);
    expect(ids(moveTopLevelBlock(doc, 'd', 'a'))).toEqual(['d', 'a', 'b', 'c']);
    expect(moveTopLevelBlock(doc, 'a', 'a')).toBe(doc);
    expect(moveTopLevelBlock(doc, 'a', 'zzz')).toBe(doc);
  });
});

describe('duplicateBlock', () => {
  it('copies a block right after itself with a new id', () => {
    const doc = docWith('a', 'b');
    const result = duplicateBlock(doc, 'a');
    expect(result.doc.blocks).toHaveLength(3);
    expect(result.doc.blocks[1].id).toBe(result.newId);
    expect(result.newId).not.toBe('a');
  });

  it('gives a duplicated columns block fresh ids all the way down', () => {
    let doc = insertBlock(emptyDocument(), createBlock('columns', 'c'), { parentId: null, index: 0 });
    doc = insertBlock(doc, createBlock('text', 't'), { parentId: 'c', column: 0, index: 0 });
    const result = duplicateBlock(doc, 'c');
    expect(countBlocks(result.doc)).toBe(4);
    const all = result.doc.blocks.flatMap((block) =>
      block.type === 'columns' ? [block.id, ...block.props.columns.flatMap((column) => column.blocks.map((b) => b.id))] : [block.id],
    );
    expect(new Set(all).size).toBe(all.length);
  });

  it('refuses at the limit', () => {
    const full = docWith(...Array.from({ length: BOUND_MAX_BLOCKS }, (_, i) => `b${i}`));
    const result = duplicateBlock(full, 'b0');
    expect(result.doc).toBe(full);
    expect(result.newId).toBeNull();
  });
});

describe('updating', () => {
  it('merges props into a top-level and a nested block', () => {
    let doc = insertBlock(emptyDocument(), createBlock('heading', 'h'), { parentId: null, index: 0 });
    doc = insertBlock(doc, createBlock('columns', 'c'), { parentId: null, index: 1 });
    doc = insertBlock(doc, createBlock('button', 'btn'), { parentId: 'c', column: 1, index: 0 });
    doc = updateBlockProps(doc, 'h', { text: 'Hello', level: 1 });
    doc = updateBlockProps(doc, 'btn', { label: 'Go' });
    expect(findBlock(doc, 'h')?.block).toMatchObject({ props: { text: 'Hello', level: 1, align: 'left' } });
    expect(findBlock(doc, 'btn')?.block).toMatchObject({ props: { label: 'Go', radius: 6 } });
  });

  it('updates the document settings', () => {
    const doc = updateSettings(emptyDocument(), { contentWidth: 640 });
    expect(doc.settings.contentWidth).toBe(640);
    expect(doc.settings.fontFamily).toBe(emptyDocument().settings.fontFamily);
  });
});

describe('setColumnCount', () => {
  it('adds an empty column and keeps blocks when going back to two', () => {
    let doc = insertBlock(emptyDocument(), createBlock('columns', 'c'), { parentId: null, index: 0 });
    doc = setColumnCount(doc, 'c', 3);
    doc = insertBlock(doc, createBlock('text', 't'), { parentId: 'c', column: 2, index: 0 });
    doc = setColumnCount(doc, 'c', 2);
    const block = doc.blocks[0];
    if (block.type !== 'columns') throw new Error('expected columns');
    expect(block.props.columns).toHaveLength(2);
    expect(block.props.columns[1].blocks.map((b) => b.id)).toEqual(['t']);
  });
});

describe('validateDocument', () => {
  it('reports the path of an invalid prop and finds the block', () => {
    let doc = insertBlock(emptyDocument(), createBlock('spacer', 's'), { parentId: null, index: 0 });
    doc = updateBlockProps(doc, 's', { height: 9999 });
    const issues = validateDocument(doc);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues[0].path).toBe('blocks.0.props.height');
    expect(blockIdOfIssue(doc, issues[0])).toBe('s');
  });

  it('flags a content width outside 320 to 800', () => {
    const issues = validateDocument(updateSettings(emptyDocument(), { contentWidth: 100 }));
    expect(issues[0].path).toBe('settings.contentWidth');
  });

  it('finds a nested block with a problem', () => {
    let doc = insertBlock(emptyDocument(), createBlock('columns', 'c'), { parentId: null, index: 0 });
    doc = insertBlock(doc, createBlock('spacer', 'n'), { parentId: 'c', column: 1, index: 0 });
    doc = updateBlockProps(doc, 'n', { height: 0 });
    const issues = validateDocument(doc);
    expect(blockIdOfIssue(doc, issues[0])).toBe('n');
  });
});

describe('mergeTagText', () => {
  it('writes the tag in the template syntax', () => {
    expect(mergeTagText('contact.first_name')).toBe('{{ contact.first_name }}');
  });
});
