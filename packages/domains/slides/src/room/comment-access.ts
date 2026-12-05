/**
 * What a commenter may change: someone who can view a deck and holds
 * `presentations:comment`, but cannot edit it (plan: Access).
 *
 * What is said in a thread lives in the deck's WeldChat chat (ADR CHAT-007);
 * the deck holds each thread's pin (`comment` nodes: where it is, who
 * started it, whether it is resolved). The room checks a commenter's ops as
 * they would be applied, against the deck before them. A batch passes only
 * if every op in it does:
 *
 *   - `create` of comment pins they start (`createdBy` is them), nothing else;
 *   - `set` on their own pins (move them, re-target them), or only
 *     `resolved` on anyone's;
 *   - `delete` of their own pins.
 *
 * Anything else (text, slides, elements, the deck's properties) is refused
 * like a viewer's edit.
 */

import { unbatch, type CommentNode, type Op, type Presentation, type SlidesNode } from '@weldsuite/slides-engine';

/** Keys a commenter may change on their own pin. */
const OWN_PIN_KEYS = new Set(['x', 'y', 'target', 'resolved']);

export function isCommentersOp(op: Op, userId: string, p: Presentation): boolean {
  const created = new Map<string, SlidesNode>();
  const nodeOf = (id: string) => created.get(id) ?? p.node(id);
  const isOwnPin = (node: SlidesNode | undefined): node is CommentNode => node?.kind === 'comment' && node.createdBy === userId;
  return unbatch(op).every((o) => {
    switch (o.type) {
      case 'create':
        if (o.text && Object.keys(o.text).length) return false;
        return o.nodes.every((node) => {
          if (node.kind !== 'comment' || node.createdBy !== userId) return false;
          created.set(node.id, node);
          return true;
        });
      case 'set': {
        const node = nodeOf(o.id);
        if (!node) return true; // gone: the op does nothing
        if (node.kind !== 'comment') return false;
        const keys = Object.keys(o.patch);
        if (keys.every((k) => k === 'resolved')) return true;
        return isOwnPin(node) && keys.every((k) => OWN_PIN_KEYS.has(k));
      }
      case 'delete':
        return o.ids.every((id) => {
          const node = nodeOf(id);
          return !node || isOwnPin(node);
        });
      default:
        return false;
    }
  });
}
