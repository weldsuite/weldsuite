/**
 * Test helpers: a seeded random source and a random-op generator that only
 * makes ops `validateOp` accepts on the presentation it is given.
 */

import { keyBetween } from '@weldsuite/board-engine';
import { OBJECT, PARA, type Content } from '@weldsuite/docs-engine';
import {
  addSlide,
  deleteElements,
  deleteSlides,
  duplicateElements,
  duplicateSlides,
  groupElements,
  insertElements,
  moveSlides,
  reorderElements,
  ungroup,
  type StackMove,
} from './editing/commands';
import { notesStoryId, textStoryId, type Presentation } from './model/presentation';
import type { ElementNode, SlideNode } from './model/types';
import type { Op } from './ops/types';

export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

export function counterIds(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}${(++n).toString(36)}`;
}

function pick<T>(random: () => number, list: readonly T[]): T | undefined {
  return list.length ? list[Math.floor(random() * list.length)] : undefined;
}

const WORDS = ['plan', 'idea', 'goal', 'risk', ' ', PARA, 'é', '😀'];
const COLORS = ['FF0000', '00AA00', '0000FF', 'FFCC00'];

/** A table element's story content: a `rows` × `cols` table whose id is the element's. */
export function tableContent(id: string, rows: number, cols: number, makeId: () => string): Content {
  return {
    text: OBJECT + PARA,
    objects: [[0, { kind: 'table', id }]],
    tables: {
      [id]: {
        rows: Array.from({ length: rows }, () => ({ id: makeId() })),
        cols: Array.from({ length: cols }, () => ({ id: makeId(), width: 120 })),
      },
    },
  };
}

function slideElements(p: Presentation, slide: SlideNode): ElementNode[] {
  return p.paintOrder(slide.id);
}

/** A random op that is valid on `p`, or null when it could not make one. */
export function randomOp(p: Presentation, random: () => number, makeId: () => string): Op | null {
  const slides = p.slides();
  const slide = pick(random, slides);
  if (!slide) return addSlide(p, {}, makeId).op;
  const elements = slideElements(p, slide);
  const r = random();
  if (r < 0.06) return addSlide(p, { after: slide.id }, makeId).op;
  if (r < 0.08 && slides.length > 2) return deleteSlides(p, [slide.id]);
  if (r < 0.1) return duplicateSlides(p, [slide.id], makeId).op;
  if (r < 0.13) return moveSlides(p, [slide.id], pick(random, slides)!.id === slide.id ? null : pick(random, slides)!.id);
  if (r < 0.25 || elements.length < 2) return newElement(p, slide, random, makeId);
  if (r < 0.3) return deleteElements(p, [pick(random, elements)!.id]);
  if (r < 0.33) return duplicateElements(p, [pick(random, elements)!.id], 10, makeId).op;
  if (r < 0.36) {
    const top = p.elements(slide.id);
    return groupElements(p, [pick(random, top)!.id, pick(random, top)!.id], makeId).op;
  }
  if (r < 0.38) {
    const group = pick(random, elements.filter((e) => e.type === 'group'));
    return group ? ungroup(p, group.id) : null;
  }
  if (r < 0.41) return reorderElements(p, [pick(random, elements)!.id], pick(random, ['front', 'back', 'forward', 'backward'] as StackMove[])!);
  if (r < 0.46) return newEffect(p, slide, elements, random, makeId);
  if (r < 0.6) return randomSet(p, slide, elements, random);
  if (r < 0.62) return { type: 'setProps', patch: { loop: random() < 0.5 } };
  if (r < 0.64) return { type: 'create', nodes: [{ id: makeId(), kind: 'comment', slide: slide.id, x: 10, y: 10, thread: makeId(), ...(random() < 0.5 && elements[0] ? { target: elements[0].id } : {}) }] };
  return randomTextOp(p, slide, elements, random, makeId);
}

function newElement(p: Presentation, slide: SlideNode, random: () => number, makeId: () => string): Op {
  const x = Math.round(random() * 800);
  const y = Math.round(random() * 400);
  const k = random();
  if (k < 0.15) {
    // A table element: its table carries the element's id, so build it through the element's id.
    const id = makeId();
    const siblings = p.elements(slide.id);
    const el: ElementNode = { id, kind: 'element', type: 'table', owner: slide.id, order: keyBetween(siblings.at(-1)?.order ?? null, null), x, y, w: 240, h: 80 };
    return { type: 'create', nodes: [el], text: { [textStoryId(id)]: tableContent(id, 2, 2, makeId) } };
  }
  if (k < 0.25) return insertElements(p, slide.id, [{ type: 'picture', x, y, w: 100, h: 100, src: 'drive:img1' }], {}, makeId).op;
  const groups = p.paintOrder(slide.id).filter((e) => e.type === 'group');
  const parent = random() < 0.3 ? pick(random, groups)?.id : undefined;
  return insertElements(
    p,
    slide.id,
    [{ type: 'shape', geometry: 'rect', x, y, w: 120, h: 80, fill: { type: 'solid', color: { rgb: pick(random, COLORS)! } }, ...(random() < 0.5 ? { text: { text: 'hello' } } : {}) }],
    parent ? { parent } : {},
    makeId,
  ).op;
}

function newEffect(p: Presentation, slide: SlideNode, elements: ElementNode[], random: () => number, makeId: () => string): Op | null {
  const target = pick(random, elements);
  if (!target) return null;
  const effects = p.effects(slide.id);
  const trigger = pick(random, ['click', 'withPrevious', 'afterPrevious', 'shape'] as const)!;
  return {
    type: 'create',
    nodes: [
      {
        id: makeId(),
        kind: 'effect',
        slide: slide.id,
        order: keyBetween(effects.at(-1)?.order ?? null, null),
        target: target.id,
        class: 'entrance',
        preset: pick(random, ['fade', 'fly', 'zoom'])!,
        trigger,
        ...(trigger === 'shape' ? { triggerShape: pick(random, elements)!.id } : {}),
      },
    ],
  };
}

function randomSet(p: Presentation, slide: SlideNode, elements: ElementNode[], random: () => number): Op | null {
  const k = random();
  if (k < 0.15) {
    const patch: Record<string, unknown> = random() < 0.5 ? { hidden: random() < 0.5 } : { layout: pick(random, p.allLayouts())!.id };
    return { type: 'set', id: slide.id, patch };
  }
  if (k < 0.25) {
    const effect = pick(random, p.effects(slide.id));
    if (!effect) return null;
    return { type: 'set', id: effect.id, patch: random() < 0.5 ? { preset: 'wipe', duration: 500 } : { target: pick(random, elements)!.id } };
  }
  const el = pick(random, elements)!;
  const patch: Record<string, unknown> = {};
  const j = random();
  if (j < 0.3) patch.x = Math.round(random() * 800);
  else if (j < 0.45) patch.y = Math.round(random() * 400);
  else if (j < 0.55) patch.rotation = Math.round(random() * 360);
  else if (j < 0.7 && el.type === 'shape') patch.fill = { type: 'solid', color: { scheme: 'accent2' } };
  else if (j < 0.8 && el.type !== 'group') {
    const groups = elements.filter((e) => e.type === 'group' && e.id !== el.id);
    patch.parent = random() < 0.6 ? (pick(random, groups)?.id ?? null) : null;
  } else patch.w = Math.round(20 + random() * 300);
  return { type: 'set', id: el.id, patch };
}

/** Offsets a text op may use in a story of length `len` with text `text`: before the final mark, never inside a surrogate pair. */
function positions(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    // At a trailing surrogate codePointAt gives the surrogate itself.
    const c = text.codePointAt(i) ?? 0;
    if (!(c >= 0xdc00 && c <= 0xdfff)) out.push(i);
  }
  return out;
}

function randomTextOp(p: Presentation, slide: SlideNode, elements: ElementNode[], random: () => number, makeId: () => string): Op | null {
  const tables = elements.filter((e) => e.type === 'table');
  const stories = [
    notesStoryId(slide.id),
    ...elements.filter((e) => e.type === 'shape').map((e) => textStoryId(e.id)),
    ...tables.flatMap((t) => [...p.text.stories.keys()].filter((sid) => sid.startsWith(`cell:${t.id}:`))),
  ];
  if (tables.length && random() < 0.1) {
    const table = pick(random, tables)!;
    const data = p.text.tables.get(table.id);
    if (!data) return null;
    return { type: 'text', op: { type: 'insertTableDims', table: table.id, axis: 'row', at: Math.floor(random() * (data.rows.length + 1)), items: [{ id: makeId() }] } };
  }
  const sid = pick(random, stories)!;
  const story = p.text.stories.get(sid);
  if (!story) return null;
  const text = story.text();
  const at = positions(text);
  const k = random();
  if (k < 0.55 || text.length <= 1) {
    return { type: 'text', op: { type: 'insert', story: sid, at: pick(random, at)!, content: { text: pick(random, WORDS)! } } };
  }
  const a = pick(random, at)!;
  const b = pick(random, at)!;
  const from = Math.min(a, b);
  const to = Math.max(a, b);
  if (from >= to) return null;
  if (k < 0.8) return { type: 'text', op: { type: 'delete', story: sid, from, to } };
  if (k < 0.9) return { type: 'text', op: { type: 'formatText', story: sid, at: from, runs: [[to - from, random() < 0.5 ? { bold: true } : { italic: true, bold: null }]] } };
  return { type: 'text', op: { type: 'formatParagraphs', story: sid, at: 0, runs: [[text.length, { align: pick(random, ['left', 'center', 'right'] as const)! }]] } };
}
