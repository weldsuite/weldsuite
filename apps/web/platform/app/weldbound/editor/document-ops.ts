/**
 * Pure operations on a WeldBound block document: create, insert, move,
 * duplicate, update and delete blocks (also inside `columns`), resize a
 * columns block, count against the 200-block limit and validate with the
 * shared Zod schema. Nothing here touches React or the DOM; every function
 * returns a new document and leaves its input alone.
 */

import {
  BOUND_MAX_BLOCKS,
  BOUND_NESTED_BLOCK_TYPES,
  boundDocumentSchema,
  type BoundBlock,
  type BoundBlockType,
  type BoundDocument,
  type BoundDocumentSettings,
  type BoundNestedBlock,
} from '@weldsuite/app-api-client/schemas/bound';
import { canonicalJson } from './canonical';

export { BOUND_MAX_BLOCKS };

export type BlockProps<T extends BoundBlockType> = Extract<BoundBlock, { type: T }>['props'];

/** A place in the document: the top level (`parentId` null) or one column of a columns block. */
export type BlockTarget =
  | { parentId: null; index: number }
  | { parentId: string; column: number; index: number };

export interface BlockLocation {
  block: BoundBlock | BoundNestedBlock;
  parentId: string | null;
  /** Column of the parent columns block; null at the top level. */
  column: number | null;
  index: number;
}

export const DEFAULT_SETTINGS: BoundDocumentSettings = {
  backgroundColor: '#f4f4f5',
  contentBackground: '#ffffff',
  contentWidth: 600,
  fontFamily: 'Arial, Helvetica, sans-serif',
  textColor: '#111827',
  linkColor: '#2563eb',
};

export const FONT_FAMILIES = [
  'Arial, Helvetica, sans-serif',
  'Georgia, "Times New Roman", serif',
  '"Trebuchet MS", Helvetica, sans-serif',
  'Verdana, Geneva, sans-serif',
  '"Courier New", Courier, monospace',
] as const;

export const MERGE_TAGS = [
  'contact.first_name',
  'contact.last_name',
  'contact.email',
  'contact.company',
  'workspace.name',
  'campaign.subject',
  'links.unsubscribe',
  'links.preferences',
  'links.web_view',
] as const;
export type MergeTag = (typeof MERGE_TAGS)[number];

/** The tag as it is written into content: `{{ contact.first_name }}`. */
export function mergeTagText(tag: MergeTag): string {
  return `{{ ${tag} }}`;
}

export function emptyDocument(): BoundDocument {
  return { version: 1, settings: { ...DEFAULT_SETTINGS }, blocks: [] };
}

let idCounter = 0;

/** A block id: short, unique within a session, valid for the schema (1 to 64 characters). */
export function newBlockId(): string {
  idCounter += 1;
  const [random = 0] = crypto.getRandomValues(new Uint32Array(1));
  return `b${Date.now().toString(36)}${idCounter.toString(36)}${random.toString(36)}`;
}

export function isNestedType(type: BoundBlockType): type is BoundNestedBlock['type'] {
  return (BOUND_NESTED_BLOCK_TYPES as readonly string[]).includes(type);
}

/** A new block of `type` with sensible props. */
export function createBlock(type: BoundBlockType, id: string = newBlockId()): BoundBlock {
  switch (type) {
    case 'logo':
      return { id, type, props: { src: '', alt: '', width: 120, align: 'left', href: null } };
    case 'heading':
      return { id, type, props: { text: '', level: 2, align: 'left', color: null } };
    case 'text':
      return { id, type, props: { html: '<p></p>', align: 'left' } };
    case 'image':
      return { id, type, props: { src: '', alt: '', width: null, align: 'center', href: null } };
    case 'button':
      return {
        id,
        type,
        props: { label: '', href: '', align: 'center', backgroundColor: '#2563eb', textColor: '#ffffff', radius: 6 },
      };
    case 'divider':
      return { id, type, props: { color: '#e5e7eb', thickness: 1 } };
    case 'spacer':
      return { id, type, props: { height: 24 } };
    case 'columns':
      return { id, type, props: { columns: [{ blocks: [] }, { blocks: [] }] } };
    case 'social':
      return { id, type, props: { links: [], align: 'center' } };
    case 'html':
      return { id, type, props: { html: '' } };
    case 'footer':
      return { id, type, props: { text: null, align: 'center' } };
  }
}

/** Every block, nested ones included. */
export function countBlocks(doc: BoundDocument): number {
  let total = 0;
  for (const block of doc.blocks) {
    total += 1;
    if (block.type === 'columns') {
      for (const column of block.props.columns) total += column.blocks.length;
    }
  }
  return total;
}

