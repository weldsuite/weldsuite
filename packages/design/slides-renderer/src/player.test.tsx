import { act, fireEvent, render, screen } from '@testing-library/react';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { addSlide, applyOp, buildSlideDisplay, newPresentation, setStoryText, textStoryId, type EffectNode, type Presentation } from '@weldsuite/slides-engine';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { embedUrl, parseEmbed } from './embed';
import { firstPosition, nextPosition, positionOfNumber, prevPosition, type DeckNavSlide, type ShowPos } from './navigation';
import { paintSlideToCanvas, type PaintContext } from './paint-canvas';
import { PollResults, pollRows } from './PollResults';
import { SlideshowPlayer } from './SlideshowPlayer';

const measurer = new MetricsMeasurer();

function deck(slides = 3): { p: Presentation; ids: string[] } {
  let n = 0;
  const makeId = (): string => `d${++n}`;
  const p = newPresentation({}, makeId);
  for (let i = 1; i < slides; i++) applyOp(p, addSlide(p, {}, makeId).op);
  const ids = p.slides().map((s) => s.id);
  ids.forEach((id, i) => {
    const title = p.elements(id).find((e) => e.placeholder?.type === 'title' || e.placeholder?.type === 'ctrTitle');
    if (title) applyOp(p, setStoryText(p, textStoryId(title.id), `Slide ${i + 1}`));
  });
  return { p, ids };
}

describe('navigation', () => {
  const slides: DeckNavSlide[] = [
    { id: 'a', hidden: false, steps: 2, auto: false },
    { id: 'b', hidden: true, steps: 0, auto: false },
    { id: 'c', hidden: false, steps: 1, auto: true },
  ];
  it('walks builds, then slides, skipping hidden ones', () => {
    expect(firstPosition(slides)).toEqual({ slideId: 'a', step: 0 });
    expect(nextPosition(slides, { slideId: 'a', step: 0 })).toEqual({ slideId: 'a', step: 1 });
    expect(nextPosition(slides, { slideId: 'a', step: 2 })).toEqual({ slideId: 'c', step: 0 });
    expect(nextPosition(slides, { slideId: 'c', step: 1 })).toBeNull();
    expect(nextPosition(slides, { slideId: 'c', step: 1 }, true)).toEqual({ slideId: 'a', step: 0 });
  });
  it('goes back to the end of the previous slide, and stops at an automatic first step', () => {
    expect(prevPosition(slides, { slideId: 'c', step: 1 })).toEqual({ slideId: 'a', step: 2 });
    expect(prevPosition(slides, { slideId: 'a', step: 0 })).toBeNull();
    expect(prevPosition(slides, { slideId: 'a', step: 2 })).toEqual({ slideId: 'a', step: 1 });
    expect(positionOfNumber(slides, 2)).toEqual({ slideId: 'b', step: 0 });
    expect(positionOfNumber(slides, 9)).toBeNull();
  });
});

