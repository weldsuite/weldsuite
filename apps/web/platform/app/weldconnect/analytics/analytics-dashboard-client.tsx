
import { ConnectAnalyticsSkeleton } from '@/app/weldconnect/skeletons';
import { useI18n } from '@/lib/i18n/provider';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@weldsuite/ui/components/tabs';
import {
  Activity,
  Clock,
  Zap,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { cn } from '@/lib/utils';
import { Link } from '@/lib/router';
import { localeConfig } from '@/lib/i18n/locales';
import type { WorkflowExecution } from '@/hooks/queries/use-automation-queries';
import type { WorkflowErrorsData } from '@/hooks/queries/use-workflow-error-queries';
import { formatShare, formatTrendLabel, formatTrendTick, trendSeries, type TrendApiPeriod } from '../components/chart-utils';
import { formatExecutionDuration } from '../executions/execution-utils';
import { errorsByWorkflowChart, type summarizeExecutions } from './analytics-utils';
import { ErrorLog } from './error-log';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { plural } from '@weldsuite/i18n/plural';
import { getLocale } from '@weldsuite/i18n';

type WorkflowStatsSummary = ReturnType<typeof summarizeExecutions>;

interface ExecutionTrendPoint {
  date: string;
  total: number;
  success: number;
  failure: number;
}

interface ExecutionTrendsSummary {
  trends: ExecutionTrendPoint[];
}

interface PerformanceMetricsSummary {
  averageDuration?: number;
  minDuration?: number;
  maxDuration?: number;
  totalDuration?: number;
}

interface AnalyticsDashboardClientProps {
  isLoading?: boolean;
  stats: WorkflowStatsSummary | null;
  trends: ExecutionTrendsSummary | null;
  /** Bucket size the trends were fetched for. */
  trendPeriod: TrendApiPeriod;
  errorStats: WorkflowErrorsData | null;
  performanceMetrics: PerformanceMetricsSummary | null;
  slowExecutions: WorkflowExecution[];
}

const COLORS = {
  success: '#10b981',
  failed: '#ef4444',
  running: '#3b82f6',
  pending: '#f59e0b',
};

const formatTooltipValue = (value: unknown) => formatCount(Number(value));

/** Recharts' own tooltip is a white box in both themes. */
const TOOLTIP_STYLE = {
  contentStyle: { background: 'var(--popover)', borderColor: 'var(--border)', borderRadius: 8, fontSize: 12 },
  labelStyle: { color: 'var(--popover-foreground)' },
  itemStyle: { color: 'var(--popover-foreground)' },
  cursor: { fill: 'var(--muted)', stroke: 'var(--border)' },
} as const;

/** "1 successful execution", "3 successful executions". */
function countText(count: number, one: string, other: string): string {
  return plural(count, { one, other }, getLocale()).replace(String(count), formatCount(count));
}

/** A count in the app's language: `5,643`, `5.643`. */
function formatCount(count: number): string {
  return new Intl.NumberFormat(getIntlLocale(getLocale())).format(count);
}

function SuccessRateCard({ successful, total }: Readonly<{ successful: number; total: number }>) {
  const { t, language } = useI18n();
  // Finished runs only colour the figures once there are any: no runs is neither good nor bad.
  const successTone = total > 0 ? 'text-green-600' : '';
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription className="flex items-center gap-2">
          <CheckCircle2 className={cn('h-4 w-4', successTone)} />
          {t.weldconnect.analytics.stats.successRate}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className={cn('text-2xl font-bold', successTone)}>
          {total > 0 ? formatShare(successful, total, localeConfig[language].intlLocale) : '—'}
        </div>
        <p className="text-xs text-muted-foreground mt-1">
          {countText(successful, t.weldconnect.analytics.stats.successfulExecutionsOne, t.weldconnect.analytics.stats.successfulExecutions)}
        </p>
      </CardContent>
    </Card>
  );
}

