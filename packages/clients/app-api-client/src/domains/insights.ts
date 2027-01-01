/**
 * WeldInsights domain client: saved reports and their charts, and the metrics
 * a chart can show (`/api/insights/*`, schemas in `../schemas/insights`).
 */

import { z } from 'zod';
import type { ClientApi } from '../types';
import {
  insightAppMetricsSchema,
  insightReportDetailSchema,
  insightReportSchema,
  type InsightAppMetrics,
  type InsightChartInput,
  type InsightChartPlace,
  type InsightReport,
  type InsightReportDetail,
  type InsightReportInput,
} from '../schemas/insights';

const REPORTS = '/insights/reports';
const report = (id: string) => `${REPORTS}/${encodeURIComponent(id)}`;
const chart = (reportId: string, id: string) => `${report(reportId)}/charts/${encodeURIComponent(id)}`;

interface Saved {
  data: { id: string };
}

export function createInsightsApi(api: ClientApi) {
  return {
    /** Every metric of the installed apps whose Analytics the caller may read. */
    async metrics(): Promise<InsightAppMetrics[]> {
      const response = await api.get<{ data: unknown }>('/insights/metrics');
      return z.array(insightAppMetricsSchema).parse(response.data);
    },

    async listReports(): Promise<InsightReport[]> {
      const response = await api.get<{ data: unknown }>(REPORTS);
      return z.array(insightReportSchema).parse(response.data);
    },

    async getReport(id: string): Promise<InsightReportDetail> {
      const response = await api.get<{ data: unknown }>(report(id));
      return insightReportDetailSchema.parse(response.data);
    },

    createReport: (input: InsightReportInput) => api.post<Saved>(REPORTS, input),
    updateReport: (id: string, input: Partial<InsightReportInput>) => api.put<Saved>(report(id), input),
    /** Copies the report with its charts; the copy belongs to the caller. */
    duplicateReport: (id: string) => api.post<Saved>(`${report(id)}/duplicate`, {}),
    deleteReport: (id: string) => api.delete<void>(report(id)),

    createChart: (reportId: string, input: InsightChartInput) => api.post<Saved>(`${report(reportId)}/charts`, input),
    updateChart: (reportId: string, id: string, input: InsightChartInput) => api.put<Saved>(chart(reportId, id), input),
    duplicateChart: (reportId: string, id: string) => api.post<Saved>(`${chart(reportId, id)}/duplicate`, {}),
    deleteChart: (reportId: string, id: string) => api.delete<void>(chart(reportId, id)),
    /** Saves where the charts sit. */
    arrangeCharts: (reportId: string, layouts: InsightChartPlace[]) =>
      api.patch<{ data: { updated: number } }>(`${report(reportId)}/charts/layouts`, { layouts }),
  };
}
