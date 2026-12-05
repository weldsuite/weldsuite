/**
 * The slide master view's commands: add, duplicate, rename and delete
 * layouts. Each is one op against the presentation, like the engine's own
 * editing commands; nothing here changes the presentation itself.
 *
 * Slides inherit from their layout and its master (placeholders, text
 * styles, background), so editing a layout or master element is all it takes
 * for the change to show on every slide that uses it.
 */

import { freshIds, newId, type Content } from '@weldsuite/docs-engine';
import { keysBetween } from '@weldsuite/board-engine';
import {
  batch,
  FOOTER_PLACEHOLDERS,
  textStoryId,
  type ElementNode,
  type LayoutNode,
  type MasterNode,
  type Op,
  type Presentation,
  type SlidesNode,
} from '@weldsuite/slides-engine';

/** The key that sorts after `last` (or first, with none). */
function keyAfter(last: string | null): string {
  return keysBetween(last, null, 1)[0]!;
}

/** The master a layout belongs to, or the master itself. */
export function masterOf(p: Presentation, id: string | null): MasterNode | undefined {
  if (!id) return p.masters()[0];
  const node = p.nodes.get(id);
  if (node?.kind === 'master') return node;
  if (node?.kind === 'layout') return p.get(node.master, 'master');
  return p.masters()[0];
}

/** A layout with one title placeholder and the footers: the starting point of a layout made from scratch. */
export function addLayout(p: Presentation, masterId: string, makeId: () => string = newId): { op: Op; layout: string } | null {
  const master = p.get(masterId, 'master');
  if (!master) return null;
  const siblings = p.layouts(master.id);
  const layout: LayoutNode = { id: makeId(), kind: 'layout', master: master.id, order: keyAfter(siblings.at(-1)?.order ?? null), name: '', type: 'cust' };
  const fromMaster = p
    .elements(master.id)
    .filter((el) => el.placeholder && (el.placeholder.type === 'title' || FOOTER_PLACEHOLDERS.includes(el.placeholder.type)));
  const keys = keysBetween(null, null, Math.max(1, fromMaster.length));
  const nodes: SlidesNode[] = [layout];
  fromMaster.forEach((src, i) => {
    const el: ElementNode = {
      id: makeId(),
      kind: 'element',
      type: 'shape',
      owner: layout.id,
      order: keys[i]!,
      x: src.x,
      y: src.y,
      w: src.w,
      h: src.h,
      placeholder: { ...src.placeholder! },
      textBox: true,
    };
    nodes.push(el);
  });
  return { op: { type: 'create', nodes }, layout: layout.id };
}

/** A copy of a layout, right after it, with everything on it (the name gets `name` when given). */
export function duplicateLayout(p: Presentation, layoutId: string, name?: string, makeId: () => string = newId): { op: Op; layout: string } | null {
  const src = p.get(layoutId, 'layout');
  if (!src) return null;
  const siblings = p.layouts(src.master);
  const index = siblings.findIndex((l) => l.id === layoutId);
  const [order] = keysBetween(siblings[index]?.order ?? null, siblings[index + 1]?.order ?? null, 1);
  const copy: LayoutNode = { ...structuredClone(src), id: makeId(), order: order! };
  if (name !== undefined) copy.name = name;
  const nodes: SlidesNode[] = [copy];
  const text: Record<string, Content> = {};
  const elements = p.paintOrder(layoutId);
  const map = new Map(elements.map((el) => [el.id, makeId()]));
  for (const el of elements) {
    const next: ElementNode = { ...structuredClone(el), id: map.get(el.id)!, owner: copy.id };
    if (el.parent) {
      const parent = map.get(el.parent);
      if (parent) next.parent = parent;
      else delete next.parent;
    }
    nodes.push(next);
    const story = p.text.stories.get(textStoryId(el.id));
    if (story && el.type === 'shape') text[textStoryId(next.id)] = freshIds(p.text.extract(textStoryId(el.id), 0, story.length), makeId);
  }
  return { op: Object.keys(text).length ? { type: 'create', nodes, text } : { type: 'create', nodes }, layout: copy.id };
}

export function renameLayout(p: Presentation, layoutId: string, name: string): Op {
  if (!p.get(layoutId, 'layout')) return batch([]);
  return { type: 'set', id: layoutId, patch: { name: name.trim() } };
}

/** The layout slides move to when theirs goes: one of the same type, else the master's first. */
export function replacementLayout(p: Presentation, layoutId: string): LayoutNode | undefined {
  const src = p.get(layoutId, 'layout');
  if (!src) return undefined;
  const others = p.layouts(src.master).filter((l) => l.id !== layoutId);
  return others.find((l) => l.type && l.type === src.type) ?? others.find((l) => l.type === 'obj') ?? others[0];
}

/** Deletes a layout and what is on it; slides that used it go to another layout. Null when it is a master's last. */
export function deleteLayout(p: Presentation, layoutId: string): { op: Op; replacement: string } | null {
  const replacement = replacementLayout(p, layoutId);
  if (!replacement) return null;
  const slides = p.slides().filter((s) => s.layout === layoutId);
  const ops: Op[] = slides.map((s) => ({ type: 'set', id: s.id, patch: { layout: replacement.id } }));
  ops.push({ type: 'delete', ids: [...p.dependents(layoutId), layoutId] });
  return { op: batch(ops), replacement: replacement.id };
}

/** How many slides use a layout. */
export function layoutUses(p: Presentation, layoutId: string): number {
  return p.slides().filter((s) => p.effectiveLayout(s)?.id === layoutId).length;
}

/** What a layout is called on screen: its own name, else the translated name of its type. */
export function layoutLabel(layout: Pick<LayoutNode, 'name' | 'type'>, typeNames: Record<string, string>, fallback: string): string {
  return layout.name.trim() || (layout.type ? typeNames[layout.type] : undefined) || fallback;
}
