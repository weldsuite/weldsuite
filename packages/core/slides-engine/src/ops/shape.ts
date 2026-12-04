/**
 * Shape checks of untrusted JSON: an op from a browser is well-formed when
 * every field that normalize, transform and apply read has the type they
 * expect, all the way down. Checked before anything else touches it; a text
 * op is checked by docs-engine's own shape check.
 */

import { isWellFormedOp as isWellFormedDocOp } from '@weldsuite/docs-engine';
import { isAnyPatch, isId, isNode, isPresentationPatch } from '../model/schema';
import { TEXT_OP_TYPES, type Op } from './types';

const MAX_BATCH_DEPTH = 6;
const MAX_OPS = 20_000;
const MAX_CREATE = 10_000;

export function isWellFormedOp(v: unknown): v is Op {
  return check(v, 0, { ops: 0 });
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A docs op a presentation's text may take: one of TEXT_OP_TYPES, or a docs batch of them. */
function isTextOp(v: unknown, depth: number): boolean {
  if (!isObj(v)) return false;
  if (v.type === 'batch') return depth < MAX_BATCH_DEPTH && Array.isArray(v.ops) && v.ops.every((o) => isTextOp(o, depth + 1));
  return TEXT_OP_TYPES.includes(v.type as never);
}

/** Story content as a create carries it: what a docs insert of it at the start of a story would carry. */
function isStoryContent(v: unknown): boolean {
  return isObj(v) && isWellFormedDocOp({ type: 'insert', story: 's', at: 0, content: v });
}

function check(v: unknown, depth: number, counter: { ops: number }): boolean {
  if (!isObj(v)) return false;
  if (++counter.ops > MAX_OPS) return false;
  const keys = Object.keys(v);
  const only = (...allowed: string[]) => keys.every((k) => allowed.includes(k));
  switch (v.type) {
    case 'batch':
      return only('type', 'ops') && depth < MAX_BATCH_DEPTH && Array.isArray(v.ops) && v.ops.every((o) => check(o, depth + 1, counter));
    case 'create': {
      if (!only('type', 'nodes', 'text') || !Array.isArray(v.nodes) || v.nodes.length > MAX_CREATE || !v.nodes.every(isNode)) return false;
      if (v.text === undefined) return true;
      if (!isObj(v.text)) return false;
      const stories = Object.entries(v.text);
      return stories.length <= 2 * MAX_CREATE && stories.every(([sid, content]) => sid.length <= 128 && isStoryContent(content));
    }
    case 'delete':
      return only('type', 'ids') && Array.isArray(v.ids) && v.ids.length <= MAX_CREATE && v.ids.every(isId);
    case 'set':
      return only('type', 'id', 'patch') && isId(v.id) && isAnyPatch(v.patch);
    case 'text':
      return only('type', 'op') && isTextOp(v.op, depth) && isWellFormedDocOp(v.op);
    case 'setProps':
      return only('type', 'patch') && isPresentationPatch(v.patch);
    default:
      return false;
  }
}
