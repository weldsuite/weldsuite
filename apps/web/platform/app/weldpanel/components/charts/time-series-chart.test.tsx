/**
 * Draws with the real Recharts: the library's tooltip and legend only appear
 * when the library and this app use the same copy of it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TimeSeriesChart } from './time-series-chart';

const box = (height: number) => new DOMRect(0, 0, 600, height);

beforeEach(() => {
  // jsdom has no layout, and a chart without a size draws nothing.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return box(this.classList.contains('recharts-legend-wrapper') ? 24 : 300);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300);
});
afterEach(() => vi.restoreAllMocks());

const data = [
  { label: 'Oct 1', web: 1200, ios: 7 },
  { label: 'Oct 2', web: 1300, ios: 6 },
];
const series = [
  { key: 'web', label: 'Web' },
  { key: 'ios', label: 'iOS' },
];

describe('TimeSeriesChart', () => {
  it('names the series in a legend, in the order they are given', () => {
    const { container } = render(<TimeSeriesChart data={data} series={series} locale="en" />);
    expect(container.querySelector('.recharts-legend-wrapper')?.textContent).toBe('WebiOS');
  });

  it('shows the figures of the hovered point with the name of their series', async () => {
    const { container } = render(<TimeSeriesChart data={data} series={series} locale="en" />);
    fireEvent.mouseMove(container.querySelector('.recharts-wrapper')!, { clientX: 580, clientY: 100 });
    const value = await screen.findByText('1,300');
    expect(value.parentElement).toHaveTextContent('Web1,300');
    expect(screen.getByText('6').parentElement).toHaveTextContent('iOS6');
  });
});
