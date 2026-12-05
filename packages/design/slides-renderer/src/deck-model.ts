/**
 * What the player and the presenter view need to know about a deck while it
 * plays: each slide's timeline, its display list with the timeline's wrapper
 * groups, and the list of slides for navigation. Rebuilt when the deck
 * (`version`), the loaded fonts or the motion preference change.
 */

import { useMemo, useSyncExternalStore } from 'react';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import {
  ANIM_PREFIX,
  applyTimeline,
  buildSlideDisplay,
  compileSlideTimeline,
  hasAutoStep,
  stateAfter,
  type ElementNode,
  type Presentation,
  type SlideDisplay,
  type SlideTimeline,
} from '@weldsuite/slides-engine';
import { getFontsVersion, slideMeasurer, subscribeFonts } from './measurer';
import type { DeckNavSlide } from './navigation';

export interface DeckModel {
  presentation: Presentation;
  slides: DeckNavSlide[];
  width: number;
  height: number;
  timelineOf(slideId: string): SlideTimeline;
  /** The slide as drawn in a show, with the timeline's groups; `hide` leaves elements out (polls drawn by `PollResults`). */
  displayOf(slideId: string, hide?: ReadonlySet<string>): SlideDisplay;
  /** The slide without the timeline's wrapper groups (canvas painting, previews). */
  rawDisplayOf(slideId: string, hide?: ReadonlySet<string>): SlideDisplay;
  /** The slide as it stands after `step` build steps, for painting: elements still to come are left out. */
  displayAt(slideId: string, step: number): SlideDisplay;
  /** Elements of a slide that play media. */
  mediaOf(slideId: string): ElementNode[];
  /** Poll elements of a slide. */
  pollsOf(slideId: string): ElementNode[];
  reducedMotion: boolean;
}

export function buildDeckModel(presentation: Presentation, measurer: TextMeasurer, reducedMotion: boolean, date?: string): DeckModel {
  const timelines = new Map<string, SlideTimeline>();
  const timelineOf = (slideId: string): SlideTimeline => {
    let tl = timelines.get(slideId);
    if (!tl) {
      tl = compileSlideTimeline(presentation, slideId, { measurer, date, reducedMotion });
      timelines.set(slideId, tl);
    }
    return tl;
  };
  const slides = presentation.slides().map((s): DeckNavSlide => {
    const tl = timelineOf(s.id);
    return { id: s.id, hidden: !!s.hidden, steps: tl.steps.length, auto: hasAutoStep(tl) };
  });
  const ofType = (slideId: string, type: ElementNode['type']): ElementNode[] => presentation.paintOrder(slideId).filter((e) => e.type === type && !e.hidden);
  return {
    presentation,
    slides,
    width: presentation.props.width,
    height: presentation.props.height,
    timelineOf,
    displayOf: (slideId, hide) => applyTimeline(buildSlideDisplay(presentation, slideId, { measurer, mode: 'show', hidden: hide, date }), timelineOf(slideId)),
    rawDisplayOf: (slideId, hide) => buildSlideDisplay(presentation, slideId, { measurer, mode: 'show', hidden: hide, date }),
    displayAt: (slideId, step) => {
      const state = stateAfter(timelineOf(slideId), step);
      const hidden = new Set<string>();
      for (const [group, style] of Object.entries(state)) if (style.visibility === 'hidden' && group.startsWith(ANIM_PREFIX)) hidden.add(group.slice(ANIM_PREFIX.length));
      return buildSlideDisplay(presentation, slideId, { measurer, mode: 'show', hidden, date });
    },
    mediaOf: (slideId) => ofType(slideId, 'media'),
    pollsOf: (slideId) => ofType(slideId, 'poll'),
    reducedMotion,
  };
}

function subscribeMotion(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', listener);
  return () => mq.removeEventListener('change', listener);
}

function motionSnapshot(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** True while the person asks their system for less motion. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, motionSnapshot, () => false);
}

export function useDeckModel(presentation: Presentation, version: number, options: { measurer?: TextMeasurer; reducedMotion?: boolean; date?: string } = {}): DeckModel {
  const system = usePrefersReducedMotion();
  const reduced = options.reducedMotion ?? system;
  const fonts = useSyncExternalStore(subscribeFonts, getFontsVersion, getFontsVersion);
  const { measurer, date } = options;
  return useMemo(
    () => buildDeckModel(presentation, measurer ?? slideMeasurer(), reduced, date),
    // `version` stands for the deck's content, `fonts` for loaded web fonts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [presentation, version, fonts, reduced, measurer, date],
  );
}
