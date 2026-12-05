/**
 * What the server side needs from a deck without an editor: the snapshot an
 * audience may see, the polls a show captures, the outline and text AI and
 * WeldAgent read, the media a publication serves, and slide pictures.
 */

import { LINE_BREAK, MetricsMeasurer, OBJECT, PARA } from '@weldsuite/docs-engine';
import { buildSlideDisplay } from '../display/display';
import { displayToSvg } from '../display/svg';
import { NOTES_STORY_PREFIX, TEXT_STORY_PREFIX, type ElementNode, type Fill, type PollKind } from '../model/types';
import { compareCodeUnits } from '../model/compare';
import { Presentation, notesStoryId, textStoryId, type PresentationSnapshot } from '../model/presentation';

/**
 * The deck as an audience sees it: no speaker notes, comment pins or
 * discussions, and no hidden slides (with everything on them).
 */
export function audienceSnapshot(snapshot: PresentationSnapshot): PresentationSnapshot {
  const p = Presentation.fromSnapshot(snapshot);
  const drop = new Set<string>();
  for (const node of p.nodes.values()) {
    if (node.kind === 'comment') drop.add(node.id);
    if (node.kind === 'slide' && node.hidden) for (const id of [node.id, ...p.dependents(node.id)]) drop.add(id);
  }
  const nodes = snapshot.nodes.filter((n) => !drop.has(n.id));
  const stories: PresentationSnapshot['text']['stories'] = {};
  for (const [sid, story] of Object.entries(snapshot.text.stories)) {
    if (sid.startsWith(NOTES_STORY_PREFIX)) {
      // A slide always owns a notes story; an empty one keeps the snapshot well formed.
      if (!drop.has(sid.slice(NOTES_STORY_PREFIX.length))) stories[sid] = { text: PARA };
      continue;
    }
    if (sid.startsWith(TEXT_STORY_PREFIX) && drop.has(sid.slice(TEXT_STORY_PREFIX.length))) continue;
    if (sid.startsWith('cell:') && drop.has(sid.split(':')[1]!)) continue;
    stories[sid] = story;
  }
  const tables = Object.fromEntries(Object.entries(snapshot.text.tables).filter(([id]) => !drop.has(id)));
  const text = { ...snapshot.text, stories, tables };
  delete text.comments;
  return { ...snapshot, nodes, text };
}

/** A poll as a show captures it (the shape of `ShowPoll` in the API contract). */
export interface PollManifestEntry {
  id: string;
  slideId: string;
  question: string;
  kind: PollKind;
  options: { id: string; label: string }[];
  scale?: { min: number; max: number; minLabel?: string; maxLabel?: string };
  maxChoices?: number;
  names: 'optional' | 'off';
  results: 'live' | 'afterClose' | 'hidden';
}

/** Every poll on a slide that is shown, in show order. A poll's id is its element's. */
export function pollManifest(p: Presentation): PollManifestEntry[] {
  const out: PollManifestEntry[] = [];
  for (const slide of p.slides()) {
    if (slide.hidden) continue;
    for (const el of p.paintOrder(slide.id)) {
      if (el.type !== 'poll' || !el.poll) continue;
      const poll = el.poll;
      out.push({
        id: el.id,
        slideId: slide.id,
        question: poll.question,
        kind: poll.kind,
        options: poll.options.map((o) => ({ id: o.id, label: o.label })),
        ...(poll.scale ? { scale: { ...poll.scale } } : {}),
        ...(poll.maxChoices ? { maxChoices: poll.maxChoices } : {}),
        names: poll.names ?? 'off',
        results: poll.results ?? 'live',
      });
    }
  }
  return out;
}

export interface OutlineSlide {
  id: string;
  /** 1-based position among all slides. */
  number: number;
  hidden: boolean;
  layout: string | null;
  title: string;
  /** Every other element with text, top to bottom, left to right. */
  body: { elementId: string; text: string }[];
  notes: string;
}

function storyText(p: Presentation, sid: string): string {
  const story = p.text.stories.get(sid);
  if (!story) return '';
  return trimTrailingNewlines(story.text().split(OBJECT).join('').split(LINE_BREAK).join('\n'));
}

