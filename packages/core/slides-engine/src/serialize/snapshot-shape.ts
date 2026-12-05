/**
 * Shape check for a whole presentation snapshot arriving from outside (an
 * import, an API call that creates a presentation from one, a stored
 * checkpoint). `Presentation.fromSnapshot` only looks at `version`; this
 * checks what the room checks in ops, so a snapshot passes exactly when the
 * ops that would build it do.
 */

import { BODY, isWellFormedSnapshot as isWellFormedDocSnapshot, type Content } from '@weldsuite/docs-engine';
import { ownedStoryIds, storyOwner, type PresentationSnapshot } from '../model/presentation';
import { LIMITS, isNode, isPresentationPatch } from '../model/schema';
import { SNAPSHOT_VERSION, type SlidesNode } from '../model/types';
import { checkLifelines, checkRefs, checkStoryObjects } from '../ops/validate';

function isPlain(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function isWellFormedSnapshot(v: unknown): v is PresentationSnapshot {
  if (!isPlain(v) || v.version !== SNAPSHOT_VERSION) return false;
  if (!isPlain(v.props) || v.props.width === undefined || v.props.height === undefined) return false;
  if (Object.values(v.props).includes(null) || !isPresentationPatch(v.props)) return false;
  if (!Array.isArray(v.nodes) || v.nodes.length > LIMITS.nodes || !v.nodes.every(isNode)) return false;
  if (!isWellFormedDocSnapshot(v.text)) return false;

  const nodes = new Map<string, SlidesNode>();
  for (const node of v.nodes as SlidesNode[]) {
    if (nodes.has(node.id)) return false;
    nodes.set(node.id, node);
  }
  if ([...nodes.values()].filter((n) => n.kind === 'slide').length > LIMITS.slides) return false;
  const lookup = (id: string) => nodes.get(id);
  for (const node of nodes.values()) {
    if (checkLifelines(node, lookup) || checkRefs(node, node, lookup)) return false;
  }

  // Every story belongs to a node (cells to their table, the body is unused), and every node has its stories.
  const { stories, tables } = v.text;
  for (const node of nodes.values()) {
    for (const sid of ownedStoryIds(node)) if (!(sid in stories)) return false;
  }
  for (const [sid, story] of Object.entries(stories)) {
    if (sid === BODY) continue;
    if (sid.startsWith('cell:')) {
      if (!(sid.split(':')[1]! in tables)) return false;
      if (checkStoryObjects(undefined, sid, story as Content)) return false;
      continue;
    }
    const owner = nodes.get(storyOwner(sid) ?? '');
    if (!owner || !ownedStoryIds(owner).includes(sid)) return false;
    if (checkStoryObjects(owner, sid, story as Content)) return false;
  }
  return true;
}
