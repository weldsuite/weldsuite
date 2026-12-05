import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { describe, expect, it } from 'vitest';
import { buildSlideDisplay, type DisplayItem } from '../display/display';
import { setStoryText } from '../editing/commands';
import { newPresentation } from '../model/defaults';
import { textStoryId, type Presentation } from '../model/presentation';
import type { EffectNode, ElementNode } from '../model/types';
import { applyOp } from '../ops/apply';
import { counterIds } from '../test-support';
import { animationPreset } from './catalog';
import { applyTimeline, compileSlideTimeline, samplePath, stateAfter, unitGroupId } from './timeline';
import { clockPolygon, compileMorph, compileTransition, pieceRects } from './transitions';

const measurer = new MetricsMeasurer();
const env = { measurer };

function setup(): { p: Presentation; slide: string; title: ElementNode; body: ElementNode } {
  const p = newPresentation({}, counterIds('t_'));
  const slide = p.slides()[0]!.id;
  const els = p.elements(slide);
  const title = els.find((e) => e.placeholder?.type === 'ctrTitle')!;
  const body = els.find((e) => e.placeholder?.type === 'subTitle')!;
  applyOp(p, setStoryText(p, textStoryId(title.id), 'Big news'));
  applyOp(p, setStoryText(p, textStoryId(body.id), 'one\rtwo three\rfour'));
  return { p, slide, title, body };
}

let n = 0;
function effect(slide: string, target: string, over: Partial<EffectNode>): EffectNode {
  n++;
  return {
    id: `fx${n}`,
    kind: 'effect',
    slide,
    order: `a${String(n).padStart(3, '0')}`,
    target,
    class: 'entrance',
    preset: 'fade',
    trigger: 'click',
    ...over,
  };
}

function add(p: Presentation, ...effects: EffectNode[]): void {
  applyOp(p, { type: 'create', nodes: effects });
}