/** `s` without the line breaks at its end (a loop: `/\n+$/` backtracks on long runs of them). */
function trimTrailingNewlines(s: string): string {
  let end = s.length;
  while (end > 0 && s.codePointAt(end - 1) === 10) end--;
  return s.slice(0, end);
}

function elementText(p: Presentation, el: ElementNode): string {
  if (el.type === 'table') {
    const data = p.text.tables.get(el.id);
    if (!data) return '';
    return data.rows.map((r) => data.cols.map((c) => storyText(p, `cell:${el.id}:${r.id}:${c.id}`)).join('\t')).join('\n');
  }
  if (el.type === 'poll' && el.poll) return [el.poll.question, ...el.poll.options.map((o) => `- ${o.label}`)].join('\n');
  if (el.type === 'picture' || el.type === 'media') return el.decorative ? '' : (el.alt ?? '');
  return storyText(p, textStoryId(el.id));
}

const TITLE_TYPES = new Set(['title', 'ctrTitle']);

/** Slide titles, text and notes, for AI, WeldAgent, search and screen readers. */
export function outline(p: Presentation): OutlineSlide[] {
  return p.slides().map((slide) => {
    const elements = p.paintOrder(slide.id).filter((e) => e.type !== 'group' && !e.hidden);
    const title = elements.find((e) => e.placeholder && TITLE_TYPES.has(e.placeholder.type));
    const body = elements
      .filter((e) => e !== title)
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((e) => ({ elementId: e.id, text: elementText(p, e) }))
      .filter((b) => b.text.trim());
    return {
      id: slide.id,
      number: p.slideNumber(slide.id),
      hidden: !!slide.hidden,
      layout: p.effectiveLayout(slide)?.name ?? null,
      title: title ? elementText(p, title) : '',
      body,
      notes: storyText(p, notesStoryId(slide.id)),
    };
  });
}

/** The deck as plain text (titles, text, optionally notes), for search and AI. */
export function deckText(p: Presentation, opts: { notes?: boolean; hidden?: boolean } = {}): string {
  return outline(p)
    .filter((s) => opts.hidden || !s.hidden)
    .map((s) =>
      [`# ${s.number}. ${s.title}`.trimEnd(), ...s.body.map((b) => b.text), opts.notes && s.notes ? `Notes: ${s.notes}` : '']
        .filter(Boolean)
        .join('\n'),
    )
    .join('\n\n');
}

/** WeldDrive file ids the deck shows (pictures, picture fills, media and posters), for a publication's media list. */
export function mediaRefs(snapshot: PresentationSnapshot): string[] {
  const ids = new Set<string>();
  const add = (src: string | undefined) => {
    if (src?.startsWith('drive:')) ids.add(src.slice('drive:'.length));
  };
  const fill = (f: Fill | undefined) => {
    if (f?.type === 'picture') add(f.src);
  };
  for (const n of snapshot.nodes) {
    if (n.kind === 'element') {
      add(n.src);
      add(n.media?.src);
      add(n.media?.poster);
      fill(n.fill);
    } else if (n.kind === 'slide' || n.kind === 'layout' || n.kind === 'master') fill(n.background);
  }
  return [...ids].sort(compareCodeUnits);
}

let measurer: MetricsMeasurer | null = null;

/**
 * A slide as a standalone SVG (thumbnails, previews, link unfurls), laid out
 * with built-in font metrics. `slide` is a slide id or the index among shown
 * slides. `resolveSrc` maps `drive:` pictures to addresses the SVG's viewer
 * can load; a picture it cannot map draws as a placeholder.
 */
export function renderSlideSvg(
  p: Presentation,
  slide: string | number = 0,
  opts: { width?: number; resolveSrc?: (src: string) => string | null; idPrefix?: string } = {},
): string | null {
  const target = typeof slide === 'number' ? p.slides().filter((s) => !s.hidden)[slide] : p.get(slide, 'slide');
  if (!target) return null;
  measurer ??= new MetricsMeasurer();
  const display = buildSlideDisplay(p, target.id, { measurer, mode: 'export', slideNumber: p.slideNumber(target.id) });
  const width = opts.width ?? p.props.width;
  return displayToSvg(display, {
    width,
    height: Math.round((width * p.props.height) / p.props.width),
    fitText: true,
    resolveSrc: opts.resolveSrc ?? (() => null),
    ...(opts.idPrefix ? { idPrefix: opts.idPrefix } : {}),
  });
}
