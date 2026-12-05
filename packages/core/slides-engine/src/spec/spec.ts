/**
 * Deck specs: slides described by their content (title, bullets, notes, a
 * picture, a table, a poll), not by geometry. AI generation, WeldAgent's
 * tools and the MCP server produce specs; the engine places them on the
 * deck's own layouts, so the result follows the deck's theme and masters.
 *
 * A spec is untrusted input: `parseDeckSpec` keeps what is well formed and
 * within limits and drops the rest.
 */

import { OBJECT, PARA, newId, type Content, type ParaProps } from '@weldsuite/docs-engine';
import { newPresentation, slideFromLayout } from '../model/defaults';
import { textStoryId, notesStoryId, type Presentation } from '../model/presentation';
import { isSrc } from '../model/schema';
import type { ElementNode, LayoutNode, LayoutType, Poll, PollKind, SlideNode, SlidesNode } from '../model/types';
import { keysAt } from '../editing/order';
import { levelStyleId } from '../resolve/inherit';
import { applyOp } from '../ops/apply';
import type { Op } from '../ops/types';

export const SPEC_LAYOUTS = ['title', 'section', 'content', 'twoContent', 'comparison', 'titleOnly', 'blank', 'pictureCaption'] as const;
export type SpecLayout = (typeof SPEC_LAYOUTS)[number];

const LAYOUT_TYPE: Record<SpecLayout, LayoutType> = {
  title: 'title',
  section: 'secHead',
  content: 'obj',
  twoContent: 'twoObj',
  comparison: 'twoTxTwoObj',
  titleOnly: 'titleOnly',
  blank: 'blank',
  pictureCaption: 'picTx',
};

export interface SpecBullet {
  text: string;
  /** Outline level, 0–4. */
  level?: number;
}

export interface SlideSpec {
  layout?: SpecLayout;
  title?: string;
  subtitle?: string;
  bullets?: SpecBullet[];
  /** The second column (two content, comparison). */
  right?: SpecBullet[];
  notes?: string;
  image?: { src: string; alt?: string };
  table?: { rows: string[][]; header?: boolean };
  poll?: { question: string; kind?: PollKind; options?: string[] };
}

export interface DeckSpec {
  title?: string;
  slides: SlideSpec[];
}

export const SPEC_LIMITS = { slides: 100, bullets: 30, text: 2000, rows: 30, cols: 10, options: 10 } as const;

const str = (v: unknown, max: number = SPEC_LIMITS.text): string | undefined =>
  typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u0008\u000b-\u001f\ufffc]/g, '').trim().slice(0, max) : undefined;

function bullets(v: unknown): SpecBullet[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: SpecBullet[] = [];
  for (const b of v.slice(0, SPEC_LIMITS.bullets)) {
    if (typeof b === 'string') {
      const text = str(b);
      if (text) out.push({ text });
    } else if (b && typeof b === 'object') {
      const text = str((b as { text?: unknown }).text);
      const level = Number((b as { level?: unknown }).level);
      if (text) out.push(Number.isInteger(level) && level > 0 ? { text, level: Math.min(level, 4) } : { text });
    }
  }
  return out.length ? out : undefined;
}

