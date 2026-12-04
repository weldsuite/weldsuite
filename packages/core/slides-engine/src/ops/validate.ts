/**
 * Whether a (well-formed) op fits the presentation it is about to be applied
 * to. The room runs this on every op after transforming it, so a client can
 * never break what the editor, layout and renderers rely on:
 *
 * - new ids are fresh, and a new node's lifelines exist (an element's
 *   slide, layout or master; an effect's slide and target; a comment's
 *   slide; a layout's master);
 * - a reference to an existing node points at the right kind of node (an
 *   element's group is a group on the same slide, an effect's target an
 *   element on its slide, …);
 * - text goes only into stories that nodes own, a text box holds no tables,
 *   and a table element's story is exactly its table;
 * - the presentation stays within its limits.
 *
 * A reference to a node that no longer exists passes: someone may have
 * deleted it meanwhile, and the model treats it as absent (see transform).
 * So does an edit of a node or story that is gone: it does nothing.
 */

import { PARA, validateContent, validateOp as validateDocOp, type Content, type Op as DocOp } from '@weldsuite/docs-engine';
import { ownedStoryIds, storyOwner, type Presentation } from '../model/presentation';
import { LIMITS, isPatchFor } from '../model/schema';
import type { NodeKind, SlidesNode } from '../model/types';
import { applyOp } from './apply';
import type { Op, OpOf, SimpleOp } from './types';

export function validateOp(p: Presentation, op: Op): string | null {
  if (op.type !== 'batch') return validateSimple(p, op);
  // Each op of a batch applies to what the ones before it left, so check
  // them in turn on the presentation itself, then put it back as it was.
  const inverses: Op[] = [];
  let error: string | null = null;
  try {
    for (const o of op.ops) {
      error = validateOp(p, o);
      if (error) break;
      inverses.push(applyOp(p, o));
    }
  } catch (e) {
    error = e instanceof Error ? e.message : 'op could not be applied';
  }
  for (let i = inverses.length - 1; i >= 0; i--) applyOp(p, inverses[i]!);
  return error;
}

function validateSimple(p: Presentation, op: SimpleOp): string | null {
  switch (op.type) {
    case 'create':
      return validateCreate(p, op);
    case 'set':
      return validateSet(p, op);
    case 'text':
      return validateText(p, op.op);
    case 'delete':
    case 'setProps':
      return null;
  }
}

/** A node in the presentation, or earlier in the same create. */
export type Lookup = (id: string) => SlidesNode | undefined;

function validateCreate(p: Presentation, op: OpOf<'create'>): string | null {
  // The nodes of one create may refer to each other in any order.
  const created = new Map<string, SlidesNode>();
  let slides = p.slides().length;
  for (const node of op.nodes) {
    if (created.has(node.id) || p.nodes.has(node.id) || p.hasId(node.id)) return `node ${node.id} already exists`;
    created.set(node.id, node);
    if (node.kind === 'slide') slides++;
  }
  const lookup: Lookup = (id) => created.get(id) ?? p.nodes.get(id);
  for (const node of op.nodes) {
    const error = checkLifelines(node, lookup) ?? checkRefs(node, node, lookup);
    if (error) return error;
  }
  if (p.size + created.size > LIMITS.nodes) return 'the presentation is full';
  if (slides > LIMITS.slides) return 'too many slides';
  // Story content only for stories the new nodes own, valid and with fresh ids.
  const owned = new Set(op.nodes.flatMap(ownedStoryIds));
  for (const [sid, content] of Object.entries(op.text ?? {})) {
    if (!owned.has(sid)) return `story ${sid} has no node`;
    if (!content.text.endsWith(PARA)) return `story ${sid} does not end its last paragraph`;
    const error = validateContent(p.text, content) ?? checkStoryObjects(created.get(storyOwner(sid) ?? ''), sid, content);
    if (error) return error;
  }
  for (const node of op.nodes) {
    if (node.kind === 'element' && node.type === 'table' && !op.text?.[`t:${node.id}`]) return 'a table element needs its table';
  }
  return null;
}

function isKind(node: SlidesNode | undefined, kinds: readonly NodeKind[]): boolean {
  return node !== undefined && kinds.includes(node.kind);
}

/** What a new node lives on exists. */
export function checkLifelines(node: SlidesNode, lookup: Lookup): string | null {
  switch (node.kind) {
    case 'layout':
      return isKind(lookup(node.master), ['master']) ? null : 'a layout belongs to a master';
    case 'element':
      return isKind(lookup(node.owner), ['slide', 'layout', 'master']) ? null : 'an element is on a slide, layout or master';
    case 'effect':
      if (!isKind(lookup(node.slide), ['slide'])) return 'an effect is on a slide';
      return lookup(node.target) ? null : 'an effect animates an element';
    case 'comment':
      return isKind(lookup(node.slide), ['slide']) ? null : 'a comment is on a slide';
    default:
      return null;
  }
}

