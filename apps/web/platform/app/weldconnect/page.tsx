/**
 * The WeldConnect overview, laid out like the WeldBooks dashboard: no title
 * row (the breadcrumb names the page), the period as a menu button in the bar
 * under the page header, then the runs over that period as a headline figure
 * with a metric picker above a hero line chart, the workflow and run figures
 * (each title opens its list), and the latest runs.
 */

import { useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ComparisonChart, type ComparisonPoint } from '@weldsuite/ui/components/comparison-chart';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { MetricPicker } from '@weldsuite/ui/components/metric-picker';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { ToolbarSelect } from '@weldsuite/ui/components/toolbar-select';
import {
  formatTrendEdge,
  formatTrendLabel,
  formatTrendSpan,
  mapPeriodToApi,
  trendSeries,
  type DashboardPeriod,
  type ExecutionTrendDataPoint,
} from './components/chart-utils';
import { RecentActivityTable, type ActivityItem } from './components/recent-workflows-table';
import { ConnectDashboardSkeleton } from '@/app/weldconnect/skeletons';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { localeConfig } from '@/lib/i18n/locales';
import type { Translations } from '@weldsuite/i18n/locales';
import type { WorkflowExecution } from '@/hooks/queries/use-automation-queries';
import {
  isActiveExecutionStatus,
  useWorkflowStats,
  useExecutionTrends,
  useRecentExecutions,
} from '@/hooks/queries/use-automation-queries';
import { getTriggerLabel } from './trigger-labels';
import {
  extractExecutionError,
  formatExecutionDuration,
  getExecutionDuration,
  normalizeExecutionStatus,
} from './executions/execution-utils';
import { useNow } from './executions/use-now';

/** What the headline figure and the chart count: every run, or only those that succeeded or failed. */
type Metric = 'total' | 'success' | 'failure';

function mapExecutionToActivity(execution: WorkflowExecution, t: Translations, now: number): ActivityItem {
  const status = normalizeExecutionStatus(execution.status);

  const workflowName = execution.workflowName || t.weldconnect.executionDetail.unknownWorkflow;

  const description = execution.triggerType
    ? t.weldconnect.recentActivityTable.triggeredVia.replace(
      '{type}',
      getTriggerLabel(t, execution.triggerType),
    )
    : t.weldconnect.recentActivityTable.triggeredManually;

  // A failed run says why; every other run says how long it took (or has taken so far).
  const errorMessage = status === 'failed' ? extractExecutionError(execution.error)?.message : undefined;
  const duration = getExecutionDuration(execution, now);
  const detail = errorMessage || (duration != null ? formatExecutionDuration(duration) : '');

  return {
    id: execution.id,
    workflowId: execution.workflowId,
    status,
    workflowName,
    description,
    detail,
    timestamp: new Date(execution.startedAt || execution.createdAt),
    href: `/weldconnect/executions/${execution.id}`,
  };
}

