/**
 * Applies an op to a presentation in place and returns its exact inverse
 * (what undo replays). An op on a node or story that is gone does nothing
 * and returns a no-op inverse.
 */

import { applyOp as applyDocOp, contentToPiece, emptyStory, Story, type Content } from '@weldsuite/docs-engine';
import { ownedStoryIds, type Presentation } from '../model/presentation';
import type { SlidesNode } from '../model/types';
import { NOOP, batch, normalize, type Op, type OpOf } from './types';

/** Keys whose change moves a node in an index (stacking, slide order, grouping). */
const STRUCTURAL_KEYS = ['order', 'parent', 'layout', 'master', 'target'];

export function applyOp(p: Presentation, op: Op): Op {
  const inverse = applySimple(p, op);
  p.version++;
  return inverse;
}

function applySimple(p: Presentation, op: Op): Op {
  switch (op.type) {
    case 'batch': {
      const inverses: Op[] = [];
      for (const o of op.ops) inverses.push(applySimple(p, o));
      return batch(inverses.reverse());
    }
    case 'create':
      return applyCreate(p, op);
    case 'delete':
      return applyDelete(p, op);
    case 'set':
      return applySet(p, op);
    case 'text':
      return applyText(p, op);
    case 'setProps':
      return applySetProps(p, op);
  }
}

/** A node as stored: `parent: null` is the top level, kept as an absent key. */
function tidy(node: SlidesNode): SlidesNode {
  if (node.kind === 'element' && node.parent === null) {
    const copy = { ...node };
    delete copy.parent;
    return copy;
  }
  return node;
}

function applyCreate(p: Presentation, op: OpOf<'create'>): Op {
  for (const node of op.nodes) {
    if (p.nodes.has(node.id)) throw new Error(`node ${node.id} already exists`);
    p.nodes.set(node.id, tidy(structuredClone(node)));
    p.touch(node.id, true);
    for (const sid of ownedStoryIds(node)) {
      if (p.text.stories.has(sid)) continue;
      const content = op.text?.[sid];
      if (content) {
        p.text.stories.set(sid, Story.from(sid, contentToPiece(content, p.text.textStyles)));
        p.text.addOwned(content);
      } else {
        p.text.stories.set(sid, emptyStory(sid, p.text.textStyles));
      }
    }
  }
  return { type: 'delete', ids: op.nodes.map((n) => n.id) };
}

function applyDelete(p: Presentation, op: OpOf<'delete'>): Op {
  const removed: SlidesNode[] = [];
  const text: Record<string, Content> = {};
  for (const id of op.ids) {
    const node = p.nodes.get(id);
    if (!node) continue;
    removed.push(node);
    for (const sid of ownedStoryIds(node)) {
      const story = p.text.stories.get(sid);
      if (!story) continue;
      const content = p.text.extract(sid, 0, story.length);
      if (!isEmptyStoryContent(content)) text[sid] = content;
      p.text.removeOwned(sid, 0, story.length);
      p.text.stories.delete(sid);
    }
    p.nodes.delete(id);
    p.touch(id, true);
  }
  if (!removed.length) return NOOP;
  return Object.keys(text).length ? { type: 'create', nodes: removed, text } : { type: 'create', nodes: removed };
}

/** One empty paragraph with no properties: what a story starts as, so it need not travel. */
function isEmptyStoryContent(c: Content): boolean {
  return c.text === '\n' && !c.runs?.length && !c.paras?.some(([, props]) => Object.keys(props).length > 0) && !c.objects?.length;
}

function patched<T extends object>(target: T, patch: Record<string, unknown>): { next: T; revert: Record<string, unknown> } {
  const next = { ...target } as Record<string, unknown>;
  const revert: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    revert[k] = k in next ? structuredClone(next[k]) : null;
    if (v === null) delete next[k];
    else next[k] = structuredClone(v);
  }
  return { next: next as T, revert };
}

function applySet(p: Presentation, op: OpOf<'set'>): Op {
  const node = p.nodes.get(op.id);
  if (!node) return NOOP;
  const { next, revert } = patched(node, op.patch);
  p.nodes.set(op.id, tidy(next));
  p.touch(op.id, STRUCTURAL_KEYS.some((k) => k in op.patch));
  return { type: 'set', id: op.id, patch: revert };
}

function applyText(p: Presentation, op: OpOf<'text'>): Op {
  const inverse = applyDocOp(p.text, op.op);
  return normalize({ type: 'text', op: inverse });
}

function applySetProps(p: Presentation, op: OpOf<'setProps'>): Op {
  const { next, revert } = patched(p.props, op.patch);
  p.props = next;
  return { type: 'setProps', patch: revert };
}
