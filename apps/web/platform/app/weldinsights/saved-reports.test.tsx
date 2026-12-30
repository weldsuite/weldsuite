/** The saved reports from the list to the builder, against a small `/api/insights` that keeps what is saved. */

import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import type { AnalyticsMetric, AnalyticsMetricsRequest } from '@weldsuite/app-api-client/schemas/analytics';
import type { InsightChart, InsightReport } from '@weldsuite/app-api-client/schemas/insights';
import { en } from '@weldsuite/i18n/locales/en';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { PermissionProvider } from '@weldsuite/permissions/react';

// Whole pages, clicked through: more than the default five seconds on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const m = vi.hoisted(() => ({
  push: vi.fn(),
  params: {} as Record<string, string>,
  search: '',
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('@tanstack/react-router', () => ({ useSearch: () => ({}), useNavigate: () => vi.fn() }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  usePathname: () => '/weldinsights',
  useRouter: () => ({ push: m.push }),
  useParams: () => m.params,
  useSearchParams: () => new URLSearchParams(m.search),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: () => Promise.resolve(m.api) }) }));
vi.mock('@/hooks/use-installed-apps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-installed-apps')>()),
  useInstalledApps: () => ({
    isLoading: false,
    data: ['weldcrm', 'weldmail'].map((appCode) => ({ id: appCode, appCode, name: appCode, status: 'active' })),
  }),
}));

import { metricLabel } from '@/components/analytics/analytics-labels';
import { BreadcrumbProvider } from '@/contexts/breadcrumb-context';
import InsightBuilderPage from './builder/page';
import InsightReportsPage from './page';
import InsightReportPage from './reports/page';

const tr = en.projects.analyticsReports;
const tb = en.projects.analyticsBuilder;
const ti = en.weldinsights.builder;
const labels = en.weldinsights.reports;
const names = {
  newLeads: metricLabel(en.analytics.metrics, 'crm.newLeads', 'no label'),
  winRate: metricLabel(en.analytics.metrics, 'crm.winRate', 'no label'),
};

const metric = (id: string, labelKey: string, more: Partial<AnalyticsMetric> = {}): AnalyticsMetric => ({
  id,
  app: id.startsWith('crm') ? 'weldcrm' : 'weldmail',
  labelKey,
  description: id,
  kind: 'count',
  polarity: 'higher_is_better',
  buckets: ['day', 'week', 'month'],
  dimensions: ['owner', 'source'],
  filters: [],
  compare: true,
  source: 'live',
  headline: false,
  ...more,
});
const METRICS = [
  { app: 'weldmail', metrics: [metric('mail.sent', 'mail.sent')] },
  {
    app: 'weldcrm',
    metrics: [
      metric('crm.new_leads', 'crm.newLeads'),
      metric('crm.win_rate', 'crm.winRate', { kind: 'ratio', dimensions: [], compare: false }),
    ],
  },
];

let reports: InsightReport[];
let charts: InsightChart[];

const report = (id: string, title: string, more: Partial<InsightReport> = {}): InsightReport => ({
  id,
  title,
  description: null,
  chartCount: 0,
  createdById: 'usr_1',
  canEdit: true,
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-20T09:00:00Z',
  ...more,
});
const chart = (id: string, title: string, more: Partial<InsightChart> = {}): InsightChart => ({
  id,
  reportId: 'rpt_1',
  title,
  description: null,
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
  layout: null,
  ...more,
});

function serve() {
  m.api.get.mockImplementation(async (path: string) => {
    if (path === '/insights/metrics') return { data: METRICS };
    if (path === '/insights/reports') return { data: reports };
    const found = reports.find(({ id }) => path === `/insights/reports/${id}`);
    if (!found) throw new ApiError('Report not found', 404);
    return { data: { report: found, charts } };
  });
  m.api.post.mockImplementation(async (path: string, body: AnalyticsMetricsRequest) => {
    if (!path.endsWith('-analytics/metrics')) return { data: { id: path.includes('/charts') ? 'cht_new' : 'rpt_new' } };
    const asked = body.metrics![0]!;
    return {
      data: {
        app: 'weldcrm',
        asOf: '2026-12-29T10:00:00Z',
        range: { key: 'last_30_days', from: '2026-11-30', to: '2026-12-29', timeZone: 'UTC', bucket: 'day', previous: null, limited: false },
        metrics: METRICS.flatMap((app) => app.metrics).filter(({ id }) => id === asked.id),
        results: [
          {
            id: asked.id,
            value: { kind: 'count', value: 12 },
            previous: null,
            change: null,
            series: null,
            breakdown: { metric: asked.id, dimension: 'owner', rows: [{ key: 'usr_1', label: 'Sam', value: { kind: 'count', value: 12 }, previous: null }], other: null },
            error: null,
          },
        ],
      },
    };
  });
  m.api.put.mockResolvedValue({ data: { id: 'rpt_1' } });
  m.api.patch.mockResolvedValue({ data: { updated: 2 } });
  m.api.delete.mockResolvedValue(undefined);
}

