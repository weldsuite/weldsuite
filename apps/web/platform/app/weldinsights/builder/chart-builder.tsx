import { useMemo, useRef, useState } from 'react';
import { ChevronDown, SortAsc, SortDesc } from 'lucide-react';
import { toast } from 'sonner';
import { ANALYTICS_BUCKETS, ANALYTICS_RANGE_PRESETS, DEFAULT_ANALYTICS_RANGE, type AnalyticsMetric } from '@weldsuite/app-api-client/schemas/analytics';
import {
  INSIGHT_COMPARE_PREVIOUS,
  INSIGHT_NO_GROUPING,
  isTimeBucket,
  type InsightAppMetrics,
  type InsightChart,
  type InsightChartInput,
  type InsightChartType,
  type InsightReport,
  type InsightSortOrder,
} from '@weldsuite/app-api-client/schemas/insights';
import { Button } from '@weldsuite/ui/components/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { Input } from '@weldsuite/ui/components/input';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { sampleChartPoints } from '@/app/weldflow/analytics/_components/chart-preview';
import { AnalyticsChartView } from '@/app/weldflow/analytics/_components/analytics-chart';
import { dimensionLabel, metricLabel } from '@/components/analytics/analytics-labels';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useSaveInsightChart } from '@/hooks/queries/use-insights-queries';
import { getFirstPartyAppName } from '@/hooks/use-installed-apps';
import { getAppLucideIcon } from '@/lib/apps/app-registry';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { InsightChartView } from '../components/insight-chart-view';
import { useInsightErrorMessage } from '../hooks/use-insight-error-message';
import { CHART_TYPES, canCompare, fitChart, fitsMetric, groupingsFor, isBreakdown, isLineType, isPartsType } from '../lib/chart-types';
import { INSIGHTS_PATH, reportPath } from '../lib/paths';
import { BuilderField, BuilderSection, BuilderSelect, BuilderSwitch, type BuilderOption } from './builder-fields';

const COLORS = [
  ['#3b82f6', 'blue'],
  ['#10b981', 'green'],
  ['#8b5cf6', 'purple'],
  ['#f59e0b', 'amber'],
  ['#ec4899', 'pink'],
  ['#ef4444', 'red'],
  ['#06b6d4', 'cyan'],
  ['#84cc16', 'lime'],
] as const;
const ALL_ROWS = 'all';
const ROW_LIMITS = ['5', '10', '25', '50', ALL_ROWS] as const;

const NEW_CHART: InsightChartInput = {
  title: '',
  description: '',
  chartType: 'area-chart',
  entity: '',
  metric: '',
  timeRange: DEFAULT_ANALYTICS_RANGE,
  groupBy: 'day',
  sortOrder: 'desc',
  limit: 10,
  compareWith: null,
  color: COLORS[0][0],
  smoothCurve: true,
  fillArea: true,
  showDataLabels: false,
  showLegend: true,
};

function inputOf({ id: _id, reportId: _reportId, layout: _layout, description, ...chart }: InsightChart): InsightChartInput {
  return { ...chart, description: description ?? '' };
}

interface ChartBuilderProps {
  report: InsightReport;
  /** The apps the member may read, with their metrics. */
  catalogue: InsightAppMetrics[];
  /** The chart to edit; a new one when left out. */
  chart?: InsightChart;
}

/**
 * Makes or edits a chart of a report, in the design of WeldFlow's builder: the
 * chart with its real numbers in the middle, its settings on the right. It
 * only offers what goes together: a chart type that can't draw the metric is
 * off, and a setting that does nothing for the type is left out.
 */
