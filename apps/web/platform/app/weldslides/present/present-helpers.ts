import { OBJECT } from '@weldsuite/docs-engine';
import { notesStoryId, type Presentation } from '@weldsuite/slides-engine';
import type { PollResultsLabels, MediaLabels } from '@weldsuite/slides-renderer';

/** A slide's speaker notes as plain text (paragraphs on separate lines). */
export function slideNotes(presentation: Presentation, slideId: string): string {
  const story = presentation.text.stories.get(notesStoryId(slideId));
  return story ? story.text().split(OBJECT).join('').trim() : '';
}

/** Elapsed seconds as `m:ss`, or `h:mm:ss` from an hour on. */
export function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/** A pointer position as fractions of the box it is in, clamped to 0..1; null for an empty box. */
export function fractionIn(box: { left: number; top: number; width: number; height: number }, x: number, y: number): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0) return null;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return { x: clamp((x - box.left) / box.width), y: clamp((y - box.top) / box.height) };
}

/** The window features of the slideshow window: the second display's rectangle when known. */
export function windowFeatures(screen?: { left: number; top: number; width: number; height: number }): string {
  if (!screen) return 'popup=yes,width=1280,height=720';
  return `popup=yes,left=${Math.round(screen.left)},top=${Math.round(screen.top)},width=${Math.round(screen.width)},height=${Math.round(screen.height)}`;
}

export interface PresentTexts {
  poll: { responses: string; responsesOne: string; average: string; empty: string };
  media: { play: string; pause: string; frame: string };
}

/** The renderer's labels, from the translations. */
export function rendererLabels(t: PresentTexts, format: (template: string, values: Record<string, unknown>) => string): { poll: PollResultsLabels; media: MediaLabels } {
  return {
    poll: {
      responses: (count) => (count === 1 ? t.poll.responsesOne : format(t.poll.responses, { count })),
      average: (value) => format(t.poll.average, { value: Math.round(value * 10) / 10 }),
      empty: t.poll.empty,
    },
    media: { play: t.media.play, pause: t.media.pause, frame: t.media.frame },
  };
}
