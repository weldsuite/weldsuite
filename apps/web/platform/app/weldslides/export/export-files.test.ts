import { describe, expect, it } from 'vitest';
import { compileTransition, newPresentation, type SlideNode } from '@weldsuite/slides-engine';
import { drawTransition, exportSize, fileBaseName, videoTimeline } from './export-files';

const slide = (id: string, extra: Partial<SlideNode> = {}): SlideNode => ({ id, kind: 'slide', layout: 'l', order: id, ...extra });

function deck() {
  let n = 0;
  return newPresentation({}, () => `x_${++n}`);
}

describe('videoTimeline', () => {
  it('holds each slide for its own time or the default, and plays transitions other than a cut', () => {
    const steps = videoTimeline(
      [
        slide('a'),
        slide('b', { advanceAfter: 2500, transition: { type: 'fade' } }),
        slide('c', { transition: { type: 'cut' } }),
        slide('d', { advanceAfter: 0, transition: { type: 'push', option: 'up', duration: 400 } }),
      ],
      5000,
    );
    expect(steps.map((s) => s.holdUs)).toEqual([5_000_000, 2_500_000, 5_000_000, 33_333]);
    expect(steps[0]!.into).toBeNull();
    expect(steps[1]!.into?.type).toBe('fade');
    expect(steps[1]!.into?.duration).toBe(700);
    expect(steps[2]!.into).toBeNull();
    expect(steps[3]!.into?.duration).toBe(400);
  });

  it('caps a very long transition', () => {
    const [step] = videoTimeline([slide('a', { transition: { type: 'fade', duration: 60_000 } })], 5000);
    expect(step!.into?.duration).toBe(10_000);
  });
});

describe('exportSize', () => {
  it('fits the longer side for pictures and the shorter side for video, in even pixels for video', () => {
    const p = deck();
    const { width, height } = p.props;
    expect(exportSize(p, 1920, 'long')).toEqual({ width: 1920, height: Math.round((1920 * height) / width) });
    const video = exportSize(p, 1080, 'short', true);
    expect(video.height).toBe(1080);
    expect(video.width % 2).toBe(0);
    expect(video.width).toBe(Math.round((1080 * width) / height / 2) * 2);
  });
});

describe('fileBaseName', () => {
  it('replaces characters file systems refuse and falls back to a name', () => {
    expect(fileBaseName('Q3: plan / review?')).toBe('Q3- plan - review-');
    expect(fileBaseName('  ')).toBe('presentation');
  });
});

describe('drawTransition', () => {
  function recorder() {
    const draws: { img: unknown; x: number; y: number; alpha: number }[] = [];
    const ctx = {
      globalAlpha: 1,
      fillStyle: '',
      save() {},
      restore() {},
      setTransform() {},
      fillRect() {},
      beginPath() {},
      rect() {},
      clip() {},
      drawImage(img: unknown, x: number, y: number) {
        // + 0 turns -0 into 0.
        draws.push({ img, x: x + 0, y: y + 0, alpha: ctx.globalAlpha });
      },
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, draws };
  }
  const from = { name: 'from' } as unknown as CanvasImageSource;
  const to = { name: 'to' } as unknown as CanvasImageSource;

  it('moves both slides for a push', () => {
    const { ctx, draws } = recorder();
    drawTransition(ctx, from, to, { ...compileTransition({ type: 'push', option: 'left' }), easing: 'linear' }, 0.25, 100, 50);
    expect(draws).toEqual([
      { img: from, x: -25, y: 0, alpha: 1 },
      { img: to, x: 75, y: 0, alpha: 1 },
    ]);
  });

  it('cross-fades transitions it has no drawing for, and comes in from black on the first slide', () => {
    const { ctx, draws } = recorder();
    drawTransition(ctx, null, to, { ...compileTransition({ type: 'zoom' }), easing: 'linear' }, 0.5, 100, 50);
    expect(draws).toEqual([{ img: to, x: 0, y: 0, alpha: 0.5 }]);
  });

  it('fades through black', () => {
    const { ctx, draws } = recorder();
    drawTransition(ctx, from, to, compileTransition({ type: 'fade', option: 'black' }), 0.25, 100, 50);
    expect(draws).toEqual([{ img: from, x: 0, y: 0, alpha: 0.5 }]);
  });
});
