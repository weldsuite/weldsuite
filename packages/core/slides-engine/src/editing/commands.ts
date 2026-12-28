/**
 * Editing commands: each turns an intent (add a slide, group these shapes)
 * into one op against the current presentation. They never change it
 * themselves; the editor sends the op through the collab client, which
 * applies it and keeps its inverse for undo.
 */

import { PARA, freshIds, newId, type Content } from '@weldsuite/docs-engine';
import { slideFromLayout } from '../model/defaults';
import { ownedStoryIds, textStoryId, type Presentation } from '../model/presentation';
import type { ConnectorEnd, EffectNode, ElementNode, SlideNode, SlidesNode } from '../model/types';
import { batch, type Op } from '../ops/types';
import { keyAt, keysAt } from './order';

export type MakeId = () => string;

/** Ids in the order they first appear, without repeats. */
function unique(ids: Iterable<string>): string[] {
  return [...new Set(ids)];
}

// ---------------------------------------------------------------------------
// Slides

/**
 * A new slide after `after` (or at the end) on `layout`; by default on the
 * layout of the slide it follows, except that a title slide is followed by
 * its master's "title and content" layout, as in PowerPoint. Returns the op
 * and the new slide's id.
 */
export function addSlide(p: Presentation, opts: { after?: string | null; layout?: string } = {}, makeId: MakeId = newId): { op: Op; slide: string } {
  const slides = p.slides();
  const afterIndex = opts.after ? slides.findIndex((s) => s.id === opts.after) : slides.length - 1;
  const prev = slides[afterIndex];
  const layouts = p.allLayouts();
  let layout = opts.layout ? p.get(opts.layout, 'layout') : undefined;
  if (!layout && prev) {
    const prevLayout = p.effectiveLayout(prev);
    layout = prevLayout?.type === 'title' ? (p.layouts(prevLayout.master).find((l) => l.type === 'obj') ?? prevLayout) : prevLayout;
  }
  layout ??= layouts.find((l) => l.type === 'obj') ?? layouts[0];
  if (!layout) throw new Error('the presentation has no layouts');
  const nodes = slideFromLayout(p.nodes.values(), layout, keyAt(slides, afterIndex + 1), makeId);
  return { op: { type: 'create', nodes }, slide: nodes[0]!.id };
}

/** Copies of slides, each right after its original (in show order), with everything on them. */
export function duplicateSlides(p: Presentation, ids: string[], makeId: MakeId = newId): { op: Op; slides: string[] } {
  const slides = p.slides();
  const chosen = slides.filter((s) => ids.includes(s.id));
  const nodes: SlidesNode[] = [];
  const text: Record<string, Content> = {};
  const created: string[] = [];
  for (const slide of chosen) {
    const copyId = makeId();
    created.push(copyId);
    const copy: SlideNode = { ...structuredClone(slide), id: copyId, order: keyAt(slides, slides.indexOf(slide) + 1) };
    nodes.push(copy);
    copyStories(p, slide, copy, text, makeId);
    const map = new Map<string, string>([[slide.id, copyId]]);
    const elements = p.paintOrder(slide.id);
    for (const el of elements) map.set(el.id, makeId());
    for (const el of elements) nodes.push(copyElement(p, el, map, copyId, text, makeId));
    for (const effect of p.effects(slide.id)) nodes.push(copyEffect(effect, map, copyId, makeId));
  }
  return { op: { type: 'create', nodes, text }, slides: created };
}

/** Deletes slides with everything on them. */
export function deleteSlides(p: Presentation, ids: string[]): Op {
  const slides = ids.filter((id) => p.get(id, 'slide'));
  if (!slides.length) return batch([]);
  return { type: 'delete', ids: unique(slides.flatMap((id) => [...p.dependents(id), id])) };
}

/** Moves slides (keeping their relative order) to before `before`, or to the end. */
export function moveSlides(p: Presentation, ids: string[], before: string | null): Op {
  const slides = p.slides();
  const moving = slides.filter((s) => ids.includes(s.id));
  if (!moving.length) return batch([]);
  const rest = slides.filter((s) => !ids.includes(s.id));
  const at = before === null ? rest.length : rest.findIndex((s) => s.id === before);
  const index = at < 0 ? rest.length : at;
  const keys = keysAt(rest, index, moving.length);
  return batch(moving.map((s, i) => ({ type: 'set' as const, id: s.id, patch: { order: keys[i] } })));
}

