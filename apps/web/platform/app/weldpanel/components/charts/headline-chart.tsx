/**
 * A page's headline chart, as the Overview and the WeldBooks dashboard open:
 * a metric picker over the period's total, the previous period's total next
 * to it in grey, and the line under them against the previous period
 * (`PanelLineChart`'s hero, with the project's annotations). The Overview,
 * its dashboard tiles, Frustration and a page's performance report draw it, so
 * they stay alike.
 */

import type { ReactNode } from 'react';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { MetricPicker } from '@weldsuite/ui/components/metric-picker';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@weldsuite/ui/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import type { ChartReferenceLine } from '@weldsuite/ui/components/comparison-chart';
import { PanelLineChart, type PanelLinePoint } from './panel-line-chart';

interface HeadlineChartProps<T extends string> {
  /** What the chart can show, picked in the headline. */
  metrics: ReadonlyArray<{ value: T; label: string }>;
  metric: T;
  onMetricChange: (metric: T) => void;
  /** The period's total (or a value with its rating badge), and the line under it ("Nov 3 – Dec 2, 2026"). */
  value: ReactNode;
  note?: ReactNode;
  /** The previous period's total and its line; absent when the page doesn't compare. */
  previous?: { value: string; note?: ReactNode } | null;
  points: PanelLinePoint[];
  formatValue: (value: number) => string;
  formatAxisValue: (value: number) => string;
  loading?: boolean;
  /** Instead of the chart when there are no points. */
  emptyText: ReactNode;
  /** Lines across the chart at fixed values (performance's good and poor thresholds). */
  referenceLines?: ChartReferenceLine[];
  /** The chart's size; 200px high by default. */
  className?: string;
}

export function HeadlineChart<T extends string>({
  metrics,
  metric,
  onMetricChange,
  value,
  note,
  previous,
  points,
  formatValue,
  formatAxisValue,
  loading = false,
  emptyText,
  referenceLines,
  className,
}: Readonly<HeadlineChartProps<T>>) {
  const { t } = useI18n();
  const previousLabel = t.weldpanel.analytics.common.previous;
  const label = metrics.find((m) => m.value === metric)?.label ?? '';
  const chartClass = cn('aspect-auto h-[200px] w-full', className);

  let chart = (
    <PanelLineChart
      variant="hero"
      points={points}
      label={label}
      compareLabel={previousLabel}
      formatValue={formatValue}
      formatAxisValue={formatAxisValue}
      referenceLines={referenceLines}
      className={chartClass}
    />
  );
  if (loading) chart = <Skeleton className={chartClass} />;
  else if (points.length === 0) chart = <EmptyText>{emptyText}</EmptyText>;

  return (
    <div className="min-w-0 space-y-6">
      <FigureRow
        columns="auto"
        loading={loading}
        items={[
          { key: 'current', label: <MetricPicker options={metrics} value={metric} onValueChange={onMetricChange} />, value, note },
          ...(previous ? [{ key: 'previous', label: previousLabel, value: previous.value, note: previous.note, tone: 'muted' as const }] : []),
        ]}
      />
      {chart}
    </div>
  );
}