export function ChartBuilder({ report, catalogue, chart }: Readonly<ChartBuilderProps>) {
  const { t, language } = useI18n();
  const { intlLocale } = useDateLocale();
  const tb = t.projects.analyticsBuilder;
  const ti = t.weldinsights.builder;
  const router = useRouter();
  const errorMessage = useInsightErrorMessage();
  const saveChart = useSaveInsightChart();
  useBreadcrumbs([
    { label: t.weldinsights.title, href: INSIGHTS_PATH },
    { label: t.weldinsights.reports.title, href: INSIGHTS_PATH },
    { label: report.title, href: reportPath(report.id) },
    { label: chart ? t.weldinsights.reports.editChart : t.projects.analyticsReports.addChart },
  ]);

  const [form, setForm] = useState<InsightChartInput>(() => (chart ? inputOf(chart) : NEW_CHART));
  const change = (changes: Partial<InsightChartInput>) => setForm((current) => ({ ...current, ...changes }));
  // Once the person typed a title of their own, picking a metric doesn't overwrite it.
  const [titleEdited, setTitleEdited] = useState(chart !== undefined);
  // Required fields are marked after a first attempt to save, and each mark clears once its field is filled.
  const [showErrors, setShowErrors] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const appRef = useRef<HTMLButtonElement>(null);
  const metricRef = useRef<HTMLButtonElement>(null);
  const titleMissing = !form.title.trim();

  const metrics = catalogue.find(({ app }) => app === form.entity)?.metrics ?? [];
  const metric = metrics.find(({ id }) => id === form.metric);
  const nameOf = (entry: AnalyticsMetric) => metricLabel(t.analytics.metrics, entry.labelKey, entry.id);

  const upperFirst = (text: string) => text.charAt(0).toLocaleUpperCase(intlLocale) + text.slice(1);
  const groupingName = (groupBy: string) => {
    if (groupBy === INSIGHT_NO_GROUPING) return ti.noGrouping;
    return isTimeBucket(groupBy) ? tb.groupBy[groupBy] : upperFirst(dimensionLabel(t.analytics.dimensions, groupBy));
  };
  const groupings: BuilderOption[] = (metric ? groupingsFor(metric, form.chartType) : ANALYTICS_BUCKETS.slice(1, 4)).map((value) => ({
    value,
    label: groupingName(value),
  }));
  const periods = useMemo(() => {
    const options: BuilderOption[] = ANALYTICS_RANGE_PRESETS.map((value) => ({ value, label: t.analytics.ranges[value] }));
    // A saved custom period (`from..to`) stays one of the choices.
    if (!options.some(({ value }) => value === form.timeRange)) options.unshift({ value: form.timeRange, label: form.timeRange.replace('..', ' - ') });
    return options;
  }, [t, form.timeRange]);

  const pickApp = (entity: string) => {
    if (entity !== form.entity) change({ entity, metric: '', ...(!titleEdited && { title: '' }) });
  };
  const pickMetric = (id: string) => {
    const picked = metrics.find((entry) => entry.id === id);
    if (picked) change({ metric: id, ...fitChart(picked, form), ...(!titleEdited && { title: nameOf(picked) }) });
  };
  const pickType = (chartType: InsightChartType) =>
    change(metric ? fitChart(metric, { chartType, groupBy: form.groupBy }) : { chartType });

  const compares = canCompare(form.chartType) && metric?.compare !== false;
  const breakdown = metric !== undefined && isBreakdown(form.groupBy);
  const line = isLineType(form.chartType) || (form.chartType === 'number' && form.groupBy !== INSIGHT_NO_GROUPING);
  const parts = isPartsType(form.chartType);

  const save = async () => {
    if (titleMissing || !form.entity || !form.metric) {
      setShowErrors(true);
      // The first field to fill in, in page order, so its error is read out.
      if (titleMissing) titleRef.current?.focus();
      else if (!form.entity) appRef.current?.focus();
      else metricRef.current?.focus();
      return;
    }
    try {
      await saveChart.mutateAsync({
        reportId: report.id,
        chartId: chart?.id,
        input: { ...form, title: form.title.trim(), compareWith: compares ? form.compareWith : null },
      });
      router.push(reportPath(report.id));
    } catch (error) {
      toast.error(errorMessage(error, chart ? t.projects.analyticsReports.reportUpdateFailed : tb.saveChartFailed));
    }
  };

  const type = CHART_TYPES.find(({ id }) => id === form.chartType) ?? CHART_TYPES[0]!;
  const saveLabel = chart ? t.projects.analyticsReports.saveChanges : t.projects.analyticsReports.addChart;
  const savingLabel = chart ? t.projects.analyticsReports.saving : t.projects.analyticsReports.addChartPending;

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-gray-50/50 max-md:flex-col max-md:overflow-y-auto dark:bg-background/50">
      <div className="relative flex min-w-0 flex-1 flex-col max-md:flex-none">
        <div className="absolute left-6 top-6 z-10">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                aria-label={`${ti.chartType}: ${ti.chartTypes[type.id]}`}
                className="h-9 bg-white px-3 shadow-none dark:bg-background"
              >
                <type.icon className="h-4 w-4" />
                <span className="text-sm">{ti.chartTypes[type.id]}</span>
                <ChevronDown className="h-3.5 w-3.5 text-gray-500" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56 shadow-none">
              {CHART_TYPES.map(({ id, icon: Icon }) => (
                <DropdownMenuItem
                  key={id}
                  disabled={metric !== undefined && !fitsMetric(metric, id)}
                  onSelect={() => pickType(id)}
                  className={cn('gap-3 py-2', id === form.chartType && 'bg-muted')}
                >
                  <Icon className="h-4 w-4 text-gray-600 dark:text-muted-foreground" />
                  <span className="text-sm font-medium">{ti.chartTypes[id]}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="pointer-events-none absolute right-6 top-6 z-10 inline-flex h-8 items-center rounded-md bg-secondary px-3 text-sm font-medium text-secondary-foreground">
          {tb.preview}
        </div>

        <div className="flex flex-1 items-center justify-center p-8 max-md:px-3 max-md:pb-6 max-md:pt-20">
          <Card className="w-full max-w-3xl border-gray-200/50 shadow-none dark:border-border/50">
            <CardHeader className="gap-0.5 pb-3">
              <CardTitle className="text-lg">{form.title || tb.chartTitle}</CardTitle>
              <CardDescription className="text-sm">{form.description || tb.chartDescription}</CardDescription>
            </CardHeader>
            <CardContent>
              {metric ? (
                <InsightChartView chart={compares ? form : { ...form, compareWith: null }} />
              ) : (
                // Before a metric is picked, the type is drawn with sample values, so the choice can be seen right away.
                <AnalyticsChartView
                  points={sampleChartPoints(form.chartType, language)}
                  chartType={line ? 'area-chart' : form.chartType}
                  color={form.color}
                  showLegend={form.showLegend}
                  smoothCurve={form.smoothCurve}
                  fillArea={form.chartType !== 'line-chart' && form.fillArea}
                  showDataLabels={form.showDataLabels}
                />
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-col overflow-hidden border-t border-gray-200/50 bg-white dark:border-border/50 dark:bg-background md:w-[360px] md:border-l md:border-t-0">
        <div className="shrink-0 border-b border-gray-100 px-5 py-4 dark:border-border/50">
          <h2 className="text-sm font-semibold text-gray-900 dark:text-foreground">{tb.chartConfiguration}</h2>
        </div>

        <div className="flex-1 space-y-8 overflow-y-auto p-5">
          <BuilderSection title={tb.basicInformation}>
            <BuilderField label={tb.titleLabel} error={showErrors && titleMissing && tb.titleRequired}>
              {(control) => (
                <Input
                  ref={titleRef}
                  {...control}
                  value={form.title}
                  maxLength={255}
                  onChange={(event) => {
                    setTitleEdited(event.target.value !== '');
                    change({ title: event.target.value });
                  }}
                  placeholder={ti.titlePlaceholder}
                  className="h-9 bg-white text-sm shadow-none dark:bg-background"
                />
              )}
            </BuilderField>
            <BuilderField label={tb.descriptionLabel}>
              {(control) => (
                <Textarea
                  {...control}
                  value={form.description}
                  maxLength={2000}
                  onChange={(event) => change({ description: event.target.value })}
                  placeholder={tb.descriptionPlaceholder}
                  className="min-h-[60px] resize-none bg-white text-sm shadow-none dark:bg-background"
                />
              )}
            </BuilderField>
          </BuilderSection>

          <BuilderSection title={tb.dataSource}>
            <BuilderSelect
              ref={appRef}
              label={ti.app}
              value={form.entity}
              placeholder={ti.chooseApp}
              options={catalogue.map(({ app }) => ({ value: app, label: getFirstPartyAppName(app) ?? app, icon: getAppLucideIcon(app) }))}
              onChange={pickApp}
              error={showErrors && !form.entity && ti.appRequired}
            />
            {form.entity && (
              <BuilderSelect
                ref={metricRef}
                label={tb.metricLabel}
                value={form.metric}
                placeholder={tb.chooseMetric}
                options={metrics.map((entry) => ({ value: entry.id, label: nameOf(entry) }))}
                onChange={pickMetric}
                error={showErrors && !form.metric && tb.metricRequired}
              />
            )}
          </BuilderSection>

          <BuilderSection title={tb.timeGrouping}>
            <BuilderSelect label={tb.periodLabel} value={form.timeRange} options={periods} onChange={(timeRange) => change({ timeRange })} />
            <BuilderSelect label={tb.groupByLabel} value={form.groupBy} options={groupings} onChange={(groupBy) => change({ groupBy })} />
            {compares && (
              <BuilderSwitch
                label={t.analytics.compare}
                checked={form.compareWith !== null}
                onChange={(on) => change({ compareWith: on ? INSIGHT_COMPARE_PREVIOUS : null })}
              />
            )}
          </BuilderSection>

          <BuilderSection title={tb.appearance}>
            {!parts && (
              <BuilderSelect
                label={tb.colorLabel}
                value={form.color}
                options={COLORS.map(([value, name]) => ({ value, label: tb.colors[name], swatch: value }))}
                onChange={(color) => change({ color })}
              />
            )}
            {line && <BuilderSwitch label={tb.smoothLines} checked={form.smoothCurve} onChange={(smoothCurve) => change({ smoothCurve })} />}
            {line && form.chartType !== 'line-chart' && (
              <BuilderSwitch label={tb.fillArea} checked={form.fillArea} onChange={(fillArea) => change({ fillArea })} />
            )}
            {(line || parts) && (
              <BuilderSwitch
                label={parts ? ti.showLabels : tb.showDataPoints}
                checked={form.showDataLabels}
                onChange={(showDataLabels) => change({ showDataLabels })}
              />
            )}
            {parts && <BuilderSwitch label={tb.showLegend} checked={form.showLegend} onChange={(showLegend) => change({ showLegend })} />}
          </BuilderSection>

          {breakdown && (
            <BuilderSection title={tb.dataOptions}>
              <BuilderSelect
                label={tb.sortOrderLabel}
                value={form.sortOrder}
                options={[
                  { value: 'desc', label: tb.sortOrders.descending, icon: SortDesc },
                  { value: 'asc', label: tb.sortOrders.ascending, icon: SortAsc },
                ]}
                onChange={(sortOrder) => change({ sortOrder: sortOrder as InsightSortOrder })}
              />
              <BuilderSelect
                label={tb.maximumItems}
                value={form.limit === null ? ALL_ROWS : String(form.limit)}
                options={ROW_LIMITS.map((value) => ({
                  value,
                  label: value === ALL_ROWS ? tb.showAll : tb.items.replace('{count}', value),
                }))}
                onChange={(value) => change({ limit: value === ALL_ROWS ? null : Number(value) })}
              />
            </BuilderSection>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-gray-100 px-5 py-3 dark:border-border/50">
          <Button variant="outline" size="sm" onClick={() => router.push(reportPath(report.id))}>
            {tb.close}
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={saveChart.isPending}>
            {saveChart.isPending ? savingLabel : saveLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