/** Puts a slide on another layout. Its placeholders keep their own boxes; the layout's background, master and text styles apply. */
export function setSlideLayout(p: Presentation, slideId: string, layoutId: string): Op {
  if (!p.get(slideId, 'slide') || !p.get(layoutId, 'layout')) return batch([]);
  return { type: 'set', id: slideId, patch: { layout: layoutId } };
}

// ---------------------------------------------------------------------------
// Elements

/** The fields of a new element; the command gives it an id, owner and stacking order. */
export type NewElement = Omit<ElementNode, 'id' | 'kind' | 'owner' | 'order'> & { text?: Content };

/** New elements on top of `owner` (or of the group `parent`). Returns the op and their ids. */
export function insertElements(
  p: Presentation,
  owner: string,
  elements: NewElement[],
  opts: { parent?: string } = {},
  makeId: MakeId = newId,
): { op: Op; ids: string[] } {
  const siblings = opts.parent ? p.children(opts.parent) : p.elements(owner);
  const keys = keysAt(siblings, siblings.length, elements.length);
  const nodes: ElementNode[] = [];
  const text: Record<string, Content> = {};
  elements.forEach(({ text: content, ...fields }, i) => {
    const el: ElementNode = { ...fields, id: makeId(), kind: 'element', owner, order: keys[i]! };
    if (opts.parent) el.parent = opts.parent;
    nodes.push(el);
    if (content && ownedStoryIds(el).length) text[textStoryId(el.id)] = withFinalPara(content);
  });
  const op: Op = Object.keys(text).length ? { type: 'create', nodes, text } : { type: 'create', nodes };
  return { op, ids: nodes.map((n) => n.id) };
}

function withFinalPara(content: Content): Content {
  return content.text.endsWith(PARA) ? content : { ...content, text: content.text + PARA };
}

/** Deletes elements with what is in them (a group's contents) and the effects that animate them. */
export function deleteElements(p: Presentation, ids: string[]): Op {
  const elements = ids.filter((id) => p.get(id, 'element'));
  if (!elements.length) return batch([]);
  return { type: 'delete', ids: unique(elements.flatMap((id) => [id, ...p.dependents(id)])) };
}

/** Copies of elements on the same owner, moved by `offset` points, on top. */
export function duplicateElements(p: Presentation, ids: string[], offset = 12, makeId: MakeId = newId): { op: Op; ids: string[] } {
  const chosen = ids.map((id) => p.get(id, 'element')).filter((el): el is ElementNode => el !== undefined);
  if (!chosen.length) return { op: batch([]), ids: [] };
  const owner = chosen[0]!.owner;
  // Top-level copies of the chosen elements (not of ones inside a chosen group twice), in stacking order.
  const tops = p
    .paintOrder(owner)
    .filter((el) => chosen.some((c) => c.id === el.id) && !chosen.some((c) => c.type === 'group' && p.descendants(c.id).includes(el.id)));
  const map = new Map<string, string>();
  const all = tops.flatMap((el) => [el, ...p.descendants(el.id).map((id) => p.nodes.get(id) as ElementNode)]);
  for (const el of all) map.set(el.id, makeId());
  const nodes: SlidesNode[] = [];
  const text: Record<string, Content> = {};
  const siblings = p.elements(owner);
  const keys = keysAt(siblings, siblings.length, tops.length);
  for (const el of all) {
    const copy = copyElement(p, el, map, owner, text, makeId);
    copy.x += offset;
    copy.y += offset;
    const top = tops.indexOf(el);
    if (top >= 0) {
      copy.order = keys[top]!;
      // A copy of an element in a group the copy is not part of goes to the top level.
      if (copy.parent && !map.has(el.parent!)) delete copy.parent;
    }
    nodes.push(copy);
  }
  const op: Op = Object.keys(text).length ? { type: 'create', nodes, text } : { type: 'create', nodes };
  return { op, ids: tops.map((el) => map.get(el.id)!) };
}

/** Elements taken out of a deck, to paste into it or another one: see `copyElements`. */
export interface CopiedElements {
  /** The elements, each followed by what is in it (a group's contents, whose `parent` is the group). */
  elements: ElementNode[];
  /** Their stories: a text box's text, a table element's table. */
  text: Record<string, Content>;
}

/**
 * The elements `ids` with everything in them (a group's contents, a table's
 * cells, the text), in stacking order. An element of a group the copy leaves
 * out stands on its own, and a connector's end glued to one is a free end.
 */