describe('compileSlideTimeline', () => {
  it('opens a step per click and attaches with/after previous to it', () => {
    const { p, slide, title, body } = setup();
    add(
      p,
      effect(slide, title.id, { trigger: 'click', duration: 400 }),
      effect(slide, body.id, { trigger: 'withPrevious', duration: 300, delay: 100 }),
      effect(slide, body.id, { trigger: 'afterPrevious', class: 'emphasis', preset: 'pulse', duration: 200 }),
      effect(slide, title.id, { trigger: 'click', class: 'exit', preset: 'fade', duration: 500 }),
    );
    const tl = compileSlideTimeline(p, slide, env);
    expect(tl.steps.map((s) => s.trigger)).toEqual(['click', 'click']);
    const first = tl.steps[0]!;
    expect(first.tracks.map((t) => [t.start, t.duration])).toEqual([[0, 400], [100, 300], [400, 200]]);
    expect(first.duration).toBe(600);
    expect(tl.initial[`~a:${title.id}`]).toEqual({ visibility: 'hidden' });
    expect(tl.initial[`~a:${body.id}`]).toEqual({ visibility: 'hidden' });
  });

  it('starts an automatic step when the first effect is not a click', () => {
    const { p, slide, title } = setup();
    add(p, effect(slide, title.id, { trigger: 'afterPrevious', delay: 250 }));
    const tl = compileSlideTimeline(p, slide, env);
    expect(tl.steps[0]!.trigger).toBe('auto');
    expect(tl.steps[0]!.tracks[0]!.start).toBe(250);
  });

  it('turns a shape trigger into its own step', () => {
    const { p, slide, title, body } = setup();
    add(p, effect(slide, body.id, { trigger: 'shape', triggerShape: title.id }), effect(slide, body.id, { trigger: 'withPrevious', class: 'emphasis', preset: 'spin' }));
    const tl = compileSlideTimeline(p, slide, env);
    expect(tl.steps).toHaveLength(0);
    expect(tl.triggered).toHaveLength(1);
    expect(tl.triggered[0]!.shape).toBe(title.id);
    expect(tl.triggered[0]!.tracks).toHaveLength(2);
  });

  it('builds text by paragraph, one click each, and by word with a stagger', () => {
    const { p, slide, body } = setup();
    add(p, effect(slide, body.id, { build: 'byParagraph', duration: 300 }));
    const tl = compileSlideTimeline(p, slide, env);
    expect(tl.steps).toHaveLength(3);
    expect(tl.steps[1]!.tracks[0]!.group).toBe(unitGroupId(body.id, 1));
    expect(tl.textUnits[body.id]).toHaveLength(3);

    const q = setup();
    add(q.p, effect(q.slide, q.body.id, { build: 'byWord', trigger: 'click', duration: 200, buildDelay: 0.5 }));
    const words = compileSlideTimeline(q.p, q.slide, env);
    expect(words.steps).toHaveLength(1);
    const starts = words.steps[0]!.tracks.map((t) => t.start);
    expect(starts.length).toBeGreaterThanOrEqual(4);
    expect(starts[1]! - starts[0]!).toBe(100);
  });

  it('wraps animated elements and text units in the display list', () => {
    const { p, slide, title, body } = setup();
    add(p, effect(slide, title.id, {}), effect(slide, body.id, { build: 'byParagraph' }));
    const tl = compileSlideTimeline(p, slide, env);
    const display = applyTimeline(buildSlideDisplay(p, slide, { measurer, mode: 'show' }), tl);
    const ids: string[] = [];
    const walk = (items: DisplayItem[]): void => {
      for (const it of items) {
        if (it.kind !== 'group') continue;
        if (it.id) ids.push(it.id);
        walk(it.items);
      }
    };
    walk(display.items);
    expect(ids).toContain(`~a:${title.id}`);
    expect(ids).toContain(unitGroupId(body.id, 2));
  });

  it('reproduces the state after n steps and applies after-effects', () => {
    const { p, slide, title, body } = setup();
    add(p, effect(slide, title.id, { after: { hide: true } }), effect(slide, body.id, { class: 'exit', preset: 'flyOut', option: 'left' }));
    const tl = compileSlideTimeline(p, slide, env);
    expect(stateAfter(tl, 0)[`~a:${title.id}`]).toEqual({ visibility: 'hidden' });
    const one = stateAfter(tl, 1);
    expect(one[`~a:${title.id}`]!.visibility).toBe('hidden');
    expect(one[`~a:${body.id}`]).toBeUndefined();
    expect(stateAfter(tl, 2)[`~a:${body.id}`]).toEqual({ visibility: 'hidden' });
  });

  it('makes repeat, rewind and reduced motion explicit', () => {
    const { p, slide, title } = setup();
    add(p, effect(slide, title.id, { class: 'emphasis', preset: 'spin', repeat: 0 }), effect(slide, title.id, { class: 'emphasis', preset: 'growShrink', rewind: true }));
    const tl = compileSlideTimeline(p, slide, env);
    expect(tl.steps[0]!.tracks[0]!.iterations).toBe(Infinity);
    expect(tl.steps[1]!.tracks[0]!.final).toBeNull();
    const reduced = compileSlideTimeline(p, slide, { ...env, reducedMotion: true });
    expect(reduced.steps[0]!.tracks[0]!.duration).toBe(0);
    expect(reduced.steps[0]!.tracks[0]!.iterations).toBe(1);
  });

  it('turns a motion path into translate keyframes along the path', () => {
    const { p, slide, title } = setup();
    add(p, effect(slide, title.id, { class: 'path', preset: 'line', option: 'right', duration: animationPreset('path', 'line')!.duration }));
    const track = compileSlideTimeline(p, slide, env).steps[0]!.tracks[0]!;
    expect(track.keyframes).toHaveLength(24);
    expect(track.keyframes[0]!.transform).toBe('translate(0px, 0px)');
    expect(track.keyframes[23]!.transform).toBe('translate(240px, 0px)');
    expect(track.final).toEqual({ transform: 'translate(240px, 0px)' });
  });

  it('skips effects whose target is gone', () => {
    const { p, slide } = setup();
    add(p, effect(slide, 'nope', {}));
    expect(compileSlideTimeline(p, slide, env).steps).toHaveLength(0);
  });
});

describe('samplePath', () => {
  it('samples evenly along relative and absolute commands', () => {
    const pts = samplePath('M 0 0 l 10 0 L 10 10', 5);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[2]).toEqual([10, 0]);
    expect(pts[4]).toEqual([10, 10]);
    expect(samplePath('', 3)).toEqual([]);
  });
});

