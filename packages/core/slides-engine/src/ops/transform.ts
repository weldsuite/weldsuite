/**
 * `transform(a, b, aWins)`: `a` rewritten to apply after `b`, both made
 * against the same presentation. The room passes `aWins` true for the op it
 * is committing now and false for the one it committed earlier, so on a real
 * conflict the later op wins.
 *
 * The server sequences everything and clients rebase (@weldsuite/collab), so
 * the rules need not be symmetric, but both orders must end in the same
 * presentation: b then transform(a, b) equals a then transform(b, a).
 *
 * - Properties conflict per key: two `set`s of one node keep the keys they
 *   don't share; for a shared key the winner's value stays.
 * - A node lives on its lifelines (an element on its slide, layout or
 *   master; an effect on its slide and target; a comment on its slide; a
 *   layout on its master). Nodes created on something `b` deleted are not
 *   created, and a delete also removes what `b` created on the nodes it
 *   deletes, so neither order leaves one behind.
 * - An edit of a node `b` deleted becomes a no-op, and so does a text edit
 *   in a story whose node `b` deleted.
 * - Every other reference (a group, a trigger shape, a slide's layout, a
 *   master's theme, a comment's element) may point at something deleted
 *   meanwhile; the model treats it as absent, so it needs no rewriting.
 * - Text against text is docs-engine's transform.
 */

import { transform as transformDoc, type Op as DocOp } from '@weldsuite/docs-engine';
import { ownedStoryIds, storyOwner } from '../model/presentation';
import type { SlidesNode } from '../model/types';
import { NOOP, normalize, type Op, type OpOf, type SimpleOp } from './types';

export function transform(a: Op, b: Op, aWins: boolean): Op {
  if (b.type === 'batch') {
    let out = a;
    for (const bi of b.ops) out = transform(out, bi, aWins);
    return out;
  }
  if (a.type === 'batch') {
    let against: Op = b;
    const ops = a.ops.map((ai) => {
      const t = transform(ai, against, aWins);
      against = transform(against, ai, !aWins);
      return t;
    });
    return normalize({ type: 'batch', ops });
  }
  return normalize(transformSimple(a, b, aWins));
}

function transformSimple(a: SimpleOp, b: SimpleOp, aWins: boolean): Op {
  switch (b.type) {
    case 'create':
      return afterCreate(a, b);
    case 'delete':
      return afterDelete(a, b);
    case 'set':
      return a.type === 'set' && a.id === b.id ? withoutKeys(a, b.patch, aWins) : a;
    case 'text':
      return a.type === 'text' ? { type: 'text', op: transformDoc(a.op, b.op, aWins) } : a;
    case 'setProps':
      return a.type === 'setProps' ? withoutKeys(a, b.patch, aWins) : a;
  }
}

/** Ids a node cannot live without. */
export function lifelines(node: SlidesNode): string[] {
  switch (node.kind) {
    case 'element':
      return [node.owner];
    case 'effect':
      return [node.slide, node.target];
    case 'comment':
      return [node.slide];
    case 'layout':
      return [node.master];
    default:
      return [];
  }
}

/** The nodes of `nodes` that live, directly or through each other, on something in `gone`. */
function dependentsIn(nodes: readonly SlidesNode[], gone: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const node of nodes) {
      if (out.has(node.id) || gone.has(node.id)) continue;
      if (lifelines(node).some((id) => gone.has(id) || out.has(id))) {
        out.add(node.id);
        grew = true;
      }
    }
  }
  return out;
}

function afterCreate(a: SimpleOp, b: OpOf<'create'>): Op {
  if (a.type === 'delete') {
    // What `b` created on a node `a` deletes goes with it.
    const extra = dependentsIn(b.nodes, new Set(a.ids));
    return extra.size ? { type: 'delete', ids: [...a.ids, ...extra] } : a;
  }
  if (a.type !== 'create') return a;
  // A create racing a create of the same id (only undo re-creates ids): the earlier one stands.
  const taken = new Set(b.nodes.map((n) => n.id));
  if (!a.nodes.some((n) => taken.has(n.id))) return a;
  return keepNodes(a, a.nodes.filter((n) => !taken.has(n.id)));
}

function afterDelete(a: SimpleOp, b: OpOf<'delete'>): Op {
  const gone = new Set(b.ids);
  switch (a.type) {
    case 'set':
      return gone.has(a.id) ? NOOP : a;
    case 'text':
      return textTouchesGone(a.op, gone) ? NOOP : a;
    case 'create': {
      // Whatever lives on a deleted node is not created, nor what lives on that.
      const dropped = dependentsIn(a.nodes, gone);
      return dropped.size ? keepNodes(a, a.nodes.filter((n) => !dropped.has(n.id))) : a;
    }
    case 'delete':
      return { type: 'delete', ids: a.ids.filter((id) => !gone.has(id)) };
    default:
      return a;
  }
}

/** A create with only `nodes`, and only the story content those nodes own. */
function keepNodes(a: OpOf<'create'>, nodes: SlidesNode[]): Op {
  if (!a.text) return { type: 'create', nodes };
  const stories = new Set(nodes.flatMap(ownedStoryIds));
  const text = Object.fromEntries(Object.entries(a.text).filter(([sid]) => stories.has(sid)));
  return Object.keys(text).length ? { type: 'create', nodes, text } : { type: 'create', nodes };
}

/** Whether a docs op edits a story (or a table element) of a deleted node. */
function textTouchesGone(op: DocOp, gone: Set<string>): boolean {
  if ('story' in op && typeof op.story === 'string') {
    const owner = storyOwner(op.story);
    return owner !== null && gone.has(owner);
  }
  if ('table' in op && typeof op.table === 'string') return gone.has(op.table);
  return false;
}

function withoutKeys<T extends { patch: Record<string, unknown> }>(a: T, taken: Record<string, unknown>, aWins: boolean): T {
  if (aWins) return a;
  const patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a.patch)) if (!(k in taken)) patch[k] = v;
  return { ...a, patch };
}
