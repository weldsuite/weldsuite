import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsMetricResult } from '@weldsuite/app-api-client/schemas/analytics';
import { en } from '@weldsuite/i18n/locales/en';
import { I18nProvider } from '@weldsuite/i18n/provider';

const m = vi.hoisted(() => ({ post: vi.fn(), apps: [] as { app: string; apiPrefix: string }[], loading: false, chart: vi.fn() }));

vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: () => Promise.resolve({ post: m.post }) }) }));
vi.mock('../hooks/use-insight-apps', () => ({ useInsightApps: () => ({ apps: m.apps, isLoading: m.loading }) }));
vi.mock('@/lib/weldbooks/workspace-format', () => ({ useWorkspaceFormat: () => undefined }));
// What is handed to the drawing is checked here; the drawing itself has tests of its own.
vi.mock('@/app/weldflow/analytics/_components/analytics-chart', () => ({
  AnalyticsChartView: (props: { points: unknown[] }) => {
    m.chart(props);
    return <p>a chart of {props.points.length}</p>;
  },
}));

import { metricLabel } from '@/components/analytics/analytics-labels';
import { InsightChartView } from './insight-chart-view';

type Chart = Parameters<typeof InsightChartView>[0]['chart'];
const CHART: Chart = {
  chartType: 'bar-mixed',
  entity: 'weldcrm',
  metric: 'crm.new_leads',
  timeRange: 'last_30_days',
  groupBy: 'owner',
  sortOrder: 'desc',
  limit: 10,
  compareWith: null,
  color: '#3b82f6',
  smoothCurve: true,
  fillArea: true,
  showDataLabels: false,
  showLegend: true,
};
const count = (value: number) => ({ kind: 'count' as const, value });
const RESULT: AnalyticsMetricResult = { id: 'crm.new_leads', value: count(12), previous: null, change: null, series: null, breakdown: null, error: null };
const rows = (...values: number[]): AnalyticsMetricResult['breakdown'] => ({
  metric: 'crm.new_leads',
  dimension: 'owner',
  rows: values.map((value, i) => ({ key: `usr_${i}`, label: `Person ${i}`, value: count(value), previous: null })),
  other: null,
});

const answers = (result: Partial<AnalyticsMetricResult>) =>
  m.post.mockResolvedValue({
    data: {
      app: 'weldcrm',
      asOf: '2026-12-29T10:00:00Z',
      range: { key: 'last_30_days', from: '2026-11-30', to: '2026-12-29', timeZone: 'UTC', bucket: 'week', previous: null, limited: false },
      metrics: [
        { id: 'crm.new_leads', app: 'weldcrm', labelKey: 'crm.newLeads', description: '', kind: 'count', polarity: 'higher_is_better', buckets: ['week'], dimensions: ['owner'], filters: [], compare: true, source: 'live', headline: true },
      ],
      results: [{ ...RESULT, ...result }],
    },
  });

const show = (chart: Partial<Chart> = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <I18nProvider initialLanguage="en">
        <InsightChartView chart={{ ...CHART, ...chart }} />
      </I18nProvider>
    </QueryClientProvider>,
  );
const drawn = () => m.chart.mock.lastCall![0];
const noAccess = en.weldinsights.chart.noAccess.replace('{app}', 'WeldCRM');

describe('InsightChartView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.apps = [{ app: 'weldcrm', apiPrefix: '/api/crm-analytics' }];
    m.loading = false;
  });

  it('asks the app that owns the metric, and draws its rows from high to low', async () => {
    answers({ breakdown: rows(3, 9) });
    show();
    expect(await screen.findByText('a chart of 2')).toBeInTheDocument();
    expect(m.post).toHaveBeenCalledWith('/crm-analytics/metrics', {
      range: 'last_30_days',
      compare: false,
      metrics: [{ id: 'crm.new_leads', groupBy: 'owner', limit: 10 }],
    });
    expect(drawn()).toMatchObject({ chartType: 'bar-mixed', valueLabel: metricLabel(en.analytics.metrics, 'crm.newLeads', 'no label'), previousLabel: undefined, color: '#3b82f6' });
    expect(drawn().points.map(({ value }: { value: number }) => value)).toEqual([9, 3]);
    expect(drawn().formatValue(1234)).toBe('1,234');
    expect(drawn().formatTick(1234)).toMatch(/1\.2K|1,234/);
    expect(drawn().formatTick('Person 1')).toBe('Person 1');
  });

  it('shows a number with its change, and its course over time under it', async () => {
    const points = [{ start: '2026-12-07', value: count(4) }, { start: '2026-12-14', value: count(8) }];
    answers({
      change: { direction: 'up', percent: 50, good: true },
      series: { metric: 'crm.new_leads', bucket: 'week', points, previous: [{ start: '2026-11-07', value: count(2) }, { start: '2026-11-14', value: count(6) }] },
    });
    show({ chartType: 'number', groupBy: 'week', compareWith: 'previous_period' });
    expect(await screen.findByText('12')).toBeInTheDocument();
    expect(screen.getAllByText(/50/).length).toBeGreaterThan(0);
    expect(drawn()).toMatchObject({ chartType: 'area-chart', previousLabel: en.analytics.previousPeriod, fillArea: true });
  });

  it('is only the number when it has no course over time', async () => {
    answers({});
    show({ chartType: 'number', groupBy: 'none' });
    expect(await screen.findByText('12')).toBeInTheDocument();
    expect(m.chart).not.toHaveBeenCalled();
  });

  it('draws a line without a fill', async () => {
    answers({ series: { metric: 'crm.new_leads', bucket: 'week', points: [{ start: '2026-12-07', value: count(4) }], previous: null } });
    show({ chartType: 'line-chart', groupBy: 'week' });
    expect(await screen.findByText('a chart of 1')).toBeInTheDocument();
    expect(drawn()).toMatchObject({ chartType: 'area-chart', fillArea: false });
  });

  it('says when there is nothing in the period', async () => {
    answers({ breakdown: rows() });
    show();
    expect(await screen.findByText(en.analytics.noRows)).toBeInTheDocument();
  });

  it('tells who may not see the app’s numbers which app it is', async () => {
    m.apps = [];
    const { unmount } = show();
    expect(screen.getByText(noAccess)).toBeInTheDocument();
    expect(m.post).not.toHaveBeenCalled();
    unmount();

    m.apps = [{ app: 'weldcrm', apiPrefix: '/api/crm-analytics' }];
    answers({ error: { code: 'FORBIDDEN', message: 'no' } });
    show();
    expect(await screen.findByText(noAccess)).toBeInTheDocument();
  });

  it('waits for the apps before it says anything', () => {
    [m.apps, m.loading] = [[], true];
    show();
    expect(screen.queryByText(noAccess)).not.toBeInTheDocument();
  });

  it('can be asked again after an error', async () => {
    m.post.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByRole('alert')).toHaveTextContent(en.projects.analyticsReports.chartsLoadFailed);
    answers({ breakdown: rows(3) });
    await userEvent.click(screen.getByRole('button', { name: en.projects.analyticsReports.retry }));
    await waitFor(() => expect(screen.getByText('a chart of 1')).toBeInTheDocument());
  });
});
