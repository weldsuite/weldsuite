import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { AnalyticsOverview } from '@weldsuite/app-api-client/schemas/analytics';

const router = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => router.search,
  useNavigate: () => router.navigate,
}));

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
// WeldInsightsLink reads the app catalog; the answers below are the overview's.
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  isListedInStore: () => true,
  useAvailableApps: () => ({ data: [] }),
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: () => Promise.resolve(api) }),
}));

import { AnalyticsOverviewPage, isOverviewEmpty } from './analytics-overview-page';

const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`;

function fixture(overrides: Partial<AnalyticsOverview> = {}): AnalyticsOverview {
  return {
    app: 'weldcrm',
    asOf: '2026-12-18T14:32:00Z',
    range: {
      key: 'last_30_days',
      from: '2026-11-19',
      to: '2026-12-18',
      timeZone: 'Europe/Amsterdam',
      bucket: 'day',
      previous: { from: '2026-10-20', to: '2026-11-18' },
      limited: false,
    },
    metrics: [
      { id: 'crm.new_leads', app: 'weldcrm', labelKey: 'crm.newLeads', description: 'New leads', kind: 'count', polarity: 'higher_is_better', buckets: ['day'], dimensions: ['source'], filters: [], compare: true, source: 'live', headline: true },
      { id: 'crm.won_value', app: 'weldcrm', labelKey: 'crm.wonValue', description: 'Won value', kind: 'money', polarity: 'higher_is_better', buckets: ['day'], dimensions: [], filters: [], compare: true, source: 'live', headline: true },
      { id: 'crm.win_rate', app: 'weldcrm', labelKey: 'crm.winRate', description: 'Win rate', kind: 'ratio', polarity: 'higher_is_better', buckets: [], dimensions: [], filters: [], compare: true, source: 'live', headline: false },
      { id: 'crm.sales_cycle', app: 'weldcrm', labelKey: 'crm.salesCycle', description: 'Sales cycle', kind: 'duration', polarity: 'lower_is_better', buckets: [], dimensions: [], filters: [], compare: true, source: 'live', headline: false },
    ],
    kpis: [
      { metric: 'crm.new_leads', value: { kind: 'count', value: 1284 }, previous: { kind: 'count', value: 1141 }, change: { direction: 'up', percent: 12.5, good: true } },
      {
        metric: 'crm.won_value',
        value: { kind: 'money', totals: [{ currency: 'EUR', minor: 482000 }, { currency: 'USD', minor: 60000 }] },
        previous: null,
        change: { direction: 'down', percent: -3.1, good: false },
      },
      { metric: 'crm.win_rate', value: { kind: 'ratio', numerator: 49, denominator: 200, value: 0.245 }, previous: null, change: { direction: 'flat', percent: 0, good: null } },
      { metric: 'crm.sales_cycle', value: { kind: 'duration', medianSeconds: 9 * 86_400 + 4 * 3_600, averageSeconds: 10 * 86_400, count: 30 }, previous: null, change: null },
    ],
    series: [
      {
        metric: 'crm.new_leads',
        bucket: 'day',
        points: [1, 2, 3].map((n) => ({ start: day(n), value: { kind: 'count' as const, value: n * 10 } })),
        previous: [1, 2, 3].map((n) => ({ start: `2026-11-0${n}`, value: { kind: 'count' as const, value: n * 8 } })),
      },
    ],
    breakdowns: [
      {
        metric: 'crm.new_leads',
        dimension: 'source',
        rows: [
          { key: 'web', label: 'Website', value: { kind: 'count', value: 480 }, previous: null },
          { key: 'ref', label: 'Referral', value: { kind: 'count', value: 310 }, previous: null },
          { key: 'none', label: 'No source', value: { kind: 'count', value: 20 }, previous: null },
        ],
        other: { kind: 'count', value: 40 },
      },
    ],
    ...overrides,
  };
}

function renderPage(props: Partial<Parameters<typeof AnalyticsOverviewPage>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <AnalyticsOverviewPage app="weldcrm" apiPrefix="/api/crm-analytics" {...props} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  router.search = {};
  router.navigate.mockReset();
  api.get.mockReset();
  api.post.mockReset();
});
afterEach(cleanup);

describe('AnalyticsOverviewPage', () => {
  it('asks the app route for the last 30 days, compared, and draws KPIs, the series and the breakdown', async () => {
    api.get.mockResolvedValue({ data: fixture() });
    renderPage();

    expect(await screen.findByText('1,284')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/crm-analytics/overview?range=last_30_days&compare=true');

    // KPI values by kind: count, money (largest currency big, the rest in the hint), ratio, duration.
    expect(screen.getByText('€4,820.00')).toBeTruthy();
    expect(screen.getByText('$600.00')).toBeTruthy();
    expect(screen.getByText('24.5%')).toBeTruthy();
    expect(screen.getByText('9d 4h')).toBeTruthy();
    // The change against the previous period, for screen readers and as a visible suffix.
    expect(screen.getByText('up 12.5% compared with the previous period')).toBeTruthy();
    expect(screen.getAllByText('vs previous period').length).toBeGreaterThan(0);
    // Each metric's label from t.analytics.metrics, by its catalogue labelKey.
    expect(screen.getAllByText('New leads').length).toBeGreaterThan(0);
    expect(screen.getByText('Won value')).toBeTruthy();

    // The series: its numbers as a table for screen readers.
    const table = screen.getByRole('table');
    expect(within(table).getByText('Dec 2')).toBeTruthy();
    expect(within(table).getByText('20')).toBeTruthy();

    // The breakdown as a list, "Other" for what was left out, "Not set" for the records without a source.
    const list = screen.getByRole('list', { name: 'New leads by source' });
    expect(within(list).getByText('Website')).toBeTruthy();
    expect(within(list).getByText('480')).toBeTruthy();
    expect(within(list).getByText('Other')).toBeTruthy();
    expect(within(list).getByText('Not set')).toBeTruthy();
    expect(within(list).queryByText('No source')).toBeNull();

    // The range and the zone the days follow, and the "as of" stamp.
    expect(screen.getByText(/Nov 19 – Dec 18, 2026, compared with Oct 20 – Nov 18, 2026 \(Europe\/Amsterdam time\)/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeTruthy();
  });

  it('reads the range and the comparison from the address', async () => {
    router.search = { range: '2026-11-03..2026-12-18', compare: false };
    api.get.mockResolvedValue({ data: fixture({ range: { ...fixture().range, key: 'custom', previous: null } }) });
    renderPage();
    await screen.findByText('1,284');
    expect(api.get).toHaveBeenCalledWith('/crm-analytics/overview?range=2026-11-03..2026-12-18&compare=false');
    // No comparison: no change under the tiles.
    expect(screen.queryByText('up 12.5% compared with the previous period')).toBeNull();
    expect(screen.getByRole('switch', { name: 'Compare with previous period' }).getAttribute('aria-checked')).toBe('false');
  });

  it('writes a picked preset into the address', async () => {
    api.get.mockResolvedValue({ data: fixture() });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('1,284');
    await user.click(screen.getByRole('button', { name: /Date range/ }));
    await user.click(screen.getByRole('button', { name: 'Last 7 days' }));
    const call = router.navigate.mock.calls.at(-1)?.[0] as { search: (prev: Record<string, unknown>) => Record<string, unknown> };
    expect(call.search({})).toEqual({ range: 'last_7_days' });
  });

  it('shows the notice when the plan cut the range', async () => {
    api.get.mockResolvedValue({ data: fixture({ range: { ...fixture().range, limited: true } }) });
    renderPage();
    expect(await screen.findByText('Your plan keeps a limited history, so these numbers start on Nov 19, 2026.')).toBeTruthy();
  });

  it('shows an empty state when there is nothing in the range', async () => {
    const quiet = fixture();
    api.get.mockResolvedValue({
      data: fixture({
        kpis: quiet.kpis.map((kpi) => ({ ...kpi, value: { kind: 'count' as const, value: 0 }, change: null })),
        series: [],
        breakdowns: [],
      }),
    });
    renderPage();
    expect(await screen.findByText('No numbers in this range')).toBeTruthy();
  });

  it('shows an error with a retry when the answer does not come', async () => {
    api.get.mockRejectedValueOnce(new Error('boom'));
    api.get.mockResolvedValueOnce({ data: fixture() });
    const user = userEvent.setup();
    renderPage();
    expect(await screen.findByText('The analytics could not be loaded.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByText('1,284')).toBeTruthy());
  });

  it('lets an app draw a series or a breakdown itself', async () => {
    api.get.mockResolvedValue({ data: fixture() });
    renderPage({
      renderSeries: (series) => <p>custom series {series.points.length}</p>,
      renderBreakdown: () => undefined,
    });
    expect(await screen.findByText('custom series 3')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'New leads by source' })).toBeTruthy();
  });

  it('shows a metric nobody wrote a label for by its id', async () => {
    const base = fixture();
    api.get.mockResolvedValue({
      data: fixture({
        metrics: base.metrics.map((metric) =>
          metric.id === 'crm.new_leads' ? { ...metric, labelKey: 'crm.notWrittenYet' } : metric,
        ),
      }),
    });
    renderPage();
    expect((await screen.findAllByText('crm.new_leads')).length).toBeGreaterThan(0);
  });
});

describe('isOverviewEmpty', () => {
  it('is false as soon as one number is not zero', () => {
    expect(isOverviewEmpty(fixture())).toBe(false);
  });
});