const ALL = ['read', 'create', 'update', 'delete'].map((action) => `weldinsights:dashboards:${action}`);
const CRM = ['weldcrm:companies:read', 'weldcrm:analytics:read'];
const MAIL = ['weldmail:messages:read', 'weldmail:analytics:read'];

function open(page: ReactNode, permissions = [...ALL, ...CRM, ...MAIL]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider initialLanguage="en">
        <PermissionProvider permissions={permissions} role="MEMBER" app="weldinsights" enforceApp>
          <BreadcrumbProvider>{page}</BreadcrumbProvider>
        </PermissionProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

const planError = () => new ApiError('Not in your plan', 403, { error: { code: 'PLAN_REQUIRED', message: 'Not in your plan' } });
const user = userEvent.setup({ pointerEventsCheck: 0 });
/** Opens the menu behind a button and picks one of its items. */
async function pick(button: HTMLElement, item: string) {
  await user.click(button);
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
/** Chooses an option of one of the builder's selects. */
async function choose(label: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(await screen.findByRole('option', { name: option }));
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  m.params = { id: 'rpt_1' };
  m.search = '';
  reports = [report('rpt_1', 'Sales this month', { description: 'What we won', chartCount: 2 }), report('rpt_2', 'Someone else’s', { canEdit: false })];
  charts = [chart('cht_1', 'Leads per owner'), chart('cht_2', 'Leads per source', { groupBy: 'source', description: 'Where they come from' })];
  serve();
});

describe('the list of reports', () => {
  it('links every row to its report', async () => {
    open(<InsightReportsPage />);
    expect(await screen.findByRole('link', { name: 'Sales this month' })).toHaveAttribute('href', '/weldinsights/reports/rpt_1');
    expect(screen.getByText('What we won')).toBeInTheDocument();
    expect(screen.getByText(tr.noDescription)).toBeInTheDocument();
  });

  it('makes a report and opens it', async () => {
    open(<InsightReportsPage />);
    await user.click(await screen.findByRole('button', { name: tr.newReport }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('button', { name: tr.createAction })).toBeDisabled();
    await user.type(dialog.getByLabelText(tr.descriptionLabel), 'Every week');
    await user.type(dialog.getByLabelText(tr.titleLabel), 'Leads{Enter}');
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/weldinsights/reports/rpt_new'));
    expect(m.api.post).toHaveBeenCalledWith('/insights/reports', { title: 'Leads', description: 'Every week' });
    expect(toast.success).toHaveBeenCalledWith(tr.reportCreated);
  });

  it('says so when the plan has no reports, and keeps what was typed', async () => {
    m.api.post.mockRejectedValue(planError());
    open(<InsightReportsPage />);
    await user.click(await screen.findByRole('button', { name: tr.newReport }));
    await user.type(screen.getByLabelText(tr.titleLabel), 'Leads{Enter}');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(labels.planRequired));
    expect(screen.getByLabelText(tr.titleLabel)).toHaveValue('Leads');
    expect(m.push).not.toHaveBeenCalled();
  });

  it('renames, copies and deletes a report from its menu', async () => {
    open(<InsightReportsPage />);
    await screen.findByRole('link', { name: 'Sales this month' });
    const menu = () => screen.getAllByRole('button', { name: tr.reportActions })[0]!;

    await pick(menu(), en.projects.actions.edit);
    const title = await screen.findByLabelText(tr.titleLabel);
    expect(title).toHaveValue('Sales this month');
    await user.clear(title);
    await user.type(title, 'Sales');
    await user.click(screen.getByRole('button', { name: tr.saveChanges }));
    await waitFor(() => expect(m.api.put).toHaveBeenCalledWith('/insights/reports/rpt_1', { title: 'Sales', description: 'What we won' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await pick(menu(), en.projects.actions.duplicate);
    await waitFor(() => expect(m.api.post).toHaveBeenCalledWith('/insights/reports/rpt_1/duplicate', {}));

    await pick(menu(), en.projects.actions.delete);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/Sales this month/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: tr.deleteAction }));
    await waitFor(() => expect(m.api.delete).toHaveBeenCalledWith('/insights/reports/rpt_1'));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(tr.reportDeleted));
  });

  it('says why when a change is refused', async () => {
    m.api.put.mockRejectedValue(new ApiError('Only the maker may change this', 403));
    m.api.delete.mockRejectedValue(new Error('offline'));
    m.api.post.mockRejectedValue(new Error('offline'));
    open(<InsightReportsPage />);
    await screen.findByRole('link', { name: 'Sales this month' });
    const menu = () => screen.getAllByRole('button', { name: tr.reportActions, hidden: true })[0]!;

    await pick(menu(), en.projects.actions.duplicate);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tr.reportCreatedFailed));
    await pick(menu(), en.projects.actions.edit);
    await user.click(await screen.findByRole('button', { name: tr.saveChanges }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Only the maker may change this'));
    await user.click(screen.getByRole('button', { name: tr.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await pick(menu(), en.projects.actions.delete);
    await user.click(await screen.findByRole('button', { name: tr.deleteAction }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tr.reportDeleteFailed));
  });

  it('offers no change to a report someone else made', async () => {
    open(<InsightReportsPage />);
    await screen.findByRole('link', { name: 'Someone else’s' });
    await user.click(screen.getAllByRole('button', { name: tr.reportActions })[1]!);
    expect(await screen.findByRole('menuitem', { name: en.projects.actions.edit })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: en.projects.actions.delete })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('menuitem', { name: en.projects.actions.duplicate })).not.toHaveAttribute('aria-disabled');
  });

  it('is read-only for someone who may only read', async () => {
    reports = [];
    open(<InsightReportsPage />, ['weldinsights:dashboards:read', ...CRM]);
    expect(await screen.findByText(tr.noReports)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.newReport })).not.toBeInTheDocument();
  });

  it('can be tried again when it did not load', async () => {
    m.api.get.mockRejectedValue(new Error('offline'));
    open(<InsightReportsPage />);
    expect(await screen.findByText(labels.loadError)).toBeInTheDocument();
    serve();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('link', { name: 'Sales this month' })).toBeInTheDocument();
  });
});