describe('compileTransition', () => {
  it('maps catalogue presets to layer keyframes', () => {
    expect(compileTransition(undefined).mode).toBe('cut');
    const push = compileTransition({ type: 'push', option: 'left' });
    expect(push.incoming[0]!.transform).toBe('translate(100%, 0%)');
    expect(push.outgoing[1]!.transform).toBe('translate(-100%, 0%)');
    expect(compileTransition({ type: 'push', option: 'left' }, { backwards: true }).incoming[0]!.transform).toBe('translate(-100%, 0%)');
    expect(compileTransition({ type: 'uncover', option: 'down' }).top).toBe('outgoing');
    expect(compileTransition({ type: 'wipe', option: 'left' }).incoming[0]!.clipPath).toBe('inset(0% 0% 0% 100%)');
    expect(compileTransition({ type: 'fade', option: 'black' }).stage).toBe('#000000');
    expect(compileTransition({ type: 'checker' }).mode).toBe('pieces');
    expect(compileTransition({ type: 'morph' }).mode).toBe('morph');
    expect(compileTransition({ type: 'fade', duration: 123 }).duration).toBe(123);
  });

  it('is a short cross-fade under reduced motion', () => {
    const plan = compileTransition({ type: 'push', option: 'left' }, { reducedMotion: true });
    expect(plan.duration).toBe(150);
    expect(plan.incoming[0]!.opacity).toBe(0);
    expect(compileTransition({ type: 'cut' }, { reducedMotion: true }).mode).toBe('cut');
  });

  it('plans every catalogue transition with frames or pieces', () => {
    for (const type of ['fade', 'push', 'wipe', 'split', 'reveal', 'randomBars', 'shape', 'uncover', 'cover', 'zoom', 'dissolve', 'checker', 'blinds', 'clock']) {
      const plan = compileTransition({ type });
      expect(plan.mode === 'pieces' || plan.incoming.length >= 2, type).toBe(true);
    }
  });

  it('builds clock polygons and growing piece sets', () => {
    expect(clockPolygon(1, 0.5).startsWith('polygon(50% 50%')).toBe(true);
    const half = pieceRects('blinds', 'horz', 0.5, 100, 100);
    expect(half).toHaveLength(10);
    expect(half[0]!.h).toBeCloseTo(5);
    expect(pieceRects('dissolve', undefined, 0, 100, 100)).toEqual([]);
    expect(pieceRects('dissolve', undefined, 1, 100, 100)).toEqual([{ x: 0, y: 0, w: 100, h: 100 }]);
    const some = pieceRects('dissolve', undefined, 0.3, 160, 90).length;
    const more = pieceRects('dissolve', undefined, 0.7, 160, 90).length;
    expect(more).toBeGreaterThan(some);
    expect(pieceRects('randomBars', 'vert', 0.5, 100, 100)).toEqual(pieceRects('randomBars', 'vert', 0.5, 100, 100));
  });
});

describe('compileMorph', () => {
  it('pairs by name, then by type and text', () => {
    const { p, title, body } = setup();
    const first = p.slides()[0]!;
    const second = 'slide2';
    applyOp(p, { type: 'create', nodes: [{ id: second, kind: 'slide', layout: first.layout, order: 'z' }] });
    applyOp(p, { type: 'set', id: title.id, patch: { name: 'Hero' } });
    const mk = (id: string, over: Partial<ElementNode>): ElementNode => ({ id, kind: 'element', type: 'shape', owner: second, order: id, x: 10, y: 10, w: 100, h: 50, ...over });
    applyOp(p, { type: 'create', nodes: [mk('n1', { name: 'Hero', x: 200 }), mk('n2', {}), mk('n3', { type: 'picture', src: 'drive:x' })] });
    applyOp(p, setStoryText(p, textStoryId('n2'), 'one\rtwo three\rfour'));
    const plan = compileMorph(p, first.id, second);
    expect(plan.pairs.map((x) => [x.from, x.to])).toEqual([[title.id, 'n1'], [body.id, 'n2']]);
    expect(plan.entering).toEqual(['n3']);
    expect(plan.pairs[0]!.start).toMatch(/^matrix\(/);
  });
});
