/**
 * Draws a slide transition: two slide layers animated with the Web Animations
 * API (CSS transforms, clip-paths and opacity), Morph on three layers, and
 * the piece-breaking transitions (bars, checkerboard, blinds, dissolve) on a
 * canvas that composes the two slides' bitmaps.
 */

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { compileMorph, pieceRects, type LayerFrame, type MorphPlan, type TransitionPlan } from '@weldsuite/slides-engine';
import type { DeckModel } from './deck-model';
import { displayImageSources, paintSlideToCanvas, type PaintContext } from './paint-canvas';
import type { ShowPos } from './navigation';
import { collectGroups, SlideLayer, type PollResultsView } from './SlideLayer';

export interface TransitionStageProps {
  model: DeckModel;
  plan: TransitionPlan;
  from: ShowPos;
  to: ShowPos;
  /** Stage size in CSS pixels. */
  width: number;
  height: number;
  resolveSrc?: (src: string) => string | null;
  pollResults?: Record<string, PollResultsView>;
  onDone: () => void;
}

function toKeyframes(frames: LayerFrame[]): Keyframe[] {
  return frames.map((f) => {
    const k: Keyframe = {};
    if (f.offset !== undefined) k.offset = f.offset;
    if (f.opacity !== undefined) k.opacity = f.opacity;
    if (f.transform !== undefined) k.transform = f.transform;
    if (f.clipPath !== undefined) k.clipPath = f.clipPath;
    if (f.easing !== undefined) k.easing = f.easing;
    return k;
  });
}

function canAnimate(el: Element | null): el is HTMLElement {
  return !!el && typeof (el as HTMLElement).animate === 'function';
}

/** Animates `el`; resolves when done (immediately where the browser cannot animate). */
function run(el: Element | null, frames: Keyframe[], options: KeyframeAnimationOptions): Promise<unknown> {
  if (!canAnimate(el) || frames.length < 2) return Promise.resolve();
  return el.animate(frames, options).finished.catch(() => undefined);
}

const EMPTY: ReadonlySet<string> = new Set();

export function hasCanvas2d(): boolean {
  return typeof window !== 'undefined' && typeof window.CanvasRenderingContext2D !== 'undefined';
}

export function TransitionStage({ model, plan, from, to, width, height, resolveSrc, pollResults, onDone }: TransitionStageProps) {
  const out = useRef<HTMLDivElement>(null);
  const incoming = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const scale = width / model.width;
  const morph: MorphPlan | null = useMemo(() => (plan.mode === 'morph' ? compileMorph(model.presentation, from.slideId, to.slideId) : null), [plan.mode, model, from.slideId, to.slideId]);
  const fromPaired = useMemo(() => new Set(morph?.pairs.map((p) => p.from) ?? []), [morph]);
  const toPaired = useMemo(() => new Set(morph?.pairs.map((p) => p.to) ?? []), [morph]);

  useLayoutEffect(() => {
    if (plan.mode === 'pieces') return;
    const options: KeyframeAnimationOptions = { duration: Math.max(1, plan.duration), easing: plan.easing, fill: 'both' };
    const jobs = [run(out.current, toKeyframes(plan.outgoing), options), run(incoming.current, toKeyframes(plan.incoming), options)];
    if (morph && top.current) {
      const groups = collectGroups(top.current);
      for (const pair of morph.pairs) {
        const el = groups.get(`~a:${pair.to}`);
        if (!el) continue;
        el.style.transformBox = 'view-box';
        el.style.transformOrigin = '0 0';
        jobs.push(run(el, [{ transform: pair.start }, { transform: 'none' }], options));
      }
    }
    let live = true;
    void Promise.all(jobs).then(() => {
      if (live) done.current();
    });
    return () => {
      live = false;
    };
  }, [plan, morph]);

  const layerStyle = (rank: number) => ({ zIndex: rank });
  const outRank = plan.top === 'outgoing' ? 2 : 1;
  const inRank = plan.top === 'outgoing' ? 1 : 2;

  if (plan.mode === 'pieces') {
    return <PiecesCanvas model={model} plan={plan} from={from} to={to} width={width} height={height} resolveSrc={resolveSrc} onDone={onDone} />;
  }

  return (
    <>
      <SlideLayer ref={out} model={model} slideId={from.slideId} step={from.step} hideIds={morph ? fromPaired : EMPTY} resolveSrc={resolveSrc} pollResults={pollResults} scale={scale} active={false} style={layerStyle(outRank)} />
      <SlideLayer ref={incoming} model={model} slideId={to.slideId} step={to.step} hideIds={morph ? toPaired : EMPTY} resolveSrc={resolveSrc} pollResults={pollResults} scale={scale} active={false} style={layerStyle(inRank)} />
      {morph ? <SlideLayer ref={top} model={model} slideId={to.slideId} step={to.step} onlyIds={toPaired} resolveSrc={resolveSrc} scale={scale} active={false} style={layerStyle(3)} /> : null}
    </>
  );
}

function loadImages(sources: string[], resolveSrc: ((src: string) => string | null) | undefined, timeoutMs: number): Promise<Map<string, HTMLImageElement>> {
  const map = new Map<string, HTMLImageElement>();
  const loads = sources.map(
    (src) =>
      new Promise<void>((resolve) => {
        const url = resolveSrc?.(src);
        if (!url) return resolve();
        const img = new Image();
        img.onload = () => {
          map.set(src, img);
          resolve();
        };
        img.onerror = () => resolve();
        img.src = url;
      }),
  );
  return Promise.race([Promise.all(loads).then(() => undefined), new Promise<void>((r) => setTimeout(r, timeoutMs))]).then(() => map);
}

function PiecesCanvas({ model, plan, from, to, width, height, resolveSrc, onDone }: TransitionStageProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx || !plan.pieces) {
      onDone();
      return;
    }
    let live = true;
    let frame = 0;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    el.width = w;
    el.height = h;
    const a = model.displayAt(from.slideId, from.step);
    const b = model.displayAt(to.slideId, to.step);
    void loadImages([...new Set([...displayImageSources(a), ...displayImageSources(b)])], resolveSrc, 600).then((images) => {
      if (!live) return;
      const bitmap = (display: typeof a): HTMLCanvasElement => {
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const cx = c.getContext('2d');
        if (cx) paintSlideToCanvas(cx as unknown as PaintContext, display, { scale: w / display.width, image: (src) => images.get(src) ?? null });
        return c;
      };
      const before = bitmap(a);
      const after = bitmap(b);
      const started = performance.now();
      const draw = (now: number): void => {
        if (!live) return;
        const t = Math.min(1, (now - started) / Math.max(1, plan.duration));
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(before, 0, 0);
        const rects = pieceRects(plan.pieces!.kind, plan.pieces!.option, t, w, h);
        if (rects.length) {
          ctx.save();
          ctx.beginPath();
          for (const r of rects) ctx.rect(r.x, r.y, r.w, r.h);
          ctx.clip();
          ctx.drawImage(after, 0, 0);
          ctx.restore();
        }
        if (t < 1) frame = requestAnimationFrame(draw);
        else onDone();
      };
      frame = requestAnimationFrame(draw);
    });
    return () => {
      live = false;
      cancelAnimationFrame(frame);
    };
    // The transition runs once for its inputs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <canvas ref={canvas} role="presentation" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
}
