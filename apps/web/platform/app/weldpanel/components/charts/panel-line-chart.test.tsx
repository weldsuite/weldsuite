/**
 * `PanelLineChart` draws with the library's `ComparisonChart`, which is built
 * from the library's own copy of Recharts. A `ReferenceLine` from this app's
 * copy, passed in as a child, draws nothing there; so thresholds and
 * annotation markers go in as data the library chart draws itself.
 */
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { ComparisonChartProps } from '@weldsuite/ui/components/comparison-chart';
import type { ChartAnnotationsApi } from './chart-annotations';
import { PanelLineChart } from './panel-line-chart';

const BUCKET = '2026-11-01T00:00:00.000Z';

const state = vi.hoisted(() => ({ props: undefined as ComparisonChartProps | undefined }));

vi.mock('@weldsuite/ui/components/comparison-chart', () => ({
  ComparisonChart: (props: ComparisonChartProps) => {
    state.props = props;
    return null;
  },
}));

// A project with one annotation on the chart's only day.
vi.mock('./chart-annotations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./chart-annotations')>();
  const api: ChartAnnotationsApi = { marks: [{ label: '2026-11-01T00:00:00.000Z', annotations: [] }], setHovered: () => undefined };
  return { ...actual, ChartAnnotations: ({ children }: { children: (api: ChartAnnotationsApi) => ReactNode }) => <>{children(api)}</> };
});

describe('PanelLineChart', () => {
  it('hands its thresholds and annotation markers to the library chart as data, not as Recharts layers', () => {
    render(
      <PanelLineChart
        points={[{ label: 'Nov 1', bucket: BUCKET, value: 3 }]}
        label="LCP"
        compareLabel="Previous period"
        formatValue={String}
        formatAxisValue={String}
        referenceLines={[{ key: 'good', y: 2500, stroke: 'var(--color-emerald-500)', label: 'Good' }]}
      />,
    );
    expect(state.props).not.toHaveProperty('children');
    expect(state.props?.referenceLines?.map((line) => line.key)).toEqual(['good', `mark:${BUCKET}`]);
    expect(state.props?.referenceLines?.[1]).toMatchObject({ x: BUCKET, strokeDasharray: '3 3' });
  });
});
