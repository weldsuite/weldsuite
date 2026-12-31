import { useMemo, type ReactNode } from 'react';
import type { AnalyticsMetricResult } from '@weldsuite/app-api-client/schemas/analytics';
import { INSIGHT_COMPARE_PREVIOUS, type InsightChartInput } from '@weldsuite/app-api-client/schemas/insights';
import { Button } from '@weldsuite/ui/components/button';
import { KpiDelta } from '@weldsuite/ui/components/kpi-card';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { AnalyticsChartView } from '@/app/weldflow/analytics/_components/analytics-chart';
import { formatAxisTick, formatKpiValue, formatNumeric } from '@/components/analytics/analytics-format';
import { metricLabel } from '@/components/analytics/analytics-labels';
import { useAnalyticsMetrics } from '@/hooks/queries/use-analytics-queries';
import { getFirstPartyAppName } from '@/hooks/use-installed-apps';
import { cn } from '@/lib/utils';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { useInsightApps } from '../hooks/use-insight-apps';
import { useInsightRowLabels } from '../hooks/use-insight-row-labels';
import { chartRequest, hasNumbers, insightPoints } from '../lib/chart-points';
import { isLineType } from '../lib/chart-types';

interface InsightChartViewProps {
  chart: Omit<InsightChartInput, 'title' | 'description'>;
  /** Off while the report is arranged: the chart would replay its animation at every size. */
  animated?: boolean;
  /** The size of the chart's box. */
  className?: string;
}

function Message({ className, children }: Readonly<{ className: string; children: ReactNode }>) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground', className)}>{children}</div>
  );
}

/** The metric's total with the change against the previous period; its course over time goes under it. */
function NumberChart({ result, locale, children }: Readonly<{ result: AnalyticsMetricResult; locale: string; children: ReactNode }>) {
  const { t } = useI18n();
  if (!result.value) return null;
  const { primary, secondary } = formatKpiValue(locale, result.value);
  return (
    <>
      <p className="truncate text-3xl font-semibold tracking-tight tabular-nums">{primary}</p>
      {secondary && <p className="truncate text-sm text-muted-foreground">{secondary}</p>}
      {result.change && <KpiDelta {...result.change} suffix={t.analytics.vsPrevious} className="mt-1 text-xs text-muted-foreground" />}
      {children && <div className="mt-4 min-h-0 flex-1">{children}</div>}
    </>
  );
}

/**
 * A chart with its real numbers, asked from the app that owns the metric. The
 * report and the builder's preview both draw it, so a chart looks the same in
 * the builder as on the report. Every chart asks on its own: a slow or broken
 * app holds up no other chart.
 */
export function InsightChartView({ chart, animated, className = 'h-72 w-full' }: Readonly<InsightChartViewProps>) {
  const { t } = useI18n();
  const { intlLocale: locale } = useDateLocale();
  // Draws the amounts again once the person's number format is known.
  useWorkspaceFormat();
  const { apps, isLoading: appsLoading } = useInsightApps();
  const rowLabels = useInsightRowLabels(chart.entity);
  const app = apps.find((candidate) => candidate.app === chart.entity);
  const { data, isError, refetch } = useAnalyticsMetrics(app?.apiPrefix ?? '', chartRequest(chart), { enabled: app !== undefined });

  const metric = data?.metrics.find(({ id }) => id === chart.metric);
  // While another metric loads, the answer is still the last one's.
  const result = data?.results.find(({ id }) => id === chart.metric);
  const { sortOrder } = chart;
  const { points, currency } = useMemo(
    () =>
      result
        ? insightPoints(result, { locale, sortOrder, rowLabels, otherLabel: t.analytics.other, notSetLabel: t.analytics.notSet })
        : { points: [], currency: null },
    [result, locale, sortOrder, rowLabels, t],
  );
  const kind = metric?.kind ?? 'count';
  const [formatValue, formatTick] = useMemo(
    () => [
      (value: unknown) => formatNumeric(locale, kind, typeof value === 'number' ? value : null, currency),
      (value: unknown) => (typeof value === 'number' ? formatAxisTick(locale, kind, value, currency) : String(value)),
    ],
    [locale, kind, currency],
  );

  const noAccess = fillTemplate(t.weldinsights.chart.noAccess, { app: getFirstPartyAppName(chart.entity) ?? chart.entity });
  if (!app && !appsLoading) return <Message className={className}>{noAccess}</Message>;
  if (result?.error?.code === 'FORBIDDEN') return <Message className={className}>{noAccess}</Message>;
  if (result?.error || (isError && !result)) {
    return (
      <Message className={className}>
        <p role="alert">{t.projects.analyticsReports.chartsLoadFailed}</p>
        <Button variant="outline" size="sm" onClick={() => void refetch()}>
          {t.projects.analyticsReports.retry}
        </Button>
      </Message>
    );
  }
  if (!result || !metric) {
    return (
      <div className={className}>
        <PageLoader fullScreen={false} className="min-h-0 pb-0" />
      </div>
    );
  }

  const compares = chart.compareWith === INSIGHT_COMPARE_PREVIOUS && points.some(({ previous }) => previous !== undefined);
  const drawn = hasNumbers(points) && (
    <AnalyticsChartView
      points={points}
      // A line is an area without its fill, and so is a number's course over time an area.
      chartType={chart.chartType === 'number' || isLineType(chart.chartType) ? 'area-chart' : chart.chartType}
      formatValue={formatValue}
      formatTick={formatTick}
      valueLabel={metricLabel(t.analytics.metrics, metric.labelKey, metric.id)}
      previousLabel={compares ? t.analytics.previousPeriod : undefined}
      color={chart.color}
      showLegend={chart.showLegend}
      smoothCurve={chart.smoothCurve}
      fillArea={chart.chartType !== 'line-chart' && chart.fillArea}
      showDataLabels={chart.showDataLabels}
      animated={animated}
      className="h-full w-full"
    />
  );
  if (chart.chartType === 'number') {
    return (
      <div className={cn('flex flex-col', className)}>
        <NumberChart result={result} locale={locale}>{drawn}</NumberChart>
      </div>
    );
  }
  return drawn ? <div className={className}>{drawn}</div> : <Message className={className}>{t.analytics.noRows}</Message>;
}
