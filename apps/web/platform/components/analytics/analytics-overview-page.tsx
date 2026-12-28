import { useMemo, type ComponentType, type ReactNode } from 'react';
import { BarChart3, Hash } from 'lucide-react';
import {
  ANALYTICS_RANGE_PRESETS,
  type AnalyticsBreakdown,
  type AnalyticsMetric,
  type AnalyticsOverview as AnalyticsOverviewData,
  type AnalyticsSeries,
} from '@weldsuite/app-api-client/schemas/analytics';
import { AnalyticsOverview, AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { AnalyticsRangePicker } from '@weldsuite/ui/components/analytics-range-picker';
import { AsOfStamp } from '@weldsuite/ui/components/as-of-stamp';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { KpiRow, type KpiRowItem } from '@weldsuite/ui/components/kpi-row';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { useAnalyticsOverview, type AnalyticsFilters } from '@/hooks/queries/use-analytics-queries';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';
import { AnalyticsBreakdownCard } from './analytics-breakdown-card';
import {
  formatDay,
  formatDayRange,
  formatKpiValue,
  isEmptyValue,
  namesTimeZone,
} from './analytics-format';
import { dimensionLabel, metricLabel } from './analytics-labels';
import { AnalyticsSeriesCard } from './analytics-series-card';
import { WeldInsightsLink } from './weldinsights-link';
import { useAnalyticsRangeState } from './use-analytics-range-state';

/** What a custom `renderSeries` / `renderBreakdown` gets to work with. */
export interface AnalyticsRenderContext {
  app: string;
  /** The catalogue entry of the drawn metric, when the answer carries it. */
  metric: AnalyticsMetric | undefined;
  /** The metric's translated label. */
  label: string;
  locale: string;
  overview: AnalyticsOverviewData;
}

export interface AnalyticsOverviewPageProps {
  /** The permission app code of the app (`weldcrm`). */
  app: string;
  /** The app's analytics route prefix (`/api/crm-analytics`). */
  apiPrefix: string;
  /** The page title; `t.analytics.title` when left out. */
  title?: string;
  /** An icon per metric id (`crm.won_value`) for its KPI tile. */
  icons?: Readonly<Record<string, ComponentType<{ className?: string }>>>;
  /** A line under a KPI's value, per metric id, after the change and the other currencies. */
  kpiHints?: Readonly<Record<string, ReactNode>>;
  /** Narrows every number, by the name the app's route reads (`{ ownerId }`). */
  filters?: AnalyticsFilters;
  /** The controls of `filters`, before the range picker. */
  filterControls?: ReactNode;
  /** Draws a series its own way; return `undefined` for the standard line chart, `null` to leave it out. */
  renderSeries?: (series: AnalyticsSeries, context: AnalyticsRenderContext) => ReactNode | undefined;
  /** Draws a breakdown its own way; return `undefined` for the standard ranked bars, `null` to leave it out. */
  renderBreakdown?: (breakdown: AnalyticsBreakdown, context: AnalyticsRenderContext) => ReactNode | undefined;
}

/** True when there is nothing to draw: every number of the answer is zero or missing. */
export function isOverviewEmpty(overview: AnalyticsOverviewData): boolean {
  return (
    overview.kpis.every((kpi) => isEmptyValue(kpi.value)) &&
    overview.series.every((series) => series.points.every((point) => isEmptyValue(point.value))) &&
    overview.breakdowns.every((breakdown) => breakdown.rows.length === 0)
  );
}

/**
 * The analytics overview every app fills at `/<app>/analytics`: it asks the
 * app's route for the overview, keeps the range and the comparison in the
 * address (`?range=&compare=`) and draws what the answer holds: KPI tiles with
 * their change, series as line charts, breakdowns as ranked bars. An app only
 * names its route prefix; its metrics label themselves through
 * `t.analytics.metrics` and the answer's catalogue.
 */
export function AnalyticsOverviewPage({
  app,
  apiPrefix,
  title,
  icons,
  kpiHints,
  filters,
  filterControls,
  renderSeries,
  renderBreakdown,
}: Readonly<AnalyticsOverviewPageProps>) {
  const { t } = useI18n();
  const { intlLocale: locale } = useDateLocale();
  // Draws the amounts again once the person's number format is known.
  useWorkspaceFormat();
  const ta = t.analytics;
  const { range, compare, setRange, setCompare } = useAnalyticsRangeState();
  const { data, isPending, isFetching, refetch } = useAnalyticsOverview(apiPrefix, { range, compare, filters });

  const presets = useMemo(
    () => ANALYTICS_RANGE_PRESETS.map((value) => ({ value, label: ta.ranges[value] })),
    [ta],
  );

  const controls = (
    <>
      {filterControls}
      <AnalyticsRangePicker
        value={range}
        onValueChange={setRange}
        presets={presets}
        compare={compare}
        onCompareChange={setCompare}
      />
    </>
  );

  const shell = (body: Partial<Parameters<typeof AnalyticsOverview>[0]>) => (
    <AnalyticsOverview title={title ?? ta.title} controls={controls} footer={<WeldInsightsLink />} {...body} />
  );

  if (isPending) return shell({ empty: <AnalyticsOverviewSkeleton /> });
  if (!data) {
    return shell({ empty: <ErrorState message={ta.loadError} onRetry={() => void refetch()} /> });
  }

  const metricFor = (id: string) => data.metrics.find((metric) => metric.id === id);
  const labelFor = (id: string) => {
    const metric = metricFor(id);
    return metric ? metricLabel(ta.metrics, metric.labelKey, id) : id;
  };
  const context = (id: string): AnalyticsRenderContext => ({
    app,
    metric: metricFor(id),
    label: labelFor(id),
    locale,
    overview: data,
  });

  const { range: answered } = data;
  const previous = answered.previous;
  const days = formatDayRange(locale, answered.from, answered.to);
  const rangeText = previous
    ? fillTemplate(ta.rangeCompare, { range: days, previous: formatDayRange(locale, previous.from, previous.to) })
    : days;
  const description = namesTimeZone(answered.timeZone)
    ? fillTemplate(ta.description, { range: rangeText, timeZone: answered.timeZone })
    : rangeText;

  const asOf = <AsOfStamp asOf={data.asOf} onRefresh={() => void refetch()} refreshing={isFetching} />;

  if (isOverviewEmpty(data)) {
    return shell({
      description,
      asOf,
      empty: <EmptyState icon={BarChart3} title={ta.empty.title} description={ta.empty.description} />,
    });
  }

  const kpiItems: KpiRowItem[] = data.kpis.map((kpi) => {
    const formatted = formatKpiValue(locale, kpi.value);
    const extra = kpiHints?.[kpi.metric];
    return {
      key: kpi.metric,
      label: labelFor(kpi.metric),
      value: formatted.primary,
      icon: icons?.[kpi.metric] ?? Hash,
      change: previous ? kpi.change : null,
      hint: formatted.secondary || extra ? (
        <>
          {formatted.secondary}
          {formatted.secondary && extra ? ' \u00b7 ' : null}
          {extra}
        </>
      ) : undefined,
    };
  });

  const seriesCards = data.series.map((series) => {
    const custom = renderSeries?.(series, context(series.metric));
    if (custom === null) return null;
    if (custom !== undefined) return <div key={`s:${series.metric}`}>{custom}</div>;
    const metric = metricFor(series.metric);
    return (
      <AnalyticsSeriesCard
        key={`s:${series.metric}`}
        series={series}
        label={labelFor(series.metric)}
        kind={metric?.kind ?? 'count'}
        locale={locale}
        previousLabel={ta.previousPeriod}
        chartLabel={ta.chartLabel}
      />
    );
  });

  const breakdownCards = data.breakdowns.map((breakdown) => {
    const key = `b:${breakdown.metric}:${breakdown.dimension}`;
    const custom = renderBreakdown?.(breakdown, context(breakdown.metric));
    if (custom === null) return null;
    if (custom !== undefined) return <div key={key}>{custom}</div>;
    return (
      <AnalyticsBreakdownCard
        key={key}
        breakdown={breakdown}
        label={labelFor(breakdown.metric)}
        dimension={dimensionLabel(ta.dimensions, breakdown.dimension)}
        locale={locale}
        title={ta.breakdownTitle}
        otherLabel={ta.other}
        notSetLabel={ta.notSet}
        emptyText={ta.noRows}
      />
    );
  });

  return shell({
    description,
    asOf,
    notice: answered.limited ? (
      <InfoBanner variant="warning">{fillTemplate(ta.limited, { from: formatDay(locale, answered.from) })}</InfoBanner>
    ) : undefined,
    kpis: kpiItems.length > 0 ? <KpiRow items={kpiItems} changeSuffix={ta.vsPrevious} /> : undefined,
    series: seriesCards.length > 0 ? seriesCards : undefined,
    breakdowns: breakdownCards.length > 0 ? breakdownCards : undefined,
  });
}
