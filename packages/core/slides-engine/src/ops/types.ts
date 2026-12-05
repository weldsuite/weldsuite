/**
 * Operations: every change to a presentation is one of these. Plain JSON, so
 * they travel over the collaboration socket, sit in the op log and replay.
 *
 * Structure (slides, elements, effects, …) is addressed by node id. Text is
 * a docs-engine op on the presentation's text model, addressed by story id
 * and position, so text in a text box merges by character exactly as in
 * WeldDocs. An op on something that no longer exists does nothing (someone
 * deleted it meanwhile); the room never refuses an edit because of that
 * race.
 */

import type { Content, Op as DocOp } from '@weldsuite/docs-engine';
import type { SlidesNode } from '../model/types';

export type Op =
  /**
   * Adds nodes, parents before children, with the content of the stories
   * they own (`t:<element>`, `n:<slide>`) where it is not empty.
   */
  | { type: 'create'; nodes: SlidesNode[]; text?: Record<string, Content> }
  /** Removes nodes and the stories they own. List every id: a slide's elements are not removed with it. */
  | { type: 'delete'; ids: string[] }
  /** Sets properties of one node; a null value removes that property. */
  | { type: 'set'; id: string; patch: Record<string, unknown> }
  /** An edit of the text model: text, paragraph and character formatting, tables in text, list definitions. */
  | { type: 'text'; op: DocOp }
  /** Sets presentation properties (slide size, loop); a null value removes an optional one. */
  | { type: 'setProps'; patch: Record<string, unknown> }
  /** Applied in order, atomically. */
  | { type: 'batch'; ops: Op[] };

export type OpType = Op['type'];
export type SimpleOp = Exclude<Op, { type: 'batch' }>;
export type OpOf<T extends OpType> = Extract<Op, { type: T }>;

export const NOOP: Op = { type: 'batch', ops: [] };

/** Docs-engine op types a presentation's text may take. Stories come and go with their nodes only. */
export const TEXT_OP_TYPES: readonly DocOp['type'][] = [
  'insert',
  'delete',
  'formatText',
  'formatParagraphs',
  'setObject',
  'insertTableDims',
  'deleteTableDims',
  'setTableDims',
  'setTableCells',
  'setTable',
  'patchLists',
];

export function isNoop(op: Op): boolean {
  return op.type === 'batch' && op.ops.length === 0;
}

function isEmptySimple(op: SimpleOp): boolean {
  switch (op.type) {
    case 'create':
      return op.nodes.length === 0;
    case 'delete':
      return op.ids.length === 0;
    case 'set':
    case 'setProps':
      return Object.keys(op.patch).length === 0;
    case 'text':
      return op.op.type === 'batch' && op.op.ops.length === 0;
  }
}

/**
 * Flattens nested batches (a text op holding a docs-engine batch becomes
 * one text op per docs op), drops no-ops, and unwraps a batch of one.
 */
export function normalize(op: Op): Op {
  const flat: SimpleOp[] = [];
  const add = (o: Op) => {
    if (o.type === 'batch') o.ops.forEach(add);
    else if (o.type === 'text' && o.op.type === 'batch') o.op.ops.forEach((d) => add({ type: 'text', op: d }));
    else if (!isEmptySimple(o)) flat.push(o);
  };
  add(op);
  if (flat.length === 1) return flat[0]!;
  return { type: 'batch', ops: flat };
}

export function batch(ops: Op[]): Op {
  return normalize({ type: 'batch', ops });
}

export function unbatch(op: Op): Op[] {
  const n = normalize(op);
  return n.type === 'batch' ? n.ops : [n];
}

/** One text op per docs op. */
export function textOp(op: DocOp): Op {
  return normalize({ type: 'text', op });
}

/** Ids of the nodes an op touches (text ops: the node owning the story). */
export function touchedIds(op: Op, ownerOf: (story: string) => string | null): string[] {
  switch (op.type) {
    case 'create':
      return op.nodes.map((n) => n.id);
    case 'delete':
      return op.ids;
    case 'set':
      return [op.id];
    case 'text': {
      const story = 'story' in op.op ? op.op.story : null;
      const owner = story ? ownerOf(story) : 'table' in op.op ? ownerOf(`cell:${op.op.table}:`) : null;
      return owner ? [owner] : [];
    }
    case 'batch':
      return op.ops.flatMap((o) => touchedIds(o, ownerOf));
    default:
      return [];
  }
}
