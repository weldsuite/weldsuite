import { render, screen } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { AnalyticsChart } from '@/hooks/queries/use-helpdesk-queries';
import { ChartContainer } from '@weldsuite/ui/components/chart';
import { renderChart } from './report-view-client';

// jsdom has no layout, so the charts get a size here.
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 300));
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const points = [
  { label: 'Urgent', value: 12 },
  { label: 'Normal', value: 1400 },
];

const show = (chartType: string, data = points) =>
  render(
    <ChartContainer config={{ value: { label: 'Tickets', color: '#3b82f6' } }}>
      {renderChart({ chartType, color: '#3b82f6', smoothCurve: true, fillArea: true } as AnalyticsChart, data)}
    </ChartContainer>,
  );

describe('renderChart', () => {
  it.each(['pie-label', 'pie-donut', 'radial-simple'])('names every part of a %s, each with its own colour', (type) => {
    const { container } = show(type);
    const parts = [...container.querySelectorAll('li')];
    expect(parts.map((part) => part.textContent)).toEqual(['Urgent12', 'Normal1,400']);
    const colours = parts.map((part) => part.querySelector('span')?.style.backgroundColor);
    expect(new Set(colours).size).toBe(2);
  });

  it.each(['area-chart', 'area-linear', 'area-stacked', 'bar-multiple', 'bar-stacked', 'bar-negative', 'unknown'])(
    'has a scale beside a %s',
    (type) => {
      const { container } = show(type);
      expect(container.querySelector('.recharts-yAxis, .yAxis')).not.toBeNull();
      expect(screen.getAllByText('1,400').length).toBeGreaterThan(0);
    },
  );

  it('writes the value beside every bar of a horizontal chart', async () => {
    show('bar-mixed');
    // The values come when the bars have finished growing.
    expect(await screen.findByText('1,400', {}, { timeout: 4000 })).toBeInTheDocument();
  });
});
