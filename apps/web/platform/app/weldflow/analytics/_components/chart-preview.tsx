import { useQuery } from '@tanstack/react-query';
import { analyticsApi, type ChartDataPoint } from '@/app/weldflow/lib/api-client';
import { useI18n } from '@/lib/i18n/provider';
import { AnalyticsChartView } from './analytics-chart';

export interface ChartPreviewQuery {
  entity: string;
  metric: string;
  timeRange: string;
  groupBy: string;
  aggregation: string;
  sortOrder: string;
  limit?: number;
  /** Project builders scope the preview like the saved project report will be. */
  projectId?: string;
}

/** Loads the real data for the chart being configured in the builder. */
export function useChartPreviewData(reportId: string | null, query: ChartPreviewQuery) {
  const { entity, metric, timeRange, groupBy, aggregation, sortOrder, limit, projectId } = query;
  return useQuery({
    queryKey: ['weldflow', 'analytics', 'chart-preview', reportId, entity, metric, timeRange, groupBy, aggregation, sortOrder, limit, projectId],
    queryFn: async () => {
      const result = await analyticsApi.getChartsData(reportId ?? '', [
        { chartId: 'preview', entity, metric, timeRange, groupBy, aggregation, sortOrder, limit, projectId },
      ]);
      if (!result.success) throw new Error(result.error || 'Failed to load preview data');
      return result.data?.preview ?? [];
    },
    enabled: !!reportId && !!entity && !!metric,
    staleTime: 30_000,
  });
}

interface ChartPreviewProps {
  reportId: string | null;
  query: ChartPreviewQuery;
  chartType: string;
  color: string;
  showLegend: boolean;
  smoothCurve: boolean;
  fillArea: boolean;
  showDataLabels: boolean;
}

function Message({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="flex h-72 items-center justify-center text-sm text-muted-foreground text-center px-6">{children}</div>;
}

// Made-up values for the sample chart: a week that rises with a dip, and one with
// losses for the negative bar chart.
const SAMPLE_VALUES = [12, 19, 15, 26, 22, 31, 28];
const SAMPLE_WITH_NEGATIVES = [12, -8, 15, -14, 22, 9, -5];

/**
 * Sample points that show what a chart type looks like before any data is picked:
 * a week, labelled with the weekday names of the reader's language. Pie, radial and
 * radar charts get the five working days, so the slices and rings stay readable.
 */
export function sampleChartPoints(chartType: string, language: string): ChartDataPoint[] {
  const type = chartType.toLowerCase();
  const values = type.includes('negative') ? SAMPLE_WITH_NEGATIVES : SAMPLE_VALUES;
  const shown = type.startsWith('pie') || type.startsWith('radial') || type.startsWith('radar') ? values.slice(0, 5) : values;
  const weekday = new Intl.DateTimeFormat(language, { weekday: 'short', timeZone: 'UTC' });
  // 1 January 2024 is a Monday.
  return shown.map((value, day) => ({ label: weekday.format(new Date(Date.UTC(2024, 0, 1 + day))), value }));
}

/** Preview of the chart being built, drawn from the workspace's real data (sample data until a metric is picked). */
export function ChartPreview({
  reportId,
  query,
  chartType,
  color,
  showLegend,
  smoothCurve,
  fillArea,
  showDataLabels,
}: Readonly<ChartPreviewProps>) {
  const { t, language } = useI18n();
  const { data, isLoading, isError } = useChartPreviewData(reportId, query);

  // Before any data is picked, the chart type is drawn with sample values, so the
  // picker's choice can be seen right away.
  if (!query.entity || !query.metric) {
    return (
      <AnalyticsChartView
        points={sampleChartPoints(chartType, language)}
        chartType={chartType}
        color={color}
        showLegend={showLegend}
        smoothCurve={smoothCurve}
        fillArea={fillArea}
        showDataLabels={showDataLabels}
      />
    );
  }
  if (isLoading) return <Message>{t.projects.analyticsReports.loadingData}</Message>;
  if (isError) return <Message>{t.projects.analyticsBuilder.previewFailed}</Message>;

  const points: ChartDataPoint[] = data ?? [];
  if (points.length === 0) return <Message>{t.projects.analyticsReports.noDataAvailable}</Message>;

  return (
    <AnalyticsChartView
      points={points}
      chartType={chartType}
      metric={query.metric}
      color={color}
      showLegend={showLegend}
      smoothCurve={smoothCurve}
      fillArea={fillArea}
      showDataLabels={showDataLabels}
    />
  );
}

