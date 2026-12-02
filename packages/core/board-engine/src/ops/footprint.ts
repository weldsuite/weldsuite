/**
 * What an op can touch or depends on, for skipping work on ops that have
 * nothing to do with each other: the ids of the elements it changes or
 * names as a parent, `#board` for board properties, and `#vote <user>` for a
 * person's votes (a vote also depends on the board's open round).
 *
 * Two ops whose footprints don't meet are independent: transforming either
 * past the other leaves it as it is (see `transform`). Element ids never
 * contain `#`, so the other keys can't collide with one.
 */

import type { Op } from './types';

const BOARD = '#board';
const vote = (user: string) => `#vote ${user}`;

/**
 * The op's footprint, or null when it has to be treated as touching
 * everything: a create with an element whose `parent` is explicitly null,
 * which a transform past any delete rewrites (it drops the null).
 */
export function footprint(op: Op): Set<string> | null {
  const keys = new Set<string>();
  return addKeys(op, keys) ? keys : null;
}

/** Whether `op` touches any of `keys` (always true for an op whose footprint is null). */
export function meets(op: Op, keys: ReadonlySet<string>): boolean {
  switch (op.type) {
    case 'batch':
      return op.ops.some((o) => meets(o, keys));
    case 'create':
      return op.elements.some((e) => e.parent === null || keys.has(e.id) || (typeof e.parent === 'string' && keys.has(e.parent)));
    case 'delete':
      return op.ids.some((id) => keys.has(id));
    case 'set':
      return keys.has(op.id) || (typeof op.patch.parent === 'string' && keys.has(op.patch.parent));
    case 'insertText':
    case 'deleteText':
    case 'formatText':
      return keys.has(op.id);
    case 'setBoard':
      return keys.has(BOARD);
    case 'vote':
      return keys.has(BOARD) || keys.has(vote(op.user));
  }
}

/** Adds the op's keys; false when its footprint is everything. */
function addKeys(op: Op, keys: Set<string>): boolean {
  switch (op.type) {
    case 'batch':
      return op.ops.every((o) => addKeys(o, keys));
    case 'create':
      for (const e of op.elements) {
        if (e.parent === null) return false;
        keys.add(e.id);
        if (typeof e.parent === 'string') keys.add(e.parent);
      }
      return true;
    case 'delete':
      for (const id of op.ids) keys.add(id);
      return true;
    case 'set':
      keys.add(op.id);
      if (typeof op.patch.parent === 'string') keys.add(op.patch.parent);
      return true;
    case 'insertText':
    case 'deleteText':
    case 'formatText':
      keys.add(op.id);
      return true;
    case 'setBoard':
      keys.add(BOARD);
      return true;
    case 'vote':
      keys.add(BOARD);
      keys.add(vote(op.user));
      return true;
  }
}