/** The references in `fields` (a node, or a patch of `node`) that exist point at the right kind of node. */
export function checkRefs(node: SlidesNode, fields: object, lookup: Lookup): string | null {
  const values = fields as Record<string, unknown>;
  const ref = (key: string) => (typeof values[key] === 'string' ? lookup(values[key] as string) : undefined);
  const onSlide = (el: SlidesNode | undefined, slide: string) => el === undefined || (el.kind === 'element' && el.owner === slide);
  switch (node.kind) {
    case 'master': {
      const theme = ref('theme');
      return theme && theme.kind !== 'theme' ? 'a master uses a theme' : null;
    }
    case 'slide': {
      const layout = ref('layout');
      return layout && layout.kind !== 'layout' ? 'a slide uses a layout' : null;
    }
    case 'element': {
      if (values.parent === node.id) return 'a group cannot contain itself';
      const group = ref('parent');
      if (group && (group.kind !== 'element' || group.type !== 'group' || group.owner !== node.owner)) {
        return 'an element goes in a group on its own slide';
      }
      return null;
    }
    case 'effect':
      if (!onSlide(ref('target'), node.slide)) return 'an effect animates an element on its slide';
      return onSlide(ref('triggerShape'), node.slide) ? null : 'a trigger shape is an element on the slide';
    case 'comment':
      return onSlide(ref('target'), node.slide) ? null : 'a comment points at an element on its slide';
    default:
      return null;
  }
}

function validateSet(p: Presentation, op: OpOf<'set'>): string | null {
  const node = p.nodes.get(op.id);
  if (!node) return null;
  if (!isPatchFor(node.kind, op.patch, node.kind === 'element' ? node.type : undefined)) return `not a valid change of a ${node.kind}`;
  return checkRefs(node, op.patch, (id) => p.nodes.get(id));
}

/** Objects text may hold: in a text box no tables (those are table elements); in a table cell, tables too. */
const SHAPE_OBJECTS: ReadonlySet<string> = new Set(['image', 'field', 'chip', 'equation']);
const CELL_OBJECTS: ReadonlySet<string> = new Set(['image', 'field', 'chip', 'equation', 'table']);

/**
 * The objects a story's content may hold: a table element's story exactly
 * its own table (whose id is the element's), any other story no page
 * structure, and a text box's no tables.
 */
export function checkStoryObjects(owner: SlidesNode | undefined, sid: string, content: Content): string | null {
  const objects = content.objects ?? [];
  const isTableStory = owner?.kind === 'element' && owner.type === 'table' && sid === `t:${owner.id}`;
  if (isTableStory) {
    const only = objects.length === 1 && objects[0]![1].kind === 'table' && objects[0]![1].id === owner.id;
    if (!only || content.text.length !== 2) return 'a table element holds exactly its table';
  } else {
    const allowed = sid.startsWith('cell:') ? CELL_OBJECTS : SHAPE_OBJECTS;
    for (const [, obj] of objects) if (!allowed.has(obj.kind)) return `a ${obj.kind} cannot go here`;
  }
  for (const [cellId, story] of Object.entries(content.stories ?? {})) {
    for (const [, obj] of story.objects ?? []) if (!CELL_OBJECTS.has(obj.kind)) return `a ${obj.kind} cannot go in ${cellId}`;
  }
  return null;
}

function validateText(p: Presentation, op: DocOp): string | null {
  if ('story' in op && typeof op.story === 'string') {
    const ownerId = storyOwner(op.story);
    if (ownerId === null) return 'text goes into a story of a node';
    const owner = p.nodes.get(ownerId);
    // A table element's own story is its table: edits go into the cells.
    if (owner?.kind === 'element' && owner.type === 'table' && op.story === `t:${owner.id}` && (op.type === 'insert' || op.type === 'delete')) {
      return 'edit a table in its cells';
    }
    if (op.type === 'insert') {
      const error = checkStoryObjects(owner, op.story, op.content);
      if (error) return error;
    }
  }
  if (op.type === 'insertTableDims') {
    for (const [cellId, story] of Object.entries(op.content?.stories ?? {})) {
      for (const [, obj] of story.objects ?? []) if (!CELL_OBJECTS.has(obj.kind)) return `a ${obj.kind} cannot go in ${cellId}`;
    }
  }
  return validateDocOp(p.text, op);
}
