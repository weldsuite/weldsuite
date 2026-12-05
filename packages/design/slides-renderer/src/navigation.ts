/**
 * Moving through a show: slide and build step. A position is the slide and
 * the number of build steps already played on it (0 = none), as the show's
 * `position` on the wire. Hidden slides are skipped by next and back, but a
 * jump can land on one.
 */

export interface ShowPos {
  slideId: string;
  step: number;
}

export interface DeckNavSlide {
  id: string;
  hidden: boolean;
  /** Build steps in the slide's sequence (an automatic first step included). */
  steps: number;
  /** The first step plays by itself when the slide appears. */
  auto: boolean;
}

function visible(slides: readonly DeckNavSlide[]): DeckNavSlide[] {
  return slides.filter((s) => !s.hidden);
}

/** Where a show starts: the first slide that isn't hidden (or the first slide). */
export function firstPosition(slides: readonly DeckNavSlide[]): ShowPos | null {
  const first = visible(slides)[0] ?? slides[0];
  return first ? { slideId: first.id, step: 0 } : null;
}

/** The position one click on: the next build, else the next slide; null past the last (or the first again when `loop`). */
export function nextPosition(slides: readonly DeckNavSlide[], pos: ShowPos, loop = false): ShowPos | null {
  const at = slides.findIndex((s) => s.id === pos.slideId);
  if (at < 0) return firstPosition(slides);
  const cur = slides[at]!;
  if (pos.step < cur.steps) return { slideId: cur.id, step: pos.step + 1 };
  const next = slides.slice(at + 1).find((s) => !s.hidden);
  if (next) return { slideId: next.id, step: 0 };
  return loop ? firstPosition(slides) : null;
}

/** One back: the previous build, else the end of the previous slide; null at the very start. */
export function prevPosition(slides: readonly DeckNavSlide[], pos: ShowPos): ShowPos | null {
  const at = slides.findIndex((s) => s.id === pos.slideId);
  if (at < 0) return firstPosition(slides);
  const cur = slides[at]!;
  const floor = cur.auto ? 1 : 0;
  if (pos.step > floor) return { slideId: cur.id, step: pos.step - 1 };
  const prev = [...slides.slice(0, at)].reverse().find((s) => !s.hidden);
  return prev ? { slideId: prev.id, step: prev.steps } : null;
}

/** The slide `number` (1-based, counting every slide) as a position, or null when there is none. */
export function positionOfNumber(slides: readonly DeckNavSlide[], number: number): ShowPos | null {
  const s = slides[number - 1];
  return s ? { slideId: s.id, step: 0 } : null;
}

export function slideNumberOf(slides: readonly DeckNavSlide[], slideId: string): number {
  return slides.findIndex((s) => s.id === slideId) + 1;
}

export function samePosition(a: ShowPos | null | undefined, b: ShowPos | null | undefined): boolean {
  return !!a && !!b && a.slideId === b.slideId && a.step === b.step;
}