export function copyElements(p: Presentation, ids: string[]): CopiedElements {
  const chosen = ids.map((id) => p.get(id, 'element')).filter((el): el is ElementNode => el !== undefined);
  const wanted = new Set(chosen.flatMap((el) => (el.type === 'group' ? [el.id, ...p.descendants(el.id)] : [el.id])));
  // Paint order lists a group right before what is in it.
  const originals = unique(chosen.map((el) => el.owner)).flatMap((owner) => p.paintOrder(owner).filter((el) => wanted.has(el.id)));
  const text: Record<string, Content> = {};
  for (const sid of originals.flatMap(ownedStoryIds)) {
    const story = p.text.stories.get(sid);
    if (story) text[sid] = p.text.extract(sid, 0, story.length);
  }
  return { elements: originals.map((el) => detached(el, wanted)), text };
}

/** A copy of an element without its ties (group, connector ends) to elements that are not in `kept`. */
function detached(el: ElementNode, kept: ReadonlySet<string>): ElementNode {
  const copy = structuredClone(el);
  if (copy.parent && !kept.has(copy.parent)) delete copy.parent;
  for (const side of ['start', 'end'] as const) {
    const at = copy[side];
    if (at?.el && !kept.has(at.el)) copy[side] = { x: at.x, y: at.y };
  }
  return copy;
}

/** The outermost copied group an element is in, or the element itself. */
function outermost(el: ElementNode, byId: ReadonlyMap<string, ElementNode>): ElementNode {
  let top = el;
  const seen = new Set<string>();
  for (let up = byId.get(top.parent ?? ''); up && !seen.has(up.id); up = byId.get(top.parent ?? '')) {
    seen.add(up.id);
    top = up;
  }
  return top;
}

/** A connector's end moved with it, and glued to the copy (`map`: old id → new id) of what it was glued to. */
function movedEnd(at: ConnectorEnd, dx: number, dy: number, map: ReadonlyMap<string, string>): ConnectorEnd {
  const moved: ConnectorEnd = { x: at.x + dx, y: at.y + dy };
  const el = at.el ? map.get(at.el) : undefined;
  if (el) Object.assign(moved, { ...at, x: moved.x, y: moved.y, el });
  return moved;
}

/** A copied element's text or table for the element `to`, with fresh ids for what is in it. */
function pastedStory(from: ElementNode, to: ElementNode, text: Record<string, Content>, makeId: MakeId): Record<string, Content> {
  const [source] = ownedStoryIds(from);
  const [target] = ownedStoryIds(to);
  const content = source ? text[source] : undefined;
  if (!target || !content) return {};
  const fresh = freshIds(content, makeId);
  return { [target]: to.type === 'table' ? renameTopTable(fresh, to.id) : withFinalPara(fresh) };
}

/**
 * Pastes copied elements on top of `owner` under new ids, each moved by what
 * `offset` says for it (what is in a group moves with the group). Returns the
 * op and the ids of the top-level copies.
 */
export function pasteElements(
  p: Presentation,
  owner: string,
  copied: CopiedElements,
  offset: (el: ElementNode) => { dx: number; dy: number } = () => ({ dx: 0, dy: 0 }),
  makeId: MakeId = newId,
): { op: Op; ids: string[] } {
  if (!copied.elements.length) return { op: batch([]), ids: [] };
  const map = new Map(copied.elements.map((el) => [el.id, makeId()]));
  const byId = new Map(copied.elements.map((el) => [el.id, el]));
  const tops = copied.elements.filter((el) => !byId.has(el.parent ?? ''));
  const siblings = p.elements(owner);
  const keys = keysAt(siblings, siblings.length, tops.length);
  const text: Record<string, Content> = {};
  const nodes = copied.elements.map((el) => {
    const { dx, dy } = offset(outermost(el, byId));
    const copy: ElementNode = { ...structuredClone(el), id: map.get(el.id)!, kind: 'element', owner, x: el.x + dx, y: el.y + dy };
    const parent = map.get(el.parent ?? '');
    if (parent) copy.parent = parent;
    else {
      delete copy.parent;
      copy.order = keys[tops.indexOf(el)]!;
    }
    if (el.start) copy.start = movedEnd(el.start, dx, dy, map);
    if (el.end) copy.end = movedEnd(el.end, dx, dy, map);
    Object.assign(text, pastedStory(el, copy, copied.text, makeId));
    return copy;
  });
  const op: Op = Object.keys(text).length ? { type: 'create', nodes, text } : { type: 'create', nodes };
  return { op, ids: tops.map((el) => map.get(el.id)!) };
}