describe('embed', () => {
  it('recognises YouTube and Vimeo and embeds them on privacy hosts', () => {
    expect(parseEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({ kind: 'youtube', id: 'dQw4w9WgXcQ' });
    expect(parseEmbed('https://youtu.be/dQw4w9WgXcQ')?.kind).toBe('youtube');
    expect(parseEmbed('https://vimeo.com/123456789')).toEqual({ kind: 'vimeo', id: '123456789' });
    expect(parseEmbed('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseEmbed('javascript:alert(1)')).toBeNull();
    expect(embedUrl('https://youtu.be/dQw4w9WgXcQ', { autoplay: true, start: 12.7 })).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1&autoplay=1&start=12');
    expect(embedUrl('https://vimeo.com/123456789', { autoplay: true })).toContain('player.vimeo.com/video/123456789?dnt=1&autoplay=1');
  });
});

describe('PollResults', () => {
  const data = { question: 'Pick', options: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }], counts: { a: 3, b: 1 }, responses: 4 };
  it('draws bars with counts and a response label', () => {
    const { container } = render(<PollResults data={data} labels={{ responses: (n) => `${n} votes` }} />);
    expect(screen.getByText('Alpha')).toBeTruthy();
    expect(screen.getByText('4 votes')).toBeTruthy();
    expect(container.querySelectorAll('[data-bar]')).toHaveLength(2);
    expect((container.querySelectorAll('[data-bar]')[0] as HTMLElement).style.width).toBe('100%');
    expect((container.querySelectorAll('[data-bar]')[1] as HTMLElement).style.width).toBe('33.33333333333333%');
  });
  it('draws columns, pies and donuts, and rating scores', () => {
    expect(render(<PollResults data={data} chart="column" />).container.querySelectorAll('[data-bar]')).toHaveLength(2);
    expect(render(<PollResults data={data} chart="pie" />).container.querySelectorAll('path')).toHaveLength(2);
    expect(render(<PollResults data={data} chart="donut" />).container.querySelectorAll('path')).toHaveLength(2);
    expect(pollRows({ kind: 'rating', scale: { min: 1, max: 3 }, options: [], counts: { '2': 5 }, responses: 5 })).toEqual([
      { id: '1', label: '1', value: 0 },
      { id: '2', label: '2', value: 5 },
      { id: '3', label: '3', value: 0 },
    ]);
  });
});

describe('paintSlideToCanvas', () => {
  it('records fills, text and clips from a display list', () => {
    const { p, ids } = deck(1);
    const display = buildSlideDisplay(p, ids[0]!, { measurer, mode: 'show' });
    const calls: string[] = [];
    const record = new Proxy(
      {},
      {
        get: (_t, prop: string) => (...args: unknown[]) => {
          calls.push(prop === 'fillText' ? `fillText:${String(args[0])}` : prop);
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return { addColorStop() {} };
          return undefined;
        },
        set: () => true,
      },
    ) as unknown as PaintContext;
    paintSlideToCanvas(record, display, { scale: 2, background: '#fff' });
    expect(calls[0]).toBe('save');
    expect(calls).toContain('setTransform');
    expect(calls).toContain('clip');
    expect(calls.some((c) => c.startsWith('fillText:Slide 1'.slice(0, 10)))).toBe(true);
    expect(calls[calls.length - 1]).toBe('restore');
  });
});

function Harness({ p, ids, onEnd }: { p: Presentation; ids: string[]; onEnd?: () => void }) {
  const [pos, setPos] = useState<ShowPos>({ slideId: ids[0]!, step: 0 });
  return (
    <div style={{ width: 960, height: 540 }}>
      <SlideshowPlayer presentation={p} version={0} position={pos} onPositionChange={setPos} onEnd={onEnd} measurer={measurer} reducedMotion slideLabel={(n) => `Slide ${n}`} />
      <output data-testid="pos">{`${ids.indexOf(pos.slideId) + 1}:${pos.step}`}</output>
    </div>
  );
}

describe('SlideshowPlayer', () => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 960 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 540 });

  it('advances with keys and clicks, goes back, jumps by number and ends', async () => {
    const { p, ids } = deck(3);
    const onEnd = vi.fn();
    const { container } = render(<Harness p={p} ids={ids} onEnd={onEnd} />);
    const pos = (): string => screen.getByTestId('pos').textContent ?? '';
    expect(pos()).toBe('1:0');
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('Slide 1');
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    });
    expect(pos()).toBe('2:0');
    await act(async () => {
      fireEvent.click(container.querySelector('[data-slideshow-stage]')!);
    });
    expect(pos()).toBe('3:0');
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowLeft' });
    });
    expect(pos()).toBe('2:0');
    await act(async () => {
      fireEvent.keyDown(window, { key: '3' });
      fireEvent.keyDown(window, { key: 'Enter' });
    });
    expect(pos()).toBe('3:0');
    await act(async () => {
      fireEvent.keyDown(window, { key: ' ' });
    });
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('plays a click build, then goes on', async () => {
    const { p, ids } = deck(2);
    const title = p.elements(ids[0]!)[0]!;
    const effect: EffectNode = { id: 'fx1', kind: 'effect', slide: ids[0]!, order: 'a1', target: title.id, class: 'entrance', preset: 'fade', trigger: 'click' };
    applyOp(p, { type: 'create', nodes: [effect] });
    const { container } = render(<Harness p={p} ids={ids} />);
    const group = (): SVGElement | null => container.querySelector(`[data-element="~a:${title.id}"]`);
    expect(group()?.style.visibility).toBe('hidden');
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    });
    expect(screen.getByTestId('pos').textContent).toBe('1:1');
    expect(group()?.style.visibility).toBe('visible');
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    });
    expect(screen.getByTestId('pos').textContent).toBe('2:0');
    await act(async () => {
      fireEvent.keyDown(window, { key: 'ArrowLeft' });
    });
    expect(screen.getByTestId('pos').textContent).toBe('1:1');
  });

  it('follows a position without input when not interactive', async () => {
    const { p, ids } = deck(2);
    const onChange = vi.fn();
    const { rerender, container } = render(<SlideshowPlayer presentation={p} version={0} position={{ slideId: ids[0]!, step: 0 }} interactive={false} onPositionChange={onChange} measurer={measurer} reducedMotion />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onChange).not.toHaveBeenCalled();
    await act(async () => {
      rerender(<SlideshowPlayer presentation={p} version={0} position={{ slideId: ids[1]!, step: 0 }} interactive={false} measurer={measurer} reducedMotion />);
    });
    expect(container.textContent).toContain('Slide 2');
  });
});
