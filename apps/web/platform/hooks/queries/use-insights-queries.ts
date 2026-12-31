/**
 * WeldInsights' saved reports and the metrics a chart can show
 * (`/api/insights/*`, ADR EVT-023). The numbers themselves are not here: a
 * chart asks the app that owns its metric (`useAnalyticsMetrics`).
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createInsightsApi } from '@weldsuite/app-api-client/domains/insights';
import type { InsightChartInput, InsightChartPlace, InsightReportInput } from '@weldsuite/app-api-client/schemas/insights';
import { useAppApiClient } from '@/lib/api/use-app-api';

export const insightKeys = {
  all: ['weldinsights'] as const,
  metrics: () => [...insightKeys.all, 'metrics'] as const,
  reports: () => [...insightKeys.all, 'reports'] as const,
  report: (id: string) => [...insightKeys.reports(), id] as const,
};

function useInsightsClient() {
  const { getClient } = useAppApiClient();
  return async () => createInsightsApi(await getClient());
}

/** The metrics of every app whose Analytics the member may read. */
export function useInsightMetrics() {
  const client = useInsightsClient();
  return useQuery({
    queryKey: insightKeys.metrics(),
    queryFn: async () => (await client()).metrics(),
    // It only changes with a release.
    staleTime: 60 * 60_000,
  });
}

export function useInsightReports(enabled = true) {
  const client = useInsightsClient();
  return useQuery({
    queryKey: insightKeys.reports(),
    queryFn: async () => (await client()).listReports(),
    enabled,
    staleTime: 30_000,
  });
}

/** A report with its charts. */
export function useInsightReport(id: string) {
  const client = useInsightsClient();
  return useQuery({
    queryKey: insightKeys.report(id),
    queryFn: async () => (await client()).getReport(id),
    enabled: id !== '',
    staleTime: 30_000,
  });
}

type InsightsApi = ReturnType<typeof createInsightsApi>;

/** A change to the reports. It resolves once what is on screen has it: the list, the sidebar and the open report. */
function useInsightMutation<Variables, Result>(change: (api: InsightsApi, variables: Variables) => Promise<Result>) {
  const client = useInsightsClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (variables: Variables) => change(await client(), variables),
    onSuccess: () => queries.invalidateQueries({ queryKey: insightKeys.reports() }),
  });
}

export const useCreateInsightReport = () => useInsightMutation((api, input: InsightReportInput) => api.createReport(input));

export const useUpdateInsightReport = () =>
  useInsightMutation((api, { id, input }: { id: string; input: Partial<InsightReportInput> }) => api.updateReport(id, input));

export const useDuplicateInsightReport = () => useInsightMutation((api, id: string) => api.duplicateReport(id));

/** The report's own query goes first, so the page it was open on doesn't ask for it again. */
export function useDeleteInsightReport() {
  const client = useInsightsClient();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await client()).deleteReport(id),
    onSuccess: (_result, id) => {
      queries.removeQueries({ queryKey: insightKeys.report(id) });
      return queries.invalidateQueries({ queryKey: insightKeys.reports(), exact: true });
    },
  });
}

/** Adds a chart, or replaces the one with `chartId`. */
export const useSaveInsightChart = () =>
  useInsightMutation((api, { reportId, chartId, input }: { reportId: string; chartId?: string; input: InsightChartInput }) =>
    chartId ? api.updateChart(reportId, chartId, input) : api.createChart(reportId, input),
  );

interface ChartRef {
  reportId: string;
  chartId: string;
}

export const useDuplicateInsightChart = () =>
  useInsightMutation((api, { reportId, chartId }: ChartRef) => api.duplicateChart(reportId, chartId));

export const useDeleteInsightChart = () =>
  useInsightMutation((api, { reportId, chartId }: ChartRef) => api.deleteChart(reportId, chartId));

export const useArrangeInsightCharts = () =>
  useInsightMutation((api, { reportId, layouts }: { reportId: string; layouts: InsightChartPlace[] }) => api.arrangeCharts(reportId, layouts));