/** Groups elements of one owner and level: a new group at the topmost one's place. */
export function groupElements(p: Presentation, ids: string[], makeId: MakeId = newId): { op: Op; group: string | null } {
  const chosen = unique(ids).map((id) => p.get(id, 'element')).filter((el): el is ElementNode => el !== undefined);
  if (chosen.length < 2) return { op: batch([]), group: null };
  const owner = chosen[0]!.owner;
  const parent = p.effectiveParent(chosen[0]!);
  if (chosen.some((el) => el.owner !== owner || p.effectiveParent(el) !== parent)) return { op: batch([]), group: null };
  const siblings = parent ? p.children(parent) : p.elements(owner);
  const members = siblings.filter((s) => chosen.some((c) => c.id === s.id));
  const box = bounds(members);
  const group: ElementNode = { id: makeId(), kind: 'element', type: 'group', owner, order: members.at(-1)!.order, ...box };
  if (parent) group.parent = parent;
  return {
    op: batch([{ type: 'create', nodes: [group] }, ...members.map((m) => ({ type: 'set' as const, id: m.id, patch: { parent: group.id } }))]),
    group: group.id,
  };
}

/** Takes a group's elements out of it, at its place in the stacking order, and removes it. */
export function ungroup(p: Presentation, groupId: string): Op {
  const group = p.get(groupId, 'element');
  if (!group || group.type !== 'group') return batch([]);
  const parent = p.effectiveParent(group);
  const siblings = parent ? p.children(parent) : p.elements(group.owner);
  const others = siblings.filter((s) => s.id !== groupId);
  const index = siblings.findIndex((s) => s.id === groupId);
  const members = p.children(groupId);
  const keys = keysAt(others, index, members.length);
  const effects = p.dependents(groupId).filter((id) => p.nodes.get(id)?.kind === 'effect');
  return batch([
    ...members.map((m, i) => ({ type: 'set' as const, id: m.id, patch: { parent: parent ?? null, order: keys[i] } })),
    { type: 'delete', ids: [groupId, ...effects] },
  ]);
}

export type StackMove = 'front' | 'back' | 'forward' | 'backward';

/** Moves elements (of one owner and level) in the stacking order, keeping their relative order. */
export function reorderElements(p: Presentation, ids: string[], move: StackMove): Op {
  const first = ids.map((id) => p.get(id, 'element')).find((el) => el !== undefined);
  if (!first) return batch([]);
  const parent = p.effectiveParent(first);
  const siblings = parent ? p.children(parent) : p.elements(first.owner);
  const moving = siblings.filter((s) => ids.includes(s.id));
  const rest = siblings.filter((s) => !ids.includes(s.id));
  let at: number;
  switch (move) {
    case 'front':
      at = rest.length;
      break;
    case 'back':
      at = 0;
      break;
    case 'forward': {
      // Past the first other element above the topmost moving one.
      const top = siblings.indexOf(moving.at(-1)!);
      const above = siblings.slice(top + 1).find((s) => !ids.includes(s.id));
      at = above ? rest.indexOf(above) + 1 : rest.length;
      break;
    }
    case 'backward': {
      const bottom = siblings.indexOf(moving[0]!);
      const below = siblings.slice(0, bottom).reverse().find((s) => !ids.includes(s.id));
      at = below ? rest.indexOf(below) : 0;
      break;
    }
  }
  const keys = keysAt(rest, at, moving.length);
  return batch(moving.map((m, i) => ({ type: 'set' as const, id: m.id, patch: { order: keys[i] } })));
}

// ---------------------------------------------------------------------------
// Text

/** Replaces all of a story's text with plain text (paragraphs split on newlines), keeping the first paragraph's formatting. */
export function setStoryText(p: Presentation, storyId: string, text: string): Op {
  const story = p.text.stories.get(storyId);
  if (!story) return batch([]);
  const ops: Op[] = [];
  if (story.length > 1) ops.push({ type: 'text', op: { type: 'delete', story: storyId, from: 0, to: story.length - 1 } });
  const clean = text.replace(/\r\n?/g, PARA);
  if (clean) ops.push({ type: 'text', op: { type: 'insert', story: storyId, at: 0, content: { text: clean } } });
  return batch(ops);
}

// ---------------------------------------------------------------------------
// Copying

/** The smallest box around elements, ignoring rotation. */
function bounds(elements: ElementNode[]): { x: number; y: number; w: number; h: number } {
  const x = Math.min(...elements.map((e) => e.x));
  const y = Math.min(...elements.map((e) => e.y));
  const right = Math.max(...elements.map((e) => e.x + e.w));
  const bottom = Math.max(...elements.map((e) => e.y + e.h));
  return { x, y, w: right - x, h: bottom - y };
}

