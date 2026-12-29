/**
 * Copy, cut and paste on the slide: elements travel as JSON in the
 * clipboard's own type (so they paste into another deck with their text and
 * formatting), and as plain text for other programs.
 */

import { PARA } from '@weldsuite/docs-engine';
import type { CopiedElements, ElementNode } from '@weldsuite/slides-engine';
import { copyElements, textStoryId } from '@weldsuite/slides-engine';
import { newTextBox, plainContent } from './shapes';
import type { SlidesController } from './slides-controller';

export const CLIP_TYPE = 'application/x-weldslides+json';

/** Offset of each paste from the place it was copied, so pastes do not hide one another. */
const PASTE_OFFSET = 12;

/** `v: 2`: whole elements with their ids, so groups keep their contents and tables their cells. */
interface Clip extends CopiedElements {
  v: 2;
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
  const slides = lastClip ? parseSlides(lastClip.json) : null;
  if (slides) return ctl.pasteSlides(slides);
  const copied = lastClip ? parseClip(lastClip.json) : null;
  if (!lastClip || !copied) return false;
  lastClip.times++;
  pasteCopied(ctl, copied, lastClip.times);
  return true;
}

/** The selection as clipboard data; null when there is nothing to copy. */
export function copySelection(ctl: SlidesController): { json: string; text: string } | null {
  const copied = copyElements(ctl.p, ctl.selected);
  if (!copied.elements.length) return null;
  const texts = copied.elements
    .filter((el) => el.type === 'shape')
    .map((el) => ctl.storyText(textStoryId(el.id)).trim())
    .filter(Boolean);
  const clip: Clip = { v: 2, ...copied };
  return { json: JSON.stringify(clip), text: texts.join('\n\n') };
}

/** The slides selected in the list as clipboard data: they are named by id, and pasted as copies into the same deck. */
export function copySlides(ctl: SlidesController): string {
  return JSON.stringify({ v: 2, slides: ctl.selectedSlides });
}

/** The slides copied to the clipboard, or null when it holds something else. */
export function parseSlides(json: string): string[] | null {
  try {
    const value = JSON.parse(json) as { v?: unknown; slides?: unknown };
    if (value?.v !== 2 || !Array.isArray(value.slides)) return null;
    const ids = value.slides.filter((id): id is string => typeof id === 'string');
    return ids.length ? ids : null;
  } catch {
    return null;
  }
}

function isElement(value: unknown): value is ElementNode {
  if (!value || typeof value !== 'object') return false;
  const el = value as Partial<ElementNode>;
  return typeof el.id === 'string' && typeof el.type === 'string' && [el.x, el.y, el.w, el.h].every((n) => typeof n === 'number' && Number.isFinite(n));
}

/** Reads elements from clipboard JSON, or null when it is not one of ours or is malformed. */
export function parseClip(json: string): CopiedElements | null {
  try {
    const value = JSON.parse(json) as Partial<Clip>;
    if (value?.v !== 2 || !Array.isArray(value.elements)) return null;
    const text = value.text && typeof value.text === 'object' ? value.text : {};
    // A table without its cells is not one the deck takes.
    const elements = value.elements.filter(isElement).filter((el) => el.type !== 'table' || !!text[textStoryId(el.id)]);
    return elements.length ? { elements, text } : null;
  } catch {
    return null;
  }
}

/** Pastes elements from the clipboard: moved a little each time, then selected. */
export function pasteCopied(ctl: SlidesController, copied: CopiedElements, times: number): void {
  const shift = PASTE_OFFSET * Math.max(1, times);
  const maxX = ctl.p.props.width - 16;
  const maxY = ctl.p.props.height - 16;
  ctl.paste(copied, (el) => ({ dx: Math.min(el.x + shift, maxX) - el.x, dy: Math.min(el.y + shift, maxY) - el.y }));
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
