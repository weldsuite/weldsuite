import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { AnalyticsChartView } from './analytics-chart';

const points = [
  { label: 'Mon', value: 3 },
  { label: 'Tue', value: 5 },
];
let resize: Array<() => void> = [];
let disconnected = 0;
let size = { width: 400, height: 300 };

beforeEach(() => {
  [resize, disconnected, size] = [[], 0, { width: 400, height: 300 }];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize.push(() => callback([{ contentRect: size } as ResizeObserverEntry], this as unknown as ResizeObserver));
      }
      observe() { /* the test calls the callback */ }
      disconnect() { disconnected++; }
    },
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => size as DOMRect);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const draw = (chartType: string, props: Partial<Parameters<typeof AnalyticsChartView>[0]> = {}) =>
  render(<AnalyticsChartView points={points} chartType={chartType} color="#2563eb" animated={false} {...props} />);

describe('AnalyticsChartView', () => {
  it.each([
    ['area-chart', '.recharts-area-curve'],
    ['bar-chart', '.recharts-bar-rectangle'],
    ['bar-mixed', '.recharts-bar-rectangle'],
    ['pie-chart', '.recharts-pie-sector'],
    ['pie-donut', '.recharts-pie-sector'],
    ['radar-chart', '.recharts-radar-polygon'],
    ['radial-chart', '.recharts-radial-bar-sector'],
    ['something-else', '.recharts-bar-rectangle'],
  ])('draws %s', (chartType, shape) => {
    const { container } = draw(chartType, { showLegend: true, showDataLabels: true });
    expect(container.querySelector(`svg ${shape}`)).toBeInTheDocument();
  });

  it('draws the new size in the same frame', () => {
    const { container } = draw('bar-chart');
    const width = () => container.querySelector('svg.recharts-surface')?.getAttribute('width');
    expect(width()).toBe('400');
    size = { width: 620, height: 300 };
    act(() => resize.forEach((callback) => callback()));
    expect(width()).toBe('620');
  });

  it('stops watching its size when it is gone', () => {
    const { unmount } = draw('area-chart');
    unmount();
    expect(disconnected).toBe(resize.length);
  });
});
