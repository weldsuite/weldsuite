import { useMemo } from 'react';
import { useCan } from '@weldsuite/permissions/react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useInsightMetrics, useInsightReport } from '@/hooks/queries/use-insights-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useParams, useSearchParams } from '@/lib/router';
import { useInsightApps } from '../hooks/use-insight-apps';
import { InsightBuilderSkeleton } from '../skeletons';
import { ChartBuilder } from './chart-builder';

/** The chart builder of a report (`/weldinsights/reports/$id/builder`), for a new chart or for `?chart=<id>`. */
export default function InsightBuilderPage() {
  const { t } = useI18n();
  const reportId = useParams().id as string;
  const chartId = useSearchParams().get('chart');
  const canUpdate = useCan('weldinsights:dashboards:update');
  const report = useInsightReport(reportId);
  const metrics = useInsightMetrics();
  const { apps, isLoading } = useInsightApps();
  // In the order of the overview, and only what this member may read.
  const catalogue = useMemo(
    () => apps.flatMap(({ app }) => metrics.data?.find((entry) => entry.app === app) ?? []),
    [apps, metrics.data],
  );

  if (report.isPending || metrics.isPending || isLoading) return <InsightBuilderSkeleton />;
  if (!report.data || !metrics.data) {
    const retry = () => {
      if (!report.data) void report.refetch();
      if (!metrics.data) void metrics.refetch();
    };
    return (
      <div className="p-8">
        <ErrorState message={t.weldinsights.reports.loadError} onRetry={retry} />
      </div>
    );
  }
  const chart = chartId ? report.data.charts.find(({ id }) => id === chartId) : undefined;
  const refusal =
    canUpdate && report.data.report.canEdit
      ? chartId && !chart && t.weldinsights.builder.chartNotFound
      : t.weldinsights.reports.readOnly;
  if (refusal) return <div className="flex items-center justify-center p-8 text-muted-foreground">{refusal}</div>;

  return <ChartBuilder key={chartId ?? 'new'} report={report.data.report} catalogue={catalogue} chart={chart} />;
}