/** A copy of an element under new ids (`map`: old id → new id) on `owner`, its story content added to `text`. */
function copyElement(p: Presentation, el: ElementNode, map: Map<string, string>, owner: string, text: Record<string, Content>, makeId: MakeId): ElementNode {
  const copy: ElementNode = { ...structuredClone(el), id: map.get(el.id)!, owner };
  if (el.parent) {
    const parent = map.get(el.parent);
    if (parent) copy.parent = parent;
    else delete copy.parent;
  }
  for (const end of [copy.start, copy.end]) if (end?.el && map.has(end.el)) end.el = map.get(end.el);
  copyStories(p, el, copy, text, makeId);
  return copy;
}

function copyEffect(effect: EffectNode, map: Map<string, string>, slide: string, makeId: MakeId): EffectNode {
  const copy: EffectNode = { ...structuredClone(effect), id: makeId(), slide, target: map.get(effect.target) ?? effect.target };
  if (effect.triggerShape) copy.triggerShape = map.get(effect.triggerShape) ?? effect.triggerShape;
  return copy;
}

/** Copies a node's stories onto its copy's, with fresh ids for the objects in them. */
function copyStories(p: Presentation, from: SlidesNode, to: SlidesNode, text: Record<string, Content>, makeId: MakeId): void {
  const sources = ownedStoryIds(from);
  const targets = ownedStoryIds(to);
  sources.forEach((sid, i) => {
    const story = p.text.stories.get(sid);
    if (!story) return;
    let content = freshIds(p.text.extract(sid, 0, story.length), makeId);
    // A table element's table carries the element's id.
    if (to.kind === 'element' && to.type === 'table') content = renameTopTable(content, to.id);
    text[targets[i]!] = content;
  });
}

/** The content of a table element's story with its table under `id` (and its cells' stories with it). */
function renameTopTable(content: Content, id: string): Content {
  const top = content.objects?.find(([, obj]) => obj.kind === 'table');
  if (!top) return content;
  const old = (top[1] as { id: string }).id;
  const tables = { ...content.tables };
  tables[id] = tables[old]!;
  delete tables[old];
  const stories: Record<string, Content> = {};
  for (const [sid, story] of Object.entries(content.stories ?? {})) {
    stories[sid.startsWith(`cell:${old}:`) ? `cell:${id}:${sid.slice(old.length + 6)}` : sid] = story;
  }
  return {
    ...content,
    objects: content.objects!.map(([at, obj]) => [at, obj === top[1] ? { ...obj, id } : obj]),
    tables,
    stories,
  };
}

/** Placeholders each kind of object may take the place of, as PowerPoint fills a content placeholder. */
const PLACEHOLDER_TARGETS: Partial<Record<ElementNode['type'], readonly string[]>> = {
  chart: ['chart', 'obj', 'body'],
  table: ['tbl', 'obj', 'body'],
  picture: ['pic', 'obj', 'body'],
  media: ['media', 'obj', 'body'],
};

/**
 * Where a new chart, table, picture or video (media) goes on `owner`: into the first
 * empty placeholder that takes it (a content placeholder with no text),
 * which it then replaces, or where it was asked to go. A picture or video
 * keeps its shape and is centred in the placeholder's box.
 */
export function placeInPlaceholder(p: Presentation, owner: string, element: NewElement): { element: NewElement; replaces: string | null } {
  const targets = PLACEHOLDER_TARGETS[element.type];
  if (!targets) return { element, replaces: null };
  const target = p
    .elements(owner)
    .filter((el) => el.placeholder && targets.includes(el.placeholder.type))
    .sort((a, b) => targets.indexOf(a.placeholder!.type) - targets.indexOf(b.placeholder!.type))
    .find((el) => {
      const story = p.text.story(textStoryId(el.id));
      return !story || story.text().trim() === '';
    });
  if (!target) return { element, replaces: null };
  let { x, y, w, h } = target;
  if ((element.type === 'picture' || element.type === 'media') && element.w > 0 && element.h > 0) {
    const scale = Math.min(w / element.w, h / element.h);
    const fw = element.w * scale;
    const fh = element.h * scale;
    x += (w - fw) / 2;
    y += (h - fh) / 2;
    w = fw;
    h = fh;
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return { element: { ...element, x: round(x), y: round(y), w: round(w), h: round(h) }, replaces: target.id };
}
