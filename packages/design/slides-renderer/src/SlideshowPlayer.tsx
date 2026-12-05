/**
 * Plays a deck: one slide at a time on a letterboxed stage, build steps with
 * the Web Animations API, transitions between slides, media, live poll
 * results, and click and keyboard navigation. The position (slide and build
 * step) is controlled: the player asks for a change with `onPositionChange`
 * and animates whatever position it is given, so a presenter window, a
 * remote follower and the audience page all run the same component.
 */

import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type Ref } from 'react';
import type { TextMeasurer } from '@weldsuite/docs-engine';
import { compileTransition, type BuildStep, type MotionFrame, type MotionTrack, type Presentation, type TransitionPlan } from '@weldsuite/slides-engine';
import { useDeckModel, type DeckModel } from './deck-model';
import type { MediaCommand, MediaLabels } from './MediaOverlay';
import { firstPosition, nextPosition, positionOfNumber, prevPosition, samePosition, type ShowPos } from './navigation';
import type { PollResultsLabels } from './PollResults';
import { applyStyle, collectGroups, SlideLayer, type PollResultsView } from './SlideLayer';
import { TransitionStage, hasCanvas2d } from './TransitionStage';

export type NavigationCause = 'user' | 'auto' | 'timer' | 'link';

export interface SlideshowHandle {
  next(): void;
  prev(): void;
  /** A slide id, or its 1-based number. */
  goTo(target: string | number): void;
  model(): DeckModel;
}

export interface SlideshowPlayerProps {
  presentation: Presentation;
  /** Bump on every applied op, local or remote. */
  version: number;
  position: ShowPos;
  /** Where the player wants to go (a click, a key, a timer, a link). Without it the player only follows `position`. */
  onPositionChange?: (position: ShowPos, cause: NavigationCause) => void;
  /** Past the last slide. */
  onEnd?: () => void;
  /** Escape. */
  onExit?: () => void;
  resolveSrc?: (src: string) => string | null;
  /** Results drawn in place of a poll element, by element id. */
  pollResults?: Record<string, PollResultsView>;
  pollLabels?: PollResultsLabels;
  mediaLabels?: MediaLabels;
  /** Accessible name of a slide; default "Slide <n>". */
  slideLabel?: (slideNumber: number, slideId: string) => string;
  measurer?: TextMeasurer;
  /** Default: the system's `prefers-reduced-motion`. */
  reducedMotion?: boolean;
  /** Navigation keys on the window. Default true. */
  keyboard?: boolean;
  /** A click on the slide goes on. Default true. */
  clickToAdvance?: boolean;
  /** False draws a non-interactive follower (no clicks, no keys, no timers). Default true. */
  interactive?: boolean;
  /** Digits typed for "go to slide", while they are being typed ('' when done). */
  onJumpBuffer?: (typed: string) => void;
  handle?: Ref<SlideshowHandle>;
  className?: string;
  style?: CSSProperties;
  /** Drawn over the stage in slide coordinates (laser pointer, black screen). */
  children?: ReactNode;
}

interface Running {
  anim: Animation;
  track: MotionTrack;
  el: SVGElement;
}

interface Transition {
  id: number;
  from: ShowPos;
  to: ShowPos;
  plan: TransitionPlan;
}

const NO_FIRED: ReadonlySet<string> = new Set();

function toKeyframes(frames: MotionFrame[]): Keyframe[] {
  return frames.map((f) => {
    const k: Keyframe = {};
    if (f.offset !== undefined) k.offset = f.offset;
    if (f.opacity !== undefined) k.opacity = f.opacity;
    if (f.transform !== undefined) k.transform = f.transform;
    if (f.clipPath !== undefined) k.clipPath = f.clipPath;
    if (f.filter !== undefined) k.filter = f.filter;
    if (f.easing !== undefined) k.easing = f.easing;
    return k;
  });
}

