import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { FlowReport } from '@weldsuite/app-api-client/schemas/flow-agile';
import type { ScatterChartProps } from '@weldsuite/ui/components/scatter-chart';
import type { StackedAreaChartProps } from '@weldsuite/ui/components/stacked-area-chart';

const state = vi.hoisted(() => ({
  range: 'last_30_days',
  delivery: { usesSprints: false, usesItemTypes: true, available: true, isLoading: false },
  report: { isError: false, data: undefined as unknown, refetch: vi.fn() },
  asked: vi.fn(),
}));

vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useParams: () => ({ projectId: 'p1' }),
  usePathname: () => '/weldflow/project/p1/analytics/flow',
}));
vi.mock('@/components/analytics/use-analytics-range-state', () => ({
  useAnalyticsRangeState: () => ({ range: state.range, setRange: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-flow-agile-queries', () => ({
  useProjectDelivery: () => state.delivery,
  useFlowReport: (...args: unknown[]) => {
    state.asked(...args);
    return state.report;
  },
}));
vi.mock('@weldsuite/ui/components/scatter-chart', () => ({
  ScatterChart: ({ points, guides, formatX, formatY }: ScatterChartProps) => (
    <div data-testid="cycle">
      {points.map((point) => `${point.label}: ${formatX?.(point.x)}, ${formatY?.(point.y)}`).join('; ')}
      {` guides ${guides?.map((guide) => guide.value).join(',')}`}
    </div>
  ),
}));
vi.mock('@weldsuite/ui/components/stacked-area-chart', () => ({
  StackedAreaChart: ({ periods, series }: StackedAreaChartProps) => (
    <div data-testid="flow">{`${periods.length} days: ${series.map((band) => band.label).join(',')}`}</div>
  ),
}));

import FlowReportPage from './page';

const report: FlowReport = {
  from: '2026-12-01',
  to: '2026-12-02',
  cycleTime: {
    summary: { count: 1, average: 1.5, p50: 1.5, p85: 1.5 },
    withoutStart: 2,
    items: [
      { id: 't1', number: 12, title: 'Fix login', type: 'bug', startedAt: '2026-12-01T00:00:00.000Z', completedAt: '2026-12-02T12:00:00.000Z', days: 1.5 },
    ],
  },
  cumulativeFlow: {
    stages: [
      { id: 's1', name: 'Doing', color: null, status: 'in_progress' },
      { id: 's2', name: 'Done', color: null, status: 'done' },
    ],
    days: [
      { date: '2026-12-01', counts: [4, 0] },
      { date: '2026-12-02', counts: [3, 1] },
    ],
  },
};

const show = () =>
  render(
    <I18nProvider initialLanguage="en">
      <FlowReportPage />
    </I18nProvider>,
  );

beforeEach(() => {
  state.range = 'last_30_days';
  state.delivery = { usesSprints: false, usesItemTypes: true, available: true, isLoading: false };
  state.report = { isError: false, data: report, refetch: vi.fn() };
  state.asked.mockReset();
});

describe('FlowReportPage', () => {
  it('shows the figures and both charts', () => {
    show();
    expect(screen.getAllByText('1.5 days')).toHaveLength(2);
    expect(screen.getByText('2 never were in progress')).toBeInTheDocument();
    expect(screen.getByText('Half within 1.5 days')).toBeInTheDocument();
    expect(screen.getByTestId('cycle')).toHaveTextContent('#12 Fix login: Dec 2, 2026, 1.5 days guides 1.5,1.5');
    expect(screen.getByTestId('flow')).toHaveTextContent('2 days: Done,Doing');
  });

  it('says when nothing has a cycle time or the project has no items', () => {
    state.report.data = {
      ...report,
      cycleTime: { summary: { count: 0, average: null, p50: null, p85: null }, withoutStart: 0, items: [] },
      cumulativeFlow: { ...report.cumulativeFlow, days: [{ date: '2026-12-01', counts: [0, 0] }] },
    } satisfies FlowReport;
    show();
    expect(screen.getByText('No item went from in progress to done in this period.')).toBeInTheDocument();
    expect(screen.getByText('This project has no items yet.')).toBeInTheDocument();
    expect(screen.getAllByText('–')).toHaveLength(2);
  });

  it('asks for the days of the range, but not for more than a year', () => {
    state.range = '2026-12-01..2026-12-02';
    const { unmount } = show();
    expect(state.asked).toHaveBeenLastCalledWith('p1', expect.objectContaining({ from: '2026-12-01', to: '2026-12-02' }), true);
    unmount();
    state.range = '2024-01-01..2026-12-02';
    show();
    expect(state.asked).toHaveBeenLastCalledWith('p1', expect.anything(), false);
    expect(screen.getByText('Pick a period of at most 366 days.')).toBeInTheDocument();
  });

  it('offers a retry when the report fails to load', async () => {
    const user = userEvent.setup();
    state.report = { isError: true, data: undefined, refetch: vi.fn() };
    show();
    expect(screen.getByRole('alert')).toHaveTextContent('The flow report couldn’t be loaded.');
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(state.report.refetch).toHaveBeenCalled();
  });

  it('says so on an edition without agile delivery', () => {
    state.delivery = { ...state.delivery, available: false };
    show();
    expect(screen.getByText('The flow report isn’t available on this edition.')).toBeInTheDocument();
  });
});