describe('a report', () => {
  const chartMenu = (title: string) => screen.findByRole('button', { name: labels.chartActions.replace('{title}', title) });
  const arrangeMenu = (title: string) => screen.findByRole('button', { name: tr.arrangeChart.replace('{title}', title) });

  it('shows its charts, each with a menu to edit, copy and delete it', async () => {
    open(<InsightReportPage />);
    expect(await screen.findByRole('heading', { name: 'Sales this month' })).toBeInTheDocument();
    expect(screen.getByText('Where they come from')).toBeInTheDocument();

    await user.click(await chartMenu('Leads per owner'));
    expect(await screen.findByRole('menuitem', { name: labels.editChart })).toHaveAttribute('href', '/weldinsights/reports/rpt_1/builder?chart=cht_1');
    await user.click(screen.getByRole('menuitem', { name: tr.duplicateChart }));
    await waitFor(() => expect(m.api.post).toHaveBeenCalledWith('/insights/reports/rpt_1/charts/cht_1/duplicate', {}));
    expect(await screen.findByText(`Leads per owner: ${tr.duplicateChart}`)).toBeInTheDocument();

    await pick(await chartMenu('Leads per source'), tr.deleteChart);
    await user.click(await screen.findByRole('button', { name: tr.deleteAction }));
    await waitFor(() => expect(m.api.delete).toHaveBeenCalledWith('/insights/reports/rpt_1/charts/cht_2'));
  });

  it('is arranged in Edit Layout, and saved in one go', async () => {
    open(<InsightReportPage />);
    await user.click(await screen.findByRole('button', { name: tr.editLayout }));
    expect(screen.getByText(tr.editModeActive)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: tr.saveLayout })).toBeDisabled();

    await pick(await arrangeMenu('Leads per owner'), tr.moveRight);
    await user.click(screen.getByRole('button', { name: tr.saveLayout }));
    await waitFor(() => expect(m.api.patch).toHaveBeenCalled());
    const [path, body] = m.api.patch.mock.calls[0]!;
    expect(path).toBe('/insights/reports/rpt_1/charts/layouts');
    expect(body.layouts.map(({ chartId }: { chartId: string }) => chartId)).toEqual(['cht_2', 'cht_1']);
    expect(await screen.findByRole('button', { name: tr.editLayout })).toBeInTheDocument();
  });

  it('puts the charts back on Cancel', async () => {
    open(<InsightReportPage />);
    await user.click(await screen.findByRole('button', { name: tr.editLayout }));
    const order = () => [...document.querySelectorAll('[data-report-chart]')].map((card) => card.getAttribute('data-report-chart'));
    await pick(await arrangeMenu('Leads per owner'), tr.moveRight);
    expect(order()).toEqual(['cht_2', 'cht_1']);
    await user.click(screen.getByRole('button', { name: tr.cancel }));
    expect(order()).toEqual(['cht_1', 'cht_2']);
    expect(m.api.patch).not.toHaveBeenCalled();
  });

  it('stays in Edit Layout when saving fails, and says so', async () => {
    m.api.patch.mockRejectedValue(new Error('offline'));
    m.api.delete.mockRejectedValue(new Error('offline'));
    open(<InsightReportPage />);
    await user.click(await screen.findByRole('button', { name: tr.editLayout }));
    await pick(await arrangeMenu('Leads per owner'), tr.moveRight);
    await user.click(screen.getByRole('button', { name: tr.saveLayout }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(tr.reportUpdateFailed));
    expect(screen.getByRole('button', { name: tr.saveLayout })).toBeEnabled();

    await pick(await arrangeMenu('Leads per owner'), tr.deleteChart);
    await user.click(await screen.findByRole('button', { name: tr.deleteAction }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
  });

  it('starts empty with a way to add a chart', async () => {
    charts = [];
    open(<InsightReportPage />);
    expect(await screen.findByText(tr.noCharts)).toBeInTheDocument();
    for (const link of screen.getAllByRole('link', { name: tr.addChart })) expect(link).toHaveAttribute('href', '/weldinsights/reports/rpt_1/builder');
    expect(screen.queryByRole('button', { name: tr.editLayout })).not.toBeInTheDocument();
  });

  it('can only be read when someone else made it', async () => {
    m.params = { id: 'rpt_2' };
    open(<InsightReportPage />);
    expect(await screen.findByText('Leads per owner')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: tr.addChart })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tr.editLayout })).not.toBeInTheDocument();
  });

  it('tells a missing report from one that did not load', async () => {
    m.params = { id: 'rpt_9' };
    const { unmount } = open(<InsightReportPage />);
    expect(await screen.findByText(tr.reportNotFound)).toBeInTheDocument();
    unmount();
    m.api.get.mockRejectedValue(new Error('offline'));
    open(<InsightReportPage />);
    expect(await screen.findByText(labels.loadError)).toBeInTheDocument();
  });
});

