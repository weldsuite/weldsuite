import { describe, expect, it } from 'vitest';
import { fractionIn, formatElapsed, rendererLabels, windowFeatures } from './present-helpers';
import { presenterPath, slideshowPath } from './open-windows';

describe('present helpers', () => {
  it('formats elapsed time', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(65.9)).toBe('1:05');
    expect(formatElapsed(3725)).toBe('1:02:05');
    expect(formatElapsed(-4)).toBe('0:00');
  });

  it('turns a pointer into fractions of the slide and clamps it', () => {
    const box = { left: 100, top: 50, width: 400, height: 200 };
    expect(fractionIn(box, 300, 150)).toEqual({ x: 0.5, y: 0.5 });
    expect(fractionIn(box, 0, 1000)).toEqual({ x: 0, y: 1 });
    expect(fractionIn({ ...box, width: 0 }, 1, 1)).toBeNull();
  });

  it('places the slideshow window on a screen when one is known', () => {
    expect(windowFeatures()).toContain('width=1280');
    expect(windowFeatures({ left: 1920.4, top: 0, width: 1920, height: 1080 })).toBe('popup=yes,left=1920,top=0,width=1920,height=1080');
  });

  it('builds the window paths', () => {
    expect(slideshowPath('p 1')).toBe('/weldslides/p%201/present');
    expect(slideshowPath('p', { show: 'sh', slide: 's', fullscreen: true })).toBe('/weldslides/p/present?show=sh&slide=s&fs=1');
    expect(presenterPath('p', { show: 'sh' })).toBe('/weldslides/p/presenter?show=sh');
  });

  it('builds the renderer labels from the translations', () => {
    const format = (template: string, values: Record<string, unknown>) => template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k]));
    const { poll } = rendererLabels(
      { poll: { responses: '{count} responses', responsesOne: '1 response', average: 'Avg {value}', empty: 'None' }, media: { play: 'Play', pause: 'Pause', frame: 'Video' } },
      format,
    );
    expect(poll.responses?.(1)).toBe('1 response');
    expect(poll.responses?.(3)).toBe('3 responses');
    expect(poll.average?.(3.456)).toBe('Avg 3.5');
  });
});
