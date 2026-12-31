import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientApi } from '../types';
import { insightChartInputSchema, isTimeBucket, type InsightChartInput } from '../schemas/insights';
import { createInsightsApi } from './insights';

const transport = { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() };
const api = createInsightsApi(transport as unknown as ClientApi);

const CHART: InsightChartInput = {
  title: 'Won',
  chartType: 'number',
  entity: 'weldcrm',
  metric: 'crm.won_value',
  timeRange: 'last_30_days',
  groupBy: 'none',
  sortOrder: 'desc',
  limit: null,
  compareWith: 'previous_period',
  color: '#3b82f6',
  smoothCurve: true,
  fillArea: true,
  showDataLabels: false,
  showLegend: true,
};
const REPORT = {
  id: 'rpt_1',
  title: 'Sales',
  description: null,
  chartCount: 1,
  createdById: 'usr_1',
  canEdit: true,
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-20T09:00:00Z',
};

describe('createInsightsApi', () => {
  beforeEach(() => vi.resetAllMocks());

  it('reads the reports, one with its charts, and the metrics', async () => {
    transport.get.mockResolvedValueOnce({ data: [REPORT] });
    expect(await api.listReports()).toEqual([REPORT]);
    const chart = { ...CHART, id: 'cht_1', reportId: 'rpt_1', description: null, layout: { x: 0, y: 0, w: 6, h: 4 } };
    transport.get.mockResolvedValueOnce({ data: { report: REPORT, charts: [chart] } });
    expect(await api.getReport('rpt_1')).toEqual({ report: REPORT, charts: [chart] });
    transport.get.mockResolvedValueOnce({ data: [{ app: 'weldcrm', metrics: [] }] });
    expect(await api.metrics()).toEqual([{ app: 'weldcrm', metrics: [] }]);
    expect(transport.get.mock.calls).toEqual([['/insights/reports'], ['/insights/reports/rpt_1'], ['/insights/metrics']]);
  });

  it('refuses an answer that is not a report', async () => {
    transport.get.mockResolvedValue({ data: [{ id: 'rpt_1' }] });
    await expect(api.listReports()).rejects.toThrow();
  });

  it('sends every change to its own route, with ids escaped', async () => {
    await api.createReport({ title: 'Sales' });
    await api.duplicateReport('a/b');
    await api.createChart('rpt_1', CHART);
    await api.duplicateChart('rpt_1', 'c/d');
    expect(transport.post.mock.calls).toEqual([
      ['/insights/reports', { title: 'Sales' }],
      ['/insights/reports/a%2Fb/duplicate', {}],
      ['/insights/reports/rpt_1/charts', CHART],
      ['/insights/reports/rpt_1/charts/c%2Fd/duplicate', {}],
    ]);
    await api.updateReport('rpt_1', { title: 'Leads' });
    await api.updateChart('rpt_1', 'cht_1', CHART);
    expect(transport.put.mock.calls).toEqual([
      ['/insights/reports/rpt_1', { title: 'Leads' }],
      ['/insights/reports/rpt_1/charts/cht_1', CHART],
    ]);
    await api.deleteReport('rpt_1');
    await api.deleteChart('rpt_1', 'cht_1');
    expect(transport.delete.mock.calls).toEqual([['/insights/reports/rpt_1'], ['/insights/reports/rpt_1/charts/cht_1']]);
    const layouts = [{ chartId: 'cht_1', layout: { x: 0, y: 0, w: 12, h: 4 } }];
    await api.arrangeCharts('rpt_1', layouts);
    expect(transport.patch).toHaveBeenCalledWith('/insights/reports/rpt_1/charts/layouts', { layouts });
  });
});

describe('a chart to save', () => {
  const accepts = (changes: object) => insightChartInputSchema.safeParse({ ...CHART, ...changes }).success;

  it('takes a preset or a custom period, and at most 100 rows', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ timeRange: '2026-01-01..2026-03-31', limit: 100 })).toBe(true);
    expect(accepts({ limit: 101 })).toBe(false);
    expect(accepts({ timeRange: 'lately' })).toBe(false);
    expect(accepts({ title: '  ' })).toBe(false);
    expect(accepts({ color: 'blue' })).toBe(false);
  });

  it('knows a piece of time from a dimension', () => {
    expect(isTimeBucket('week')).toBe(true);
    expect(isTimeBucket('owner')).toBe(false);
  });
});
