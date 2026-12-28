
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import {
  useConnectDashboardStats,
  useExecutionTrends,
  usePerformanceMetrics,
  useSlowExecutions,
} from '@/hooks/queries/use-automation-queries';
import { useWorkflowErrors } from '@/hooks/queries/use-workflow-error-queries';
import { AnalyticsDashboardClient } from './analytics-dashboard-client';
import { summarizeExecutions } from './analytics-utils';

// Every figure here leaves out Test runs and CRM sequences (connect-api applies
// the same `notTestRun` / `notSequenceRun` filters to each endpoint).
const TREND_PERIOD = 'month';

export default function AnalyticsPage() {
  const dashboardQuery = useConnectDashboardStats();
  const trendsQuery = useExecutionTrends(TREND_PERIOD);
  // Aggregates only (counts, by type, by workflow); the error log pages its own rows.
  const errorsQuery = useWorkflowErrors({ limit: 1 });
  const performanceQuery = usePerformanceMetrics();
  const slowQuery = useSlowExecutions(10);
  const queries = [dashboardQuery, trendsQuery, errorsQuery, performanceQuery, slowQuery];

  const failed = queries.filter((query) => query.isError && query.data === undefined);
  // Zeros in place of figures that did not load would read as "nothing failed".
  if (failed.length > 0) {
    return (
      <div className="p-4">
        <ErrorState onRetry={() => failed.forEach((query) => void query.refetch())} />
      </div>
    );
  }

  const dashboard = dashboardQuery.data?.data;
  const stats = dashboard ? summarizeExecutions(dashboard.executions) : null;

  const rawPerformance = performanceQuery.data?.data;
  const performanceMetrics = rawPerformance
    ? {
        averageDuration: rawPerformance.averageDuration,
        minDuration: rawPerformance.minDuration,
        maxDuration: rawPerformance.maxDuration,
        totalDuration: rawPerformance.averageDuration * (rawPerformance.completedExecutions || 0),
      }
    : null;

  return (
    <AnalyticsDashboardClient
      isLoading={queries.some((query) => query.isLoading)}
      stats={stats}
      trends={trendsQuery.data?.data ?? null}
      trendPeriod={TREND_PERIOD}
      errorStats={errorsQuery.data ?? null}
      performanceMetrics={performanceMetrics}
      slowExecutions={slowQuery.data?.data ?? []}
    />
  );
}
