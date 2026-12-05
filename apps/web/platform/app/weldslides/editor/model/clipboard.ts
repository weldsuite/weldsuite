/**
 * Copy, cut and paste on the slide: elements travel as JSON in the
 * clipboard's own type (so they paste into another deck with their text and
 * formatting), and as plain text for other programs.
 */

import { PARA } from '@weldsuite/docs-engine';
import type { ElementNode, NewElement } from '@weldsuite/slides-engine';
import { textStoryId } from '@weldsuite/slides-engine';
import { newTextBox, plainContent } from './shapes';
import type { SlidesController } from './slides-controller';

export const CLIP_TYPE = 'application/x-weldslides+json';

/** Offset of each paste from the place it was copied, so pastes do not hide one another. */
const PASTE_OFFSET = 12;

interface Clip {
  v: 1;
  elements: NewElement[];
}

/** Elements that can be pasted into another deck: not groups (their members are separate), tables or elements tied to others. */
function copyable(el: ElementNode): boolean {
  return el.type !== 'group' && el.type !== 'table' && !el.parent;
}

/**
 * What was last copied here. A page cannot read another type than text back
 * from the clipboard, so the context menu's Paste uses this (the keyboard's
 * Paste gets the real clipboard event).
 */
let lastClip: { json: string; times: number } | null = null;

export function rememberClip(json: string): void {
  lastClip = { json, times: 0 };
}

/** Pastes what was last copied in this editor, moved a little more each time; false when there is nothing. */
export function pasteRemembered(ctl: SlidesController): boolean {
  const elements = lastClip ? parseClip(lastClip.json) : null;
  if (!lastClip || !elements) return false;
  lastClip.times++;
  pasteElements(ctl, elements, lastClip.times);
  return true;
}

/** The selection as clipboard data; null when there is nothing to copy. */
export function copySelection(ctl: SlidesController): { json: string; text: string } | null {
  const els = ctl.selectedElements().filter(copyable);
  if (!els.length) return null;
  const elements: NewElement[] = [];
  const texts: string[] = [];
  for (const el of els) {
    // A paste places the copy afresh: no id, place in the tree, group or connector ends.
    const next: NewElement & Partial<Pick<ElementNode, 'id' | 'kind' | 'owner' | 'order'>> = structuredClone(el);
    delete next.id;
    delete next.kind;
    delete next.owner;
    delete next.order;
    delete next.parent;
    delete next.start;
    delete next.end;
    const story = ctl.p.text.stories.get(textStoryId(el.id));
    if (story && el.type === 'shape') {
      next.text = ctl.p.text.extract(textStoryId(el.id), 0, story.length);
      const plain = ctl.storyText(textStoryId(el.id)).trim();
      if (plain) texts.push(plain);
    }
    elements.push(next);
  }
  const clip: Clip = { v: 1, elements };
  return { json: JSON.stringify(clip), text: texts.join('\n\n') };
}

/** Reads elements from clipboard JSON, or null when it is not one of ours or is malformed. */
export function parseClip(json: string): NewElement[] | null {
  try {
    const value = JSON.parse(json) as Partial<Clip>;
    if (value?.v !== 1 || !Array.isArray(value.elements)) return null;
    const elements = value.elements.filter((e): e is NewElement => !!e && typeof e === 'object' && typeof (e as NewElement).type === 'string' && typeof (e as NewElement).w === 'number');
    return elements.length ? elements.slice(0, 200) : null;
  } catch {
    return null;
  }
}

/** Pastes elements from the clipboard: moved a little each time, then selected. */
export function pasteElements(ctl: SlidesController, elements: NewElement[], times: number): void {
  const shift = PASTE_OFFSET * Math.max(1, times);
  const maxX = ctl.p.props.width - 16;
  const maxY = ctl.p.props.height - 16;
  const moved = elements.map((el) => ({ ...el, x: Math.min(el.x + shift, maxX), y: Math.min(el.y + shift, maxY) }));
  ctl.insert(moved);
}

/** Plain text pasted outside a text box becomes a text box in the middle of the slide. */
export function pasteText(ctl: SlidesController, text: string): void {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  if (!clean) return;
  const w = Math.min(560, ctl.p.props.width - 80);
  const lines = clean.split('\n');
  const h = Math.min(ctl.p.props.height - 40, 36 + lines.length * 30);
  const box = newTextBox({ x: Math.round((ctl.p.props.width - w) / 2), y: Math.round((ctl.p.props.height - h) / 2), w, h });
  ctl.insert([{ ...box, text: plainContent(lines.join(PARA)) }]);
}

/** Plain text pasted into text being edited: paragraphs stay paragraphs. */
export function pasteIntoText(ctl: SlidesController, text: string): void {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((line, i) => {
    if (i > 0) ctl.enter(false);
    if (line) ctl.typeText(line);
  });
}
