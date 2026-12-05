/**
 * One slide of a show: the slide as SVG, in the state of a given build step,
 * with live poll results and media players over it. The player stacks two of
 * these during a transition; the presenter view draws previews with it.
 */

import { useLayoutEffect, useMemo, useRef, type CSSProperties, type Ref } from 'react';
import { stateAfter, timelineGroups, wrapElements, type FinalStyle, type SlideTimeline } from '@weldsuite/slides-engine';
import type { DeckModel } from './deck-model';
import { MediaOverlay, type MediaCommand, type MediaLabels } from './MediaOverlay';
import { PollResults, type PollChartKind, type PollResultsData, type PollResultsLabels } from './PollResults';
import { SlideView } from './SlideView';

export type PollResultsView = PollResultsData & { chart?: PollChartKind };

export interface SlideLayerProps {
  model: DeckModel;
  slideId: string;
  /** Build steps whose end state the slide shows. */
  step: number;
  /** Shape-triggered steps already played. */
  fired?: ReadonlySet<string>;
  resolveSrc?: (src: string) => string | null;
  /** Elements to leave out (Morph draws them on another layer). */
  hideIds?: ReadonlySet<string>;
  /** Draw only these top-level elements (and no background), each in its own animatable group. */
  onlyIds?: ReadonlySet<string>;
  /** Results to draw in place of a poll element, by element id. */
  pollResults?: Record<string, PollResultsView>;
  pollLabels?: PollResultsLabels;
  /** Pixels per slide point (sizes the text of overlays). */
  scale: number;
  media?: Record<string, MediaCommand>;
  mediaLabels?: MediaLabels;
  /** Media of this slide may play. */
  active?: boolean;
  label?: string;
  ref?: Ref<HTMLDivElement>;
  className?: string;
  style?: CSSProperties;
}

const EMPTY: ReadonlySet<string> = new Set();
const PROPS = ['visibility', 'opacity', 'transform', 'clipPath', 'filter'] as const;

/** `data-element` ids to elements, for a slide layer. */
export function collectGroups(root: Element): Map<string, SVGElement> {
  const map = new Map<string, SVGElement>();
  root.querySelectorAll<SVGElement>('[data-element]').forEach((el) => {
    const id = el.getAttribute('data-element');
    if (id) map.set(id, el);
  });
  return map;
}

export function applyStyle(el: SVGElement | HTMLElement, style: FinalStyle | null | undefined): void {
  if (!style) return;
  for (const key of PROPS) {
    const v = style[key];
    if (v !== undefined) el.style[key] = v;
  }
}

/** Puts every animated group of the layer in the state after `step` steps, without animating. */
export function applyStaticState(root: Element, tl: SlideTimeline, step: number, fired: ReadonlySet<string>): void {
  const groups = collectGroups(root);
  const state = stateAfter(tl, step, fired);
  for (const id of timelineGroups(tl)) {
    const el = groups.get(id);
    if (!el) continue;
    for (const key of PROPS) el.style[key] = '';
    el.style.transformBox = 'fill-box';
    el.style.transformOrigin = 'center';
    applyStyle(el, state[id]);
  }
}

export function SlideLayer({ model, slideId, step, fired = EMPTY, resolveSrc, hideIds, onlyIds, pollResults, pollLabels, scale, media, mediaLabels, active = true, label, ref, className, style }: SlideLayerProps) {
  const own = useRef<HTMLDivElement | null>(null);
  const hide = useMemo(() => new Set([...Object.keys(pollResults ?? {}), ...(hideIds ?? [])]), [pollResults, hideIds]);
  const display = useMemo(() => {
    if (!onlyIds) return model.displayOf(slideId, hide);
    const raw = model.rawDisplayOf(slideId, hide);
    return wrapElements({ ...raw, items: raw.items.filter((i) => i.kind === 'group' && i.id !== undefined && onlyIds.has(i.id)) }, onlyIds);
  }, [model, slideId, hide, onlyIds]);
  const tl = model.timelineOf(slideId);
  const polls = useMemo(() => model.pollsOf(slideId), [model, slideId]);
  const medias = useMemo(() => model.mediaOf(slideId), [model, slideId]);
  const { width, height } = model;

  useLayoutEffect(() => {
    if (own.current) applyStaticState(own.current, tl, step, fired);
  }, [display, tl, step, fired]);

  const setRef = (node: HTMLDivElement | null): void => {
    own.current = node;
    if (typeof ref === 'function') ref(node);
    else if (ref) (ref as { current: HTMLDivElement | null }).current = node;
  };
  const box = (el: { x: number; y: number; w: number; h: number }) => ({ left: (el.x / width) * 100, top: (el.y / height) * 100, width: (el.w / width) * 100, height: (el.h / height) * 100 });

  return (
    <div ref={setRef} className={className} style={{ position: 'absolute', inset: 0, ...style }} data-slide-layer={slideId}>
      <SlideView display={display} resolveSrc={resolveSrc} label={label} />
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        {polls.map((el) => {
          const view = pollResults?.[el.id];
          if (!view) return null;
          const b = box(el);
          return (
            <div key={el.id} style={{ position: 'absolute', left: `${b.left}%`, top: `${b.top}%`, width: `${b.width}%`, height: `${b.height}%`, overflow: 'hidden', background: '#ffffff', color: '#111827', borderRadius: scale * 6, padding: scale * 14, boxSizing: 'border-box', fontSize: Math.max(8, scale * (view.chart === 'column' ? 14 : 18)) }}>
              <PollResults data={view} chart={view.chart ?? el.poll?.chart} labels={pollLabels} />
            </div>
          );
        })}
        {medias.map((el) =>
          el.media ? <MediaOverlay key={el.id} media={el.media} box={box(el)} resolveSrc={resolveSrc} command={media?.[el.id]} active={active} label={el.alt} labels={mediaLabels} /> : null,
        )}
      </div>
    </div>
  );
}

/** A slide in the state after `step` steps, at `width`, with no input: previews and the presenter's "next". */
export function SlidePreview({ model, slideId, step, width = '100%', resolveSrc, label, className, style }: { model: DeckModel; slideId: string; step: number; width?: number | string; resolveSrc?: (src: string) => string | null; label?: string; className?: string; style?: CSSProperties }) {
  return (
    <div className={className} style={{ position: 'relative', width, aspectRatio: `${model.width} / ${model.height}`, overflow: 'hidden', ...style }}>
      <SlideLayer model={model} slideId={slideId} step={step} resolveSrc={resolveSrc} scale={0} label={label} active={false} />
    </div>
  );
}