/** Room for `extra` more blocks under the 200-block limit. */
export function canAddBlocks(doc: BoundDocument, extra = 1): boolean {
  return countBlocks(doc) + extra <= BOUND_MAX_BLOCKS;
}

export function findBlock(doc: BoundDocument, id: string): BlockLocation | null {
  for (let index = 0; index < doc.blocks.length; index += 1) {
    const block = doc.blocks[index];
    if (block.id === id) return { block, parentId: null, column: null, index };
    if (block.type === 'columns') {
      for (let column = 0; column < block.props.columns.length; column += 1) {
        const nestedIndex = block.props.columns[column].blocks.findIndex((nested) => nested.id === id);
        if (nestedIndex >= 0) {
          return { block: block.props.columns[column].blocks[nestedIndex], parentId: block.id, column, index: nestedIndex };
        }
      }
    }
  }
  return null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function withBlocks(doc: BoundDocument, blocks: BoundBlock[]): BoundDocument {
  return { ...doc, blocks };
}

function mapColumns(
  doc: BoundDocument,
  parentId: string,
  update: (columns: BoundBlockColumns) => BoundBlockColumns,
): BoundDocument {
  return withBlocks(
    doc,
    doc.blocks.map((block) =>
      block.type === 'columns' && block.id === parentId
        ? { ...block, props: { ...block.props, columns: update(block.props.columns) } }
        : block,
    ),
  );
}

type BoundBlockColumns = Extract<BoundBlock, { type: 'columns' }>['props']['columns'];

/**
 * Inserts `block` at `target`. Refuses (returns the document unchanged) when
 * the limit is reached, when a columns block would go into a column, when a
 * type that cannot be nested would go into a column, or when the target
 * column does not exist.
 */
export function insertBlock(doc: BoundDocument, block: BoundBlock, target: BlockTarget): BoundDocument {
  if (!canAddBlocks(doc)) return doc;
  if (target.parentId === null) {
    const blocks = [...doc.blocks];
    blocks.splice(clamp(target.index, 0, blocks.length), 0, block);
    return withBlocks(doc, blocks);
  }
  if (!isNestedType(block.type)) return doc;
  const parent = doc.blocks.find((candidate) => candidate.id === target.parentId);
  if (parent?.type !== 'columns' || !parent.props.columns[target.column]) return doc;
  const nested = block as BoundNestedBlock;
  return mapColumns(doc, target.parentId, (columns) =>
    columns.map((column, columnIndex) => {
      if (columnIndex !== target.column) return column;
      const blocks = [...column.blocks];
      blocks.splice(clamp(target.index, 0, blocks.length), 0, nested);
      return { blocks };
    }),
  );
}

/** Removes a block (and, for a columns block, everything inside it). */
export function removeBlock(doc: BoundDocument, id: string): BoundDocument {
  const location = findBlock(doc, id);
  if (!location) return doc;
  if (location.parentId === null) return withBlocks(doc, doc.blocks.filter((block) => block.id !== id));
  return mapColumns(doc, location.parentId, (columns) =>
    columns.map((column) => ({ blocks: column.blocks.filter((nested) => nested.id !== id) })),
  );
}

/** Moves a block one step up (`-1`) or down (`1`) inside its own list (top level or column). */
export function moveBlockBy(doc: BoundDocument, id: string, step: -1 | 1): BoundDocument {
  const location = findBlock(doc, id);
  if (!location) return doc;
  const to = location.index + step;
  if (location.parentId === null) {
    if (to < 0 || to >= doc.blocks.length) return doc;
    return withBlocks(doc, swap(doc.blocks, location.index, to));
  }
  const column = location.column ?? 0;
  return mapColumns(doc, location.parentId, (columns) =>
    columns.map((entry, columnIndex) => {
      if (columnIndex !== column) return entry;
      if (to < 0 || to >= entry.blocks.length) return entry;
      return { blocks: swap(entry.blocks, location.index, to) };
    }),
  );
}

function swap<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Whether the block can move one step that way (for disabling the buttons). */
export function canMoveBlock(doc: BoundDocument, id: string, step: -1 | 1): boolean {
  const location = findBlock(doc, id);
  if (!location) return false;
  const to = location.index + step;
  if (location.parentId === null) return to >= 0 && to < doc.blocks.length;
  const column = doc.blocks.find((block) => block.id === location.parentId);
  if (column?.type !== 'columns') return false;
  const size = column.props.columns[location.column ?? 0]?.blocks.length ?? 0;
  return to >= 0 && to < size;
}

/** Top-level reorder by drag and drop: `id` takes the place of `overId`. */
export function moveTopLevelBlock(doc: BoundDocument, id: string, overId: string): BoundDocument {
  const from = doc.blocks.findIndex((block) => block.id === id);
  const to = doc.blocks.findIndex((block) => block.id === overId);
  if (from < 0 || to < 0 || from === to) return doc;
  const blocks = [...doc.blocks];
  const [moved] = blocks.splice(from, 1);
  blocks.splice(to, 0, moved);
  return withBlocks(doc, blocks);
}

function cloneWithNewIds<T extends BoundBlock | BoundNestedBlock>(block: T): T {
  if (block.type !== 'columns') return { ...block, id: newBlockId() };
  return {
    ...block,
    id: newBlockId(),
    props: {
      ...block.props,
      columns: block.props.columns.map((column) => ({
        blocks: column.blocks.map((nested) => cloneWithNewIds(nested)),
      })),
    },
  };
}

/** A copy of the block right after it, with fresh ids. Returns the new document and the copy's id. */
export function duplicateBlock(doc: BoundDocument, id: string): { doc: BoundDocument; newId: string | null } {
  const location = findBlock(doc, id);
  if (!location) return { doc, newId: null };
  const extra = location.block.type === 'columns' ? 1 + location.block.props.columns.reduce((sum, c) => sum + c.blocks.length, 0) : 1;
  if (!canAddBlocks(doc, extra)) return { doc, newId: null };
  const copy = cloneWithNewIds(location.block);
  const target: BlockTarget =
    location.parentId === null
      ? { parentId: null, index: location.index + 1 }
      : { parentId: location.parentId, column: location.column ?? 0, index: location.index + 1 };
  return { doc: insertBlock(doc, copy as BoundBlock, target), newId: copy.id };
}

function mapBlock<T extends BoundBlock | BoundNestedBlock>(block: T, id: string, update: (block: T) => T): T {
  if (block.id === id) return update(block);
  if (block.type !== 'columns') return block;
  return {
    ...block,
    props: {
      ...block.props,
      columns: block.props.columns.map((column) => ({
        blocks: column.blocks.map((nested) => mapBlock<BoundNestedBlock>(nested, id, update as unknown as (block: BoundNestedBlock) => BoundNestedBlock)),
      })),
    },
  };
}

/** Merges `patch` into the props of block `id` (nested blocks too). */
export function updateBlockProps(doc: BoundDocument, id: string, patch: Record<string, unknown>): BoundDocument {
  return withBlocks(
    doc,
    doc.blocks.map((block) =>
      mapBlock(block, id, (current) => ({ ...current, props: { ...current.props, ...patch } }) as typeof current),
    ),
  );
}

export function updateSettings(doc: BoundDocument, patch: Partial<BoundDocumentSettings>): BoundDocument {
  return { ...doc, settings: { ...doc.settings, ...patch } };
}

/**
 * Sets a columns block to 2 or 3 columns. Going down moves the dropped
 * columns' blocks to the end of the last remaining column, so nothing is lost.
 */
export function setColumnCount(doc: BoundDocument, id: string, count: 2 | 3): BoundDocument {
  return withBlocks(
    doc,
    doc.blocks.map((block) => {
      if (block.type !== 'columns' || block.id !== id) return block;
      const columns = block.props.columns.map((column) => ({ blocks: [...column.blocks] }));
      while (columns.length < count) columns.push({ blocks: [] });
      while (columns.length > count) {
        const dropped = columns.pop();
        if (dropped) columns[columns.length - 1].blocks.push(...dropped.blocks);
      }
      return { ...block, props: { ...block.props, columns } };
    }),
  );
}

export interface DocumentIssue {
  /** Dotted path into the document, e.g. `blocks.2.props.href`. */
  path: string;
  message: string;
}

/** Validates against the shared schema (the same one the server uses). Empty list = valid. */
export function validateDocument(doc: BoundDocument): DocumentIssue[] {
  const result = boundDocumentSchema.safeParse(doc);
  if (result.success) return [];
  return result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

/** The first issue's block id (when the path points into `blocks.<i>`), to select the block with the problem. */
export function blockIdOfIssue(doc: BoundDocument, issue: DocumentIssue): string | null {
  const parts = issue.path.split('.');
  if (parts[0] !== 'blocks') return null;
  const block = doc.blocks[Number(parts[1])];
  if (!block) return null;
  if (block.type === 'columns' && parts[2] === 'props' && parts[3] === 'columns') {
    const nested = block.props.columns[Number(parts[4])]?.blocks[Number(parts[6])];
    return nested?.id ?? block.id;
  }
  return block.id;
}

export function documentsEqual(a: BoundDocument, b: BoundDocument): boolean {
  return canonicalJson(a) === canonicalJson(b);
}