export function AnalyticsDashboardClient({
  isLoading = false,
  stats,
  trends,
  trendPeriod,
  errorStats,
  performanceMetrics,
  slowExecutions,
}: Readonly<AnalyticsDashboardClientProps>) {
  const { t, language } = useI18n();
  const locale = localeConfig[language].intlLocale;
  const tick = (value: unknown) => formatTrendTick(String(value), trendPeriod, locale);
  const tooltipLabel = (value: unknown) => formatTrendLabel(String(value), trendPeriod, locale);
  useBreadcrumbs([
    { label: t.weldconnect.breadcrumbs.connect, href: '/weldconnect' },
    { label: t.weldconnect.breadcrumbs.analytics },
  ]);

  if (isLoading) {
    return <ConnectAnalyticsSkeleton />;
  }

  const totalExecutions = stats?.totalExecutions ?? 0;
  const failedExecutions = stats?.failedExecutions ?? 0;
  const failedTone = failedExecutions > 0 ? 'text-red-600' : '';
  const series = trendSeries(trends?.trends ?? [], trendPeriod);
  const hasRuns = series.some((point) => point.total > 0);
  // Queued + running (cancelled and timed-out runs are not "in progress").
  const runningExecutions = stats?.inProgressExecutions ?? 0;

  const pieData = [
    { name: t.weldconnect.analytics.charts.successful, value: stats?.successfulExecutions || 0, color: COLORS.success },
    { name: t.weldconnect.analytics.charts.failed, value: stats?.failedExecutions || 0, color: COLORS.failed },
    { name: t.weldconnect.executions.statuses.running, value: runningExecutions, color: COLORS.running },
  ].filter(item => item.value > 0);

  const errorsByWorkflow = errorsByWorkflowChart(
    errorStats?.byWorkflow ?? [],
    t.weldconnect.analytics.errorLog.deletedWorkflow,
  );

  return (
    <div className="space-y-6 pb-6">
      {/* Header */}
      <div>
        <h1 className="text-xl font-semibold">{t.weldconnect.analytics.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t.weldconnect.analytics.subtitle}
        </p>
      </div>

        {/* Overview Stats */}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2">
                <Activity className="h-4 w-4" />
                {t.weldconnect.analytics.stats.totalExecutions}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{formatCount(totalExecutions)}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {t.weldconnect.analytics.stats.currentlyRunning.replace('{count}', formatCount(runningExecutions))}
              </p>
            </CardContent>
          </Card>

          <SuccessRateCard successful={stats?.successfulExecutions ?? 0} total={totalExecutions} />

          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2">
                <XCircle className={cn('h-4 w-4', failedTone)} />
                {t.weldconnect.analytics.stats.failedExecutions}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className={cn('text-2xl font-bold', failedTone)}>{formatCount(failedExecutions)}</div>
              <p className="text-xs text-muted-foreground mt-1">
                {countText(errorStats?.unacknowledged || 0, t.weldconnect.analytics.stats.unacknowledgedErrorsOne, t.weldconnect.analytics.stats.unacknowledgedErrors)}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="flex items-center gap-2">
                <Clock className="h-4 w-4" />
                {t.weldconnect.analytics.stats.avgDuration}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {formatExecutionDuration(performanceMetrics?.averageDuration || 0)}
              </div>
              {performanceMetrics?.minDuration != null && performanceMetrics?.maxDuration != null ? (
                <p className="text-xs text-muted-foreground mt-1">
                  {t.weldconnect.analytics.stats.minMaxDuration
                    .replace('{min}', formatExecutionDuration(performanceMetrics.minDuration))
                    .replace('{max}', formatExecutionDuration(performanceMetrics.maxDuration))}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>

        {/* Charts Tabs */}
        <Tabs defaultValue="trends" className="space-y-4">
          <TabsList>
            <TabsTrigger value="trends">{t.weldconnect.analytics.tabs.trends}</TabsTrigger>
            <TabsTrigger value="performance">{t.weldconnect.analytics.tabs.performance}</TabsTrigger>
            <TabsTrigger value="errors">{t.weldconnect.analytics.tabs.errors}</TabsTrigger>
            <TabsTrigger value="distribution">{t.weldconnect.analytics.tabs.distribution}</TabsTrigger>
          </TabsList>

          {/* Execution Trends */}
          <TabsContent value="trends" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle>{t.weldconnect.analytics.charts.executionTrends}</CardTitle>
                <CardDescription>{t.weldconnect.analytics.charts.executionTrendsDescription}</CardDescription>
              </CardHeader>
              <CardContent>
                {hasRuns ? (
                  <ResponsiveContainer width="100%" height={350}>
                    <AreaChart data={series}>
                      <defs>
                        <linearGradient id="colorSuccess" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={COLORS.success} stopOpacity={0.3} />
                          <stop offset="95%" stopColor={COLORS.success} stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="colorFailed" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={COLORS.failed} stopOpacity={0.3} />
                          <stop offset="95%" stopColor={COLORS.failed} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tickFormatter={tick}
                      />
                      <YAxis allowDecimals={false} tickFormatter={formatCount} />
                      <Tooltip
                        labelFormatter={tooltipLabel}
                        formatter={formatTooltipValue}
                        {...TOOLTIP_STYLE}
                      />
                      <Legend />
                      <Area
                        type="monotone"
                        dataKey="success"
                        name={t.weldconnect.analytics.charts.successful}
                        stroke={COLORS.success}
                        fillOpacity={1}
                        fill="url(#colorSuccess)"
                      />
                      <Area
                        type="monotone"
                        dataKey="failure"
                        name={t.weldconnect.analytics.charts.failed}
                        stroke={COLORS.failed}
                        fillOpacity={1}
                        fill="url(#colorFailed)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <EmptyText className="py-16">{t.weldconnect.dashboard.figures.noExecutionsYet}</EmptyText>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Performance Metrics */}
          <TabsContent value="performance" className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>{t.weldconnect.analytics.charts.durationMetrics}</CardTitle>
                  <CardDescription>{t.weldconnect.analytics.charts.durationMetricsDescription}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">{t.weldconnect.analytics.charts.average}</span>
                    <span className="text-lg font-semibold">
                      {formatExecutionDuration(performanceMetrics?.averageDuration || 0)}
                    </span>
                  </div>
                  {performanceMetrics?.minDuration != null ? (
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">{t.weldconnect.analytics.charts.min}</span>
                      <span className="text-lg font-semibold">
                        {formatExecutionDuration(performanceMetrics.minDuration)}
                      </span>
                    </div>
                  ) : null}
                  {performanceMetrics?.maxDuration != null ? (
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">{t.weldconnect.analytics.charts.max}</span>
                      <span className="text-lg font-semibold">
                        {formatExecutionDuration(performanceMetrics.maxDuration)}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between border-t pt-4">
                    <span className="text-sm text-muted-foreground">{t.weldconnect.analytics.charts.totalDuration}</span>
                    <span className="text-lg font-semibold">
                      {formatExecutionDuration(performanceMetrics?.totalDuration || 0)}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>{t.weldconnect.analytics.charts.slowestExecutions}</CardTitle>
                  <CardDescription>{t.weldconnect.analytics.charts.slowestExecutionsDescription}</CardDescription>
                </CardHeader>
                <CardContent>
                  {slowExecutions.length > 0 ? (
                    <div className="space-y-2">
                      {slowExecutions.map((execution) => (
                        <Link
                          key={execution.id}
                          href={`/weldconnect/executions/${execution.id}`}
                          className="flex items-center justify-between p-3 bg-muted rounded-lg hover:bg-muted/80 transition-colors"
                        >
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium truncate">{execution.workflowName}</p>
                            <p className={`text-xs tabular-nums${execution.startedAt ? '' : ' text-muted-foreground'}`}>
                              {execution.startedAt ? new Date(execution.startedAt).toLocaleString(getIntlLocale(getLocale())) : '—'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Clock className="h-3.5 w-3.5 text-orange-500" />
                            <span className="text-sm font-semibold text-orange-600">
                              {execution.duration != null ? formatExecutionDuration(execution.duration) : '—'}
                            </span>
                          </div>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-8">
                      <Zap className="h-12 w-12 text-muted-foreground/30 mb-4" />
                      <p className="text-sm text-muted-foreground">{t.weldconnect.analytics.charts.noSlowExecutions}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* Error Analytics */}
          <TabsContent value="errors" className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>{t.weldconnect.analytics.charts.errorStats}</CardTitle>
                  <CardDescription>{t.weldconnect.analytics.charts.errorStatsDescription}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">{t.weldconnect.analytics.stats.totalErrors}</span>
                    <span className={cn('text-2xl font-bold', errorStats?.total ? 'text-red-600' : '')}>
                      {formatCount(errorStats?.total || 0)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">{t.weldconnect.analytics.stats.unacknowledged}</span>
                    <span className={cn('text-lg font-semibold', errorStats?.unacknowledged ? 'text-orange-600' : '')}>
                      {formatCount(errorStats?.unacknowledged || 0)}
                    </span>
                  </div>
                  <div className="border-t pt-4 space-y-2">
                    <p className="text-sm font-medium">{t.weldconnect.analytics.stats.errorsByType}</p>
                    {errorStats?.byType && Object.keys(errorStats.byType).length > 0 ? (
                      Object.entries(errorStats.byType).map(([type, count]) => (
                        <div key={type} className="flex items-center justify-between">
                          <span className="text-sm text-muted-foreground">{type}</span>
                          <span className="text-sm font-medium">{formatCount(count)}</span>
                        </div>
                      ))
                    ) : (
                      <p className="text-sm text-muted-foreground">{t.weldconnect.analytics.stats.noErrors}</p>
                    )}
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>{t.weldconnect.analytics.charts.errorsByWorkflow}</CardTitle>
                  <CardDescription>{t.weldconnect.analytics.charts.errorsByWorkflowDescription}</CardDescription>
                </CardHeader>
                <CardContent>
                  {errorsByWorkflow.length > 0 ? (
                    <ResponsiveContainer width="100%" height={250}>
                      <BarChart data={errorsByWorkflow}>
                        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="name" />
                        <YAxis allowDecimals={false} tickFormatter={formatCount} />
                        <Tooltip formatter={formatTooltipValue} {...TOOLTIP_STYLE} />
                        <Bar dataKey="errors" fill={COLORS.failed} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-8">
                      <CheckCircle2 className="h-12 w-12 text-green-500/30 mb-4" />
                      <p className="text-sm text-muted-foreground">{t.weldconnect.analytics.stats.noErrors}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
            <ErrorLog />
          </TabsContent>

          {/* Execution Distribution */}
          <TabsContent value="distribution" className="space-y-4">
            <div className="grid gap-4 md:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle>{t.weldconnect.analytics.charts.executionDistribution}</CardTitle>
                  <CardDescription>{t.weldconnect.analytics.charts.executionDistributionDescription}</CardDescription>
                </CardHeader>
                <CardContent>
                  {pieData.length > 0 ? (
                    <ResponsiveContainer width="100%" height={300}>
                      <PieChart>
                        <Pie
                          data={pieData}
                          cx="50%"
                          cy="50%"
                          labelLine={false}
                          label={(entry) => `${entry.name}: ${formatCount(Number(entry.value))}`}
                          outerRadius={100}
                          fill="#8884d8"
                          dataKey="value"
                        >
                          {pieData.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Pie>
                        <Tooltip formatter={formatTooltipValue} {...TOOLTIP_STYLE} />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyText className="py-16">{t.weldconnect.dashboard.figures.noExecutionsYet}</EmptyText>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle>{t.weldconnect.analytics.charts.dailyVolume}</CardTitle>
                  <CardDescription>{t.weldconnect.analytics.charts.dailyVolumeDescription}</CardDescription>
                </CardHeader>
                <CardContent>
                  {hasRuns ? (
                    <ResponsiveContainer width="100%" height={300}>
                      <BarChart data={series}>
                        <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                        <XAxis
                          dataKey="date"
                          tickFormatter={tick}
                        />
                        <YAxis allowDecimals={false} tickFormatter={formatCount} />
                        <Tooltip
                          labelFormatter={tooltipLabel}
                          formatter={(value) => [formatCount(Number(value)), t.weldconnect.analytics.stats.totalExecutions]}
                          {...TOOLTIP_STYLE}
                        />
                        <Bar dataKey="total" fill={COLORS.running} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyText className="py-16">{t.weldconnect.dashboard.figures.noExecutionsYet}</EmptyText>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
    </div>
  );
}