export default function WeldConnectDashboard() {
  const { t, plural, language } = useI18n();
  const td = t.weldconnect.dashboard;
  const tf = td.figures;
  const tc = t.weldconnect.components.chart;
  const locale = localeConfig[language].intlLocale;
  const [period, setPeriod] = useState<DashboardPeriod>('weekly');
  const [metric, setMetric] = useState<Metric>('total');
  const apiPeriod = mapPeriodToApi(period);

  const statsQuery = useWorkflowStats();
  const trendsQuery = useExecutionTrends(apiPeriod);
  const recentQuery = useRecentExecutions(8);

  const isLoading = statsQuery.isLoading || trendsQuery.isLoading || recentQuery.isLoading;
  const isError = statsQuery.isError || trendsQuery.isError || recentQuery.isError;

  const stats = statsQuery.data?.data;
  const trends = trendsQuery.data?.data?.trends;
  const series: ExecutionTrendDataPoint[] = useMemo(() => trendSeries(trends ?? [], apiPeriod), [trends, apiPeriod]);
  const points: ComparisonPoint[] = useMemo(
    () => series.map((point) => ({ month: point.date, value: point[metric] })),
    [series, metric],
  );
  const total = series.reduce((sum, point) => sum + point[metric], 0);
  const span = series.length > 0 ? formatTrendSpan(series[0].date, series[series.length - 1].date, apiPeriod, locale) : '';

  const recentExecutions = recentQuery.data?.data;
  const now = useNow((recentExecutions ?? []).some((e) => isActiveExecutionStatus(e.status)));
  const activities: ActivityItem[] = useMemo(
    () => (recentExecutions ?? []).map((execution) => mapExecutionToActivity(execution, t, now)),
    [recentExecutions, t, now],
  );

  const handleRetry = () => {
    statsQuery.refetch();
    trendsQuery.refetch();
    recentQuery.refetch();
  };

  if (isLoading) {
    return <ConnectDashboardSkeleton />;
  }

  if (isError) {
    return (
      <div className="min-h-full bg-background flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center px-4">
          <AlertCircle className="h-10 w-10 text-destructive" />
          <p className="text-sm text-muted-foreground">{td.loadError}</p>
          <Button variant="outline" size="sm" onClick={handleRetry}>
            {td.retry}
          </Button>
        </div>
      </div>
    );
  }

  const count = new Intl.NumberFormat(locale);
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 });
  const formatCount = (value: number) => count.format(value);
  const runs = stats?.totalExecutions ?? 0;
  /** A run count's share of every run, under its figure. */
  const shareOfRuns = (value: number) =>
    runs > 0 ? tf.shareOfExecutions.replace('{percent}', percent.format(value / runs)) : tf.noExecutionsYet;

  const metricLabels: Record<Metric, string> = {
    total: tc.seriesTotal,
    success: tc.seriesSuccessful,
    failure: tc.seriesFailed,
  };
  const periodOptions = (['today', 'weekly', 'monthly', 'yearly'] as const).map((value) => ({
    value,
    label: td.periods[value],
  }));
  const failed = stats?.failedExecutions ?? 0;
  const figures = [
    {
      key: 'active',
      label: <Link href="/weldconnect/workflows">{tf.activeWorkflows}</Link>,
      value: formatCount(stats?.activeWorkflows ?? 0),
      note: plural(stats?.totalWorkflows ?? 0, tf.ofWorkflows),
    },
    {
      key: 'failed',
      label: <Link href="/weldconnect/executions?status=failed">{tf.failedExecutions}</Link>,
      value: formatCount(failed),
      note: shareOfRuns(failed),
      warn: failed > 0,
    },
    {
      key: 'running',
      label: <Link href="/weldconnect/executions?status=running">{tf.runningExecutions}</Link>,
      value: formatCount(stats?.pendingExecutions ?? 0),
      note: tf.queuedOrRunning,
    },
    {
      key: 'successful',
      // Analytics is hidden for the MVP (see app/weldconnect/mvp.ts).
      label: <Link href="/weldconnect/executions?status=completed">{tf.successfulExecutions}</Link>,
      value: formatCount(stats?.successfulExecutions ?? 0),
      note: shareOfRuns(stats?.successfulExecutions ?? 0),
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <ListToolbar
        leading={
          <ToolbarSelect label={td.periodLabel} value={period} options={periodOptions} onValueChange={setPeriod} />
        }
      />
      <div className="flex-1 overflow-y-auto">
        <PageColumn belowToolbar className="space-y-14 pb-6">
          <section aria-label={t.weldconnect.components.recentActivity.title} className="min-w-0 space-y-6">
            <FigureRow
              columns="auto"
              items={[
                {
                  key: 'current',
                  label: (
                    <MetricPicker
                      options={(['total', 'success', 'failure'] as const).map((m) => ({ value: m, label: metricLabels[m] }))}
                      value={metric}
                      onValueChange={setMetric}
                    />
                  ),
                  value: formatCount(total),
                  note: span,
                },
              ]}
            />
            <ComparisonChart
              variant="hero"
              points={points}
              label={metricLabels[metric]}
              compareLabel={metricLabels[metric]}
              formatTick={(date) => formatTrendEdge(date, apiPeriod, locale)}
              formatAxisValue={formatCount}
              formatValue={formatCount}
              formatPeriod={(date) => formatTrendLabel(date, apiPeriod, locale)}
              className="aspect-auto h-[200px] w-full"
            />
          </section>

          <FigureRow items={figures} />

          <RecentActivityTable activities={activities} />
        </PageColumn>
      </div>
    </div>
  );
}