/** A spec from untrusted JSON (a model's answer, a tool call); null when nothing usable is in it. */
export function parseDeckSpec(v: unknown): DeckSpec | null {
  if (!v || typeof v !== 'object') return null;
  const raw = (v as { slides?: unknown }).slides;
  if (!Array.isArray(raw)) return null;
  const slides: SlideSpec[] = [];
  for (const s of raw.slice(0, SPEC_LIMITS.slides)) {
    if (!s || typeof s !== 'object') continue;
    const r = s as Record<string, unknown>;
    const slide: SlideSpec = {};
    if (typeof r.layout === 'string' && (SPEC_LAYOUTS as readonly string[]).includes(r.layout)) slide.layout = r.layout as SpecLayout;
    const title = str(r.title, 300);
    if (title) slide.title = title;
    const subtitle = str(r.subtitle, 500);
    if (subtitle) slide.subtitle = subtitle;
    const b = bullets(r.bullets);
    if (b) slide.bullets = b;
    const right = bullets(r.right);
    if (right) slide.right = right;
    const notes = str(r.notes, 10_000);
    if (notes) slide.notes = notes;
    const img = r.image as { src?: unknown; alt?: unknown } | undefined;
    if (img && typeof img.src === 'string' && isSrc(img.src)) slide.image = { src: img.src, ...(str(img.alt, 500) ? { alt: str(img.alt, 500)! } : {}) };
    const table = r.table as { rows?: unknown; header?: unknown } | undefined;
    if (table && Array.isArray(table.rows)) {
      const rows = table.rows
        .slice(0, SPEC_LIMITS.rows)
        .filter(Array.isArray)
        .map((row) => (row as unknown[]).slice(0, SPEC_LIMITS.cols).map((c) => (typeof c === 'string' || typeof c === 'number' ? String(c).slice(0, 500) : '')));
      if (rows.length && rows.some((row) => row.length)) slide.table = { rows, ...(table.header === false ? { header: false } : {}) };
    }
    const poll = r.poll as { question?: unknown; kind?: unknown; options?: unknown } | undefined;
    const question = poll ? str(poll.question, 300) : undefined;
    if (poll && question) {
      const kind = (['single', 'multiple', 'rating', 'ranking'] as const).find((k) => k === poll.kind) ?? 'single';
      const options = Array.isArray(poll.options) ? poll.options.map((o) => str(o, 200)).filter((o): o is string => !!o).slice(0, SPEC_LIMITS.options) : [];
      // Choices need at least two options; a rating has a scale instead.
      if (kind === 'rating' || options.length >= 2) slide.poll = { question, kind, options };
    }
    if (Object.keys(slide).length) slides.push(slide);
  }
  if (!slides.length) return null;
  const title = str((v as { title?: unknown }).title, 255);
  return title ? { title, slides } : { slides };
}

/** Story content of bullet paragraphs (or plain lines), with outline levels as paragraph styles. */
export function bulletContent(items: SpecBullet[]): Content {
  let text = '';
  const paras: [number, ParaProps][] = [];
  for (const b of items) {
    text += b.text.replace(/\r?\n/g, ' ');
    if (b.level) paras.push([text.length, { style: levelStyleId(b.level) }]);
    text += PARA;
  }
  return paras.length ? { text, paras } : { text };
}

function plain(s: string): Content {
  return { text: s.replace(/\r\n?/g, '\n').replaceAll('\n', PARA) + PARA };
}

function pickLayout(p: Presentation, spec: SlideSpec, masterId: string | undefined): LayoutNode | undefined {
  const wanted = spec.layout ?? (spec.image ? 'pictureCaption' : spec.right ? 'twoContent' : spec.bullets || spec.table || spec.poll ? (spec.table || spec.poll ? 'titleOnly' : 'content') : spec.subtitle ? 'title' : 'titleOnly');
  const layouts = masterId ? p.layouts(masterId) : p.allLayouts();
  const type = LAYOUT_TYPE[wanted];
  return layouts.find((l) => l.type === type) ?? layouts.find((l) => l.type === 'obj') ?? layouts[0];
}

/**
 * The op that adds the spec's slides after `after` (default: at the end).
 * Placeholders are filled by type: the title, the subtitle, then the body
 * placeholders in order with the bullet lists; pictures, tables and polls
 * go in the content area below the title.
 */