describe('the chart builder', () => {
  const saved = () => m.api.post.mock.calls.find(([path]) => path === '/insights/reports/rpt_1/charts')?.[1];

  it('names what is missing and goes to the first of it', async () => {
    open(<InsightBuilderPage />);
    await user.click(await screen.findByRole('button', { name: tr.addChart }));
    expect(screen.getByText(tb.titleRequired)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: ti.app })).toHaveAccessibleDescription(ti.appRequired);
    expect(screen.getByLabelText(tb.titleLabel)).toHaveFocus();

    await user.type(screen.getByLabelText(tb.titleLabel), 'New leads');
    await user.click(screen.getByRole('button', { name: tr.addChart }));
    expect(screen.queryByText(tb.titleRequired)).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: ti.app })).toHaveFocus();

    await choose(ti.app, 'WeldCRM');
    await user.click(screen.getByRole('button', { name: tr.addChart }));
    expect(screen.getByRole('combobox', { name: tb.metricLabel })).toHaveAccessibleDescription(tb.metricRequired);
    expect(saved()).toBeUndefined();
  });

  it('makes a chart, named after its metric until it gets a name of its own', async () => {
    open(<InsightBuilderPage />);
    await screen.findByRole('button', { name: tr.addChart });
    await choose(ti.app, 'WeldCRM');
    await choose(tb.metricLabel, names.winRate);
    expect(screen.getByLabelText(tb.titleLabel)).toHaveValue(names.winRate);
    await choose(tb.metricLabel, names.newLeads);
    expect(screen.getByLabelText(tb.titleLabel)).toHaveValue(names.newLeads);

    await pick(screen.getByRole('button', { name: new RegExp(`^${ti.chartType}`) }), ti.chartTypes['bar-mixed']);
    await choose(tb.groupByLabel, 'Owner');
    await choose(tb.sortOrderLabel, tb.sortOrders.ascending);
    await choose(tb.maximumItems, tb.showAll);
    await choose(tb.colorLabel, tb.colors.green);
    await user.type(screen.getByLabelText(tb.descriptionLabel), 'Per person');
    await user.click(screen.getByRole('button', { name: tr.addChart }));

    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/weldinsights/reports/rpt_1'));
    expect(saved()).toMatchObject({
      title: names.newLeads,
      description: 'Per person',
      entity: 'weldcrm',
      metric: 'crm.new_leads',
      chartType: 'bar-mixed',
      groupBy: 'owner',
      sortOrder: 'asc',
      limit: null,
      // Bars don't draw the period before.
      compareWith: null,
    });
  });

  it('only offers what goes with the chart: its types and its settings', async () => {
    open(<InsightBuilderPage />);
    await screen.findByRole('button', { name: tr.addChart });
    await choose(ti.app, 'WeldCRM');
    await choose(tb.metricLabel, names.winRate);
    const types = screen.getByRole('button', { name: new RegExp(`^${ti.chartType}`) });
    await user.click(types);
    // A rate has no parts to slice.
    expect(await screen.findByRole('menuitem', { name: ti.chartTypes['pie-donut'] })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('switch', { name: en.analytics.compare })).not.toBeInTheDocument();

    await choose(tb.metricLabel, names.newLeads);
    expect(screen.getByRole('switch', { name: en.analytics.compare })).toBeInTheDocument();
    await pick(types, ti.chartTypes['pie-donut']);
    expect(screen.queryByRole('combobox', { name: tb.colorLabel })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: tb.showLegend })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: ti.showLabels })).toBeInTheDocument();
  });

  it('saves the switches of a line', async () => {
    open(<InsightBuilderPage />);
    await screen.findByRole('button', { name: tr.addChart });
    await choose(ti.app, 'WeldCRM');
    await choose(tb.metricLabel, names.newLeads);
    await pick(screen.getByRole('button', { name: new RegExp(`^${ti.chartType}`) }), ti.chartTypes['area-chart']);
    for (const name of [en.analytics.compare, tb.smoothLines, tb.fillArea, tb.showDataPoints]) await user.click(screen.getByRole('switch', { name }));
    await choose(tb.periodLabel, en.analytics.ranges.last_90_days);
    await user.click(screen.getByRole('button', { name: tr.addChart }));
    await waitFor(() => expect(saved()).toBeDefined());
    expect(saved()).toMatchObject({ chartType: 'area-chart', compareWith: 'previous_period', smoothCurve: false, fillArea: false, showDataLabels: true, timeRange: 'last_90_days' });
  });

  it('edits a chart with what it was saved with', async () => {
    m.search = 'chart=cht_2';
    charts[1]!.timeRange = '2026-01-01..2026-03-31';
    open(<InsightBuilderPage />);
    const title = await screen.findByLabelText(tb.titleLabel);
    expect(title).toHaveValue('Leads per source');
    expect(screen.getByRole('combobox', { name: tb.periodLabel })).toHaveTextContent('2026-01-01 - 2026-03-31');
    // Its own title stays when the metric changes.
    await choose(tb.metricLabel, names.winRate);
    expect(title).toHaveValue('Leads per source');
    await user.click(screen.getByRole('button', { name: tr.saveChanges }));
    await waitFor(() => expect(m.api.put).toHaveBeenCalledWith('/insights/reports/rpt_1/charts/cht_2', expect.objectContaining({ metric: 'crm.win_rate', timeRange: '2026-01-01..2026-03-31' })));
  });

  it('stays open when the chart could not be saved', async () => {
    m.search = 'chart=cht_1';
    m.api.put.mockRejectedValue(planError());
    open(<InsightBuilderPage />);
    await user.click(await screen.findByRole('button', { name: tr.saveChanges }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(labels.planRequired));
    expect(m.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: tb.close }));
    expect(m.push).toHaveBeenCalledWith('/weldinsights/reports/rpt_1');
  });

  it('only opens for someone who may change the report, and for a chart that is on it', async () => {
    m.params = { id: 'rpt_2' };
    const { unmount } = open(<InsightBuilderPage />);
    expect(await screen.findByText(labels.readOnly)).toBeInTheDocument();
    unmount();
    m.params = { id: 'rpt_1' };
    m.search = 'chart=cht_9';
    open(<InsightBuilderPage />);
    expect(await screen.findByText(ti.chartNotFound)).toBeInTheDocument();
  });

  it('can be tried again when it did not load', async () => {
    m.api.get.mockRejectedValue(new Error('offline'));
    open(<InsightBuilderPage />);
    expect(await screen.findByText(labels.loadError)).toBeInTheDocument();
    serve();
    await user.click(screen.getByRole('button', { name: /try again|retry/i }));
    expect(await screen.findByRole('button', { name: tr.addChart })).toBeInTheDocument();
  });
});
