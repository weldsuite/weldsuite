/**
 * One line (or bars) over buckets or periods, against the previous period
 * when there is one: the library's `ComparisonChart`, as the overview draws
 * it, with the project's annotations as markers along the bottom when the
 * points carry their `bucket`. Thresholds and other fixed lines come in as
 * `referenceLines`, which the library chart draws itself: a recharts
 * `ReferenceLine` from this app would draw nothing in it (the library has its
 * own copy of Recharts).
 *
 * Several lines at once (more events, a breakdown) still use
 * `TimeSeriesChart` until the library has a chart for them.
 */

import { useMemo } from 'react';
import { ComparisonChart, type ChartReferenceLine, type ComparisonPoint } from '@weldsuite/ui/components/comparison-chart';
import { cn } from '@weldsuite/ui/lib/utils';
import { ChartAnnotations, annotationChartClick, annotationReferenceLines, annotationTooltipActive } from './chart-annotations';

export interface PanelLinePoint {
  /** The x label ("Nov 3", "Week 2"). */
  label: string;
  /** The start of the hour, day, week or month it counts; places annotations. */
  bucket?: string;
  value: number | null;
  /** The same point in the previous period, and its label. */
  previous?: number | null;
  previousLabel?: string;
}

interface PanelLineChartProps {
  points: PanelLinePoint[];
  /** The line's name ("Signed up") and the previous period's. */
  label: string;
  compareLabel: string;
  formatValue: (value: number) => string;
  formatAxisValue: (value: number) => string;
  shape?: 'line' | 'bar' | 'area';
  /** `hero` for a page's headline chart (no grid), `card` otherwise. */
  variant?: 'hero' | 'card';
  className?: string;
  /** Fixed lines over the plot, such as thresholds. */
  referenceLines?: ChartReferenceLine[];
}

export function PanelLineChart({
  points,
  label,
  compareLabel,
  formatValue,
  formatAxisValue,
  shape = 'line',
  variant = 'card',
  className,
  referenceLines = [],
}: Readonly<PanelLineChartProps>) {
  // The chart's x is a unique key per point: the bucket where there is one, else the label.
  const keyed = useMemo(() => points.map((point, index) => ({ ...point, key: point.bucket ?? `${index}:${point.label}` })), [points]);
  const labelOf = useMemo(() => new Map(keyed.map((p) => [p.key, p.label])), [keyed]);
  const previousLabelOf = useMemo(() => new Map(keyed.map((p) => [`prev:${p.key}`, p.previousLabel ?? p.label])), [keyed]);
  const data = useMemo<ComparisonPoint[]>(
    () =>
      keyed.map((p) => ({
        month: p.key,
        value: p.value ?? undefined,
        ...(p.previous === undefined || p.previous === null ? {} : { compareMonth: `prev:${p.key}`, compareValue: p.previous }),
      })),
    [keyed],
  );
  const rows = useMemo(() => keyed.map((p) => ({ label: p.key, bucket: p.bucket })), [keyed]);
  const tick = (key: string) => labelOf.get(key) ?? previousLabelOf.get(key) ?? key;

  return (
    <ChartAnnotations rows={rows}>
      {(annotations) => {
        const onClick = annotationChartClick(annotations, rows);
        return (
          <ComparisonChart
            variant={variant}
            shape={shape}
            points={data}
            label={label}
            compareLabel={compareLabel}
            formatTick={tick}
            formatPeriod={tick}
            formatAxisValue={formatAxisValue}
            formatValue={formatValue}
            onClick={onClick}
            tooltipActive={annotationTooltipActive(annotations)}
            className={cn('aspect-auto h-64 w-full', onClick && 'cursor-crosshair', className)}
            referenceLines={[...referenceLines, ...annotationReferenceLines(annotations)]}
          />
        );
      }}
    </ChartAnnotations>
  );
}