function editable(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  return !!el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

export function SlideshowPlayer({
  presentation,
  version,
  position,
  onPositionChange,
  onEnd,
  onExit,
  resolveSrc,
  pollResults,
  pollLabels,
  mediaLabels,
  slideLabel,
  measurer,
  reducedMotion,
  keyboard = true,
  clickToAdvance = true,
  interactive = true,
  onJumpBuffer,
  handle,
  className,
  style,
  children,
}: SlideshowPlayerProps) {
  const model = useDeckModel(presentation, version, { measurer, reducedMotion });
  const modelRef = useRef(model);
  modelRef.current = model;
  const cb = useRef({ onPositionChange, onEnd, onExit, onJumpBuffer });
  cb.current = { onPositionChange, onEnd, onExit, onJumpBuffer };

  const rootRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [shown, setShownState] = useState<ShowPos>(position);
  const shownRef = useRef<ShowPos>(position);
  const [fired, setFired] = useState<ReadonlySet<string>>(NO_FIRED);
  const firedRef = useRef<Set<string>>(new Set());
  const [transition, setTransition] = useState<Transition | null>(null);
  const [media, setMedia] = useState<Record<string, MediaCommand>>({});
  const running = useRef<Running[]>([]);
  const timers = useRef<number[]>([]);
  const pending = useRef<{ complete: () => void } | null>(null);
  const autoed = useRef('');
  const seq = useRef(0);
  const jump = useRef('');

  const setShown = useCallback((pos: ShowPos) => {
    shownRef.current = pos;
    setShownState(pos);
  }, []);

  // Stage size: the largest box of the slide's shape that fits.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = (): void => {
      const { clientWidth: w, clientHeight: h } = el;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const ratio = model.width / model.height;
  const stageW = size.w && size.h ? Math.min(size.w, size.h * ratio) : size.w || 0;
  const stageH = stageW / ratio;
  const scale = stageW / model.width;

  const clearTimers = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  }, []);

  /** Stops running effects: all of them, or only those that repeat until the next click. */
  const stopAnimations = useCallback((loopsOnly: boolean) => {
    const keep: Running[] = [];
    for (const r of running.current) {
      if (loopsOnly && Number.isFinite(r.track.iterations)) keep.push(r);
      else r.anim.cancel();
    }
    running.current = keep;
  }, []);

  const finishStep = useCallback((step: BuildStep, groupStyles: boolean): void => {
    const tl = modelRef.current.timelineOf(shownRef.current.slideId);
    for (const r of running.current) {
      if (!Number.isFinite(r.track.iterations) || !step.tracks.includes(r.track)) continue;
      if (groupStyles) {
        if (r.track.final) applyStyle(r.el, r.track.final);
        else if (r.track.class === 'entrance') applyStyle(r.el, tl.initial[r.track.group]);
      }
      r.anim.cancel();
    }
    running.current = running.current.filter((r) => !Number.isFinite(r.track.iterations) || !step.tracks.includes(r.track));
  }, []);

  /** Plays a step's tracks on the current layer; `done` runs when the finite ones end. */
  const runTracks = useCallback(
    (step: BuildStep, done: () => void): void => {
      const layer = layerRef.current;
      stopAnimations(true);
      let settled = false;
      const settle = (): void => {
        if (settled) return;
        settled = true;
        finishStep(step, true);
        done();
      };
      pending.current = {
        complete: () => {
          pending.current = null;
          settle();
        },
      };
      const groups = layer ? collectGroups(layer) : new Map<string, SVGElement>();
      const finished: Promise<unknown>[] = [];
      for (const track of step.tracks) {
        const el = groups.get(track.group);
        if (!el) continue;
        el.style.transformBox = track.transformBox;
        el.style.transformOrigin = track.transformOrigin;
        if (track.class === 'entrance') el.style.visibility = 'visible';
        if (typeof el.animate !== 'function') {
          running.current.push({ anim: { cancel() {} } as Animation, track, el });
          continue;
        }
        const anim = el.animate(toKeyframes(track.keyframes), {
          duration: track.duration,
          delay: track.start,
          iterations: track.iterations,
          direction: track.direction,
          easing: track.easing,
          fill: 'both',
        });
        running.current.push({ anim, track, el });
        if (Number.isFinite(track.iterations)) finished.push(anim.finished.catch(() => undefined));
      }
      for (const action of step.media) {
        const n = ++seq.current;
        const fire = (): void => setMedia((m) => ({ ...m, [action.target]: { action: action.action, n } }));
        if (action.start <= 0) fire();
        else timers.current.push(window.setTimeout(fire, action.start));
      }
      void Promise.all(finished).then(() => {
        if (pending.current) {
          pending.current = null;
          settle();
        }
      });
    },
    [finishStep, stopAnimations],
  );

  const transitionRef = useRef<Transition | null>(null);
  const finishTransition = useCallback((): void => {
    const t = transitionRef.current;
    if (!t) return;
    transitionRef.current = null;
    pending.current = null;
    setShown(t.to);
    setTransition(null);
  }, [setShown]);

  // The position moved: animate a step, or run a transition, or just show it.
  useLayoutEffect(() => {
    pending.current?.complete();
    const cur = shownRef.current;
    if (samePosition(cur, position)) return;
    const m = modelRef.current;
    const known = m.slides.some((s) => s.id === cur.slideId);
    if (known && cur.slideId === position.slideId && position.step === cur.step + 1) {
      const step = m.timelineOf(position.slideId).steps[position.step - 1];
      if (step) {
        runTracks(step, () => setShown(position));
        return;
      }
    }
    stopAnimations(false);
    clearTimers();
    if (known && cur.slideId !== position.slideId && m.slides.some((s) => s.id === position.slideId)) {
      const order = m.slides.map((s) => s.id);
      const forward = order.indexOf(position.slideId) > order.indexOf(cur.slideId);
      const owner = forward ? position.slideId : cur.slideId;
      let plan = compileTransition(m.presentation.get(owner, 'slide')?.transition, { backwards: !forward, reducedMotion: m.reducedMotion });
      if (plan.mode === 'pieces' && !hasCanvas2d()) plan = compileTransition({ type: 'fade' }, { reducedMotion: m.reducedMotion });
      if (plan.mode !== 'cut' && plan.duration > 0) {
        firedRef.current = new Set();
        setFired(NO_FIRED);
        setMedia({});
        const t: Transition = { id: ++seq.current, from: cur, to: position, plan };
        transitionRef.current = t;
        setTransition(t);
        pending.current = { complete: finishTransition };
        return;
      }
    }
    firedRef.current = new Set();
    setFired(NO_FIRED);
    setMedia({});
    setShown(position);
    // Only a new position moves the player; the model is read through a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position.slideId, position.step]);

  // A deck edit may remove the shown slide.
  useEffect(() => {
    if (!model.slides.some((s) => s.id === shownRef.current.slideId) && model.slides.some((s) => s.id === position.slideId)) setShown(position);
  }, [model, position, setShown]);

  useEffect(
    () => () => {
      stopAnimations(false);
      clearTimers();
    },
    [stopAnimations, clearTimers],
  );

  const go = useCallback((pos: ShowPos | null, cause: NavigationCause): void => {
    if (pos) cb.current.onPositionChange?.(pos, cause);
  }, []);

  const next = useCallback(
    (cause: NavigationCause = 'user'): void => {
      const m = modelRef.current;
      const target = nextPosition(m.slides, position, m.presentation.props.loop === true);
      if (target) go(target, cause);
      else cb.current.onEnd?.();
    },
    [go, position],
  );
  const prev = useCallback((): void => go(prevPosition(modelRef.current.slides, position), 'user'), [go, position]);
  const goTo = useCallback(
    (target: string | number): void => {
      const m = modelRef.current;
      go(typeof target === 'number' ? positionOfNumber(m.slides, target) : m.slides.some((s) => s.id === target) ? { slideId: target, step: 0 } : null, 'user');
    },
    [go],
  );
  useImperativeHandle(handle, () => ({ next: () => next('user'), prev, goTo, model: () => modelRef.current }), [next, prev, goTo]);

  // The first step plays by itself once the slide is up (again each time the slide is entered).
  useEffect(() => {
    autoed.current = '';
  }, [shown.slideId]);
  useEffect(() => {
    if (!interactive || transition || !onPositionChange) return;
    const key = `${shown.slideId}`;
    const entry = model.slides.find((s) => s.id === shown.slideId);
    if (!entry?.auto || shown.step !== 0 || !samePosition(shown, position) || autoed.current === key) return;
    autoed.current = key;
    go({ slideId: shown.slideId, step: 1 }, 'auto');
  }, [shown, position, transition, model, interactive, onPositionChange, go]);

  // A slide that advances by itself, once its builds are done.
  useEffect(() => {
    if (!interactive || transition || !onPositionChange || !samePosition(shown, position)) return;
    const slide = model.presentation.get(shown.slideId, 'slide');
    const entry = model.slides.find((s) => s.id === shown.slideId);
    if (!slide?.advanceAfter || !entry || shown.step < entry.steps) return;
    const t = window.setTimeout(() => next('timer'), slide.advanceAfter);
    return () => window.clearTimeout(t);
  }, [shown, position, transition, model, interactive, onPositionChange, next]);

  // Keyboard.
  useEffect(() => {
    if (!interactive || !keyboard) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || editable(e.target)) return;
      const setJump = (v: string): void => {
        jump.current = v;
        cb.current.onJumpBuffer?.(v);
      };
      if (/^[0-9]$/.test(e.key)) {
        setJump((jump.current + e.key).slice(0, 4));
        e.preventDefault();
        return;
      }
      if (e.key === 'Enter' && jump.current) {
        const n = Number(jump.current);
        setJump('');
        goTo(n);
        e.preventDefault();
        return;
      }
      if (e.key !== 'Enter' && jump.current && e.key !== 'Shift') setJump('');
      switch (e.key) {
        case 'ArrowRight':
        case 'ArrowDown':
        case 'PageDown':
        case ' ':
        case 'Enter':
        case 'n':
        case 'N':
          next('user');
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
        case 'PageUp':
        case 'Backspace':
        case 'p':
        case 'P':
          prev();
          break;
        case 'Home':
          go(firstPosition(modelRef.current.slides), 'user');
          break;
        case 'End': {
          const slides = modelRef.current.slides;
          const last = [...slides].reverse().find((s) => !s.hidden) ?? slides[slides.length - 1];
          if (last) go({ slideId: last.id, step: last.steps }, 'user');
          break;
        }
        case 'Escape':
          cb.current.onExit?.();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [interactive, keyboard, next, prev, go, goTo]);

  // Clicks: a shape that triggers an effect, a link, or the next build.
  const onStageClick = (e: ReactMouseEvent<HTMLDivElement>): void => {
    if (!interactive) return;
    const m = modelRef.current;
    const cur = shownRef.current;
    const tl = m.timelineOf(cur.slideId);
    for (let node = e.target as Element | null; node && node !== e.currentTarget; node = node.parentElement) {
      if (node.tagName.toLowerCase() === 'a') return;
      const raw = node.getAttribute('data-element');
      if (!raw) continue;
      const id = raw.startsWith('~a:') ? raw.slice(3) : raw;
      const trigger = tl.triggered.find((s) => s.shape === id && !firedRef.current.has(s.id));
      if (trigger) {
        firedRef.current.add(trigger.id);
        runTracks(trigger, () => setFired(new Set(firedRef.current)));
        return;
      }
      const link = m.presentation.get(id, 'element')?.link;
      if (link) {
        const target = link.startsWith('slide:') ? { slideId: link.slice(6), step: 0 } : link === 'next' ? nextPosition(m.slides, position) : link === 'prev' ? prevPosition(m.slides, position) : link === 'first' ? firstPosition(m.slides) : link === 'last' ? (() => {
          const last = [...m.slides].reverse().find((s) => !s.hidden);
          return last ? { slideId: last.id, step: 0 } : null;
        })() : null;
        if (target && m.slides.some((s) => s.id === target.slideId)) {
          go(target, 'link');
          return;
        }
      }
    }
    const slide = m.presentation.get(cur.slideId, 'slide');
    if (!clickToAdvance || m.presentation.props.kiosk || slide?.advanceOnClick === false) return;
    next('user');
  };

  const label = (slideId: string): string => {
    const n = model.slides.findIndex((s) => s.id === slideId) + 1;
    return slideLabel ? slideLabel(n, slideId) : `Slide ${n}`;
  };

  return (
    <div ref={rootRef} className={className} style={{ position: 'relative', width: '100%', height: '100%', display: 'grid', placeItems: 'center', background: '#000', overflow: 'hidden', ...style }}>
      {stageW > 0 ? (
        <div
          role="presentation"
          onClick={onStageClick}
          data-slideshow-stage=""
          style={{ position: 'relative', width: stageW, height: stageH, overflow: 'hidden', background: transition?.plan.stage ?? '#000', cursor: interactive ? 'default' : undefined }}
        >
          {transition ? (
            <TransitionStage model={model} plan={transition.plan} from={transition.from} to={transition.to} width={stageW} height={stageH} resolveSrc={resolveSrc} pollResults={pollResults} onDone={finishTransition} />
          ) : (
            <SlideLayer
              ref={layerRef}
              model={model}
              slideId={shown.slideId}
              step={shown.step}
              fired={fired}
              resolveSrc={resolveSrc}
              pollResults={pollResults}
              pollLabels={pollLabels}
              mediaLabels={mediaLabels}
              media={media}
              scale={scale}
              label={label(shown.slideId)}
            />
          )}
          {children}
        </div>
      ) : null}
    </div>
  );
}