export function applySpec(p: Presentation, spec: DeckSpec, opts: { after?: string | null; makeId?: () => string } = {}): { op: Op; slides: string[] } {
  const makeId = opts.makeId ?? newId;
  const slides = p.slides();
  const afterIndex = opts.after === null ? -1 : opts.after ? slides.findIndex((s) => s.id === opts.after) : slides.length - 1;
  const keys = keysAt(slides, afterIndex + 1, spec.slides.length);
  const prev = slides[afterIndex] ?? slides[0];
  const masterId = prev ? p.effectiveMaster(p.effectiveLayout(prev))?.id : p.masters()[0]?.id;
  const nodes: SlidesNode[] = [];
  const text: Record<string, Content> = {};
  const created: string[] = [];
  const { width, height } = p.props;

  spec.slides.forEach((s, i) => {
    const layout = pickLayout(p, s, masterId);
    if (!layout) return;
    const made = slideFromLayout(p.nodes.values(), layout, keys[i]!, makeId);
    const slide = made[0] as SlideNode;
    created.push(slide.id);
    const elements = made.slice(1) as ElementNode[];
    nodes.push(slide, ...elements);
    // Order keys above the layout's placeholders for what the spec adds.
    const top = elements.filter((e) => !e.parent).sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
    const [kText, kPicture, kTable, kPoll] = keysAt(top, top.length, 4) as [string, string, string, string];
    const ph = (types: string[]) => elements.filter((e) => e.placeholder && types.includes(e.placeholder.type));
    const title = ph(['title', 'ctrTitle'])[0];
    if (title && s.title) text[textStoryId(title.id)] = plain(s.title);
    const sub = ph(['subTitle'])[0];
    const bodies = ph(['body', 'obj']);
    if (sub && (s.subtitle || s.bullets)) text[textStoryId(sub.id)] = s.subtitle ? plain(s.subtitle) : bulletContent(s.bullets!);
    const lists = [s.bullets, s.right].filter((l): l is SpecBullet[] => !!l?.length);
    if (!sub || s.subtitle) lists.forEach((list, li) => {
      const body = bodies[li];
      if (body) text[textStoryId(body.id)] = bulletContent(list);
    });
    // A layout with a title and nothing else: subtitle text goes into a text box.
    if (!sub && s.subtitle && !bodies.length && title) {
      const id = makeId();
      nodes.push({ id, kind: 'element', type: 'shape', textBox: true, owner: slide.id, order: kText, x: title.x, y: title.y + title.h + 8, w: title.w, h: 40 });
      text[textStoryId(id)] = plain(s.subtitle);
    }
    if (s.notes) text[notesStoryId(slide.id)] = plain(s.notes);

    // The area under the title for pictures, tables and polls.
    const areaTop = title ? title.y + title.h + 12 : height * 0.12;
    const area = { x: width * 0.08, y: areaTop, w: width * 0.84, h: Math.max(60, height * 0.92 - areaTop) };
    const pic = ph(['pic'])[0];
    if (s.image) {
      if (pic) {
        const picture = nodes.find((n) => n.id === pic.id) as ElementNode;
        picture.src = s.image.src;
        if (s.image.alt) picture.alt = s.image.alt;
      } else {
        nodes.push({ id: makeId(), kind: 'element', type: 'picture', owner: slide.id, order: kPicture, src: s.image.src, ...(s.image.alt ? { alt: s.image.alt } : {}), ...area });
      }
    }
    if (s.table) {
      const id = makeId();
      const cols = Math.max(...s.table.rows.map((r) => r.length), 1);
      const rows = s.table.rows.map((_, ri) => ({ id: makeId(), ...(ri === 0 && s.table!.header !== false ? { header: true } : {}) }));
      const colIds = Array.from({ length: cols }, () => ({ id: makeId(), width: area.w / cols }));
      const stories: Record<string, Content> = {};
      s.table.rows.forEach((row, ri) => colIds.forEach((c, ci) => (stories[`cell:${id}:${rows[ri]!.id}:${c.id}`] = plain(row[ci] ?? ''))));
      const rowH = Math.min(40, area.h / rows.length);
      nodes.push({ id, kind: 'element', type: 'table', owner: slide.id, order: kTable, x: area.x, y: area.y, w: area.w, h: rowH * rows.length });
      text[textStoryId(id)] = { text: OBJECT + PARA, objects: [[0, { kind: 'table', id }]], tables: { [id]: { rows, cols: colIds } }, stories };
    }
    if (s.poll) {
      const kind = s.poll.kind ?? 'single';
      const poll: Poll = {
        question: s.poll.question,
        kind,
        options: (kind === 'rating' ? [] : (s.poll.options ?? [])).map((label) => ({ id: makeId(), label })),
        ...(kind === 'rating' ? { scale: { min: 1, max: 5 } } : {}),
        chart: 'bar',
        results: 'live',
        names: 'off',
      };
      nodes.push({ id: makeId(), kind: 'element', type: 'poll', owner: slide.id, order: kPoll, poll, ...area });
    }
  });
  return { op: { type: 'create', nodes, text }, slides: created };
}

/** A new presentation made from a spec, on the default design. */
export function presentationFromSpec(spec: DeckSpec, opts: { makeId?: () => string; width?: number; height?: number } = {}): Presentation {
  const makeId = opts.makeId ?? newId;
  const p = newPresentation({ ...(opts.width ? { width: opts.width } : {}), ...(opts.height ? { height: opts.height } : {}) }, makeId);
  // The new deck's own title slide is replaced by the spec's slides.
  const first = p.slides()[0];
  const { op } = applySpec(p, spec, { after: first?.id, makeId });
  applyOp(p, op);
  if (first) applyOp(p, { type: 'delete', ids: [...p.dependents(first.id), first.id] });
  p.version = 0;
  return p;
}

