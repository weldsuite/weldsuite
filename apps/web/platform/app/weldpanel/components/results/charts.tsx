/**
 * The two chart shapes the library doesn't have yet, on its `ChartContainer`
 * (recharts) like `charts/time-series-chart.tsx`: bars stacked above and below
 * zero (lifecycle) and several lines with a value formatter (the retention
 * curve per breakdown value). Every other analysis view draws with the
 * library's charts (`ComparisonChart`, `ColumnBars`, `FunnelChart`, …). Rows
 * with a `bucket` show the project's annotations as markers along the bottom
 * (`charts/chart-annotations.tsx`).
 */

import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@weldsuite/ui/components/chart';
import { ChartTooltipRow } from '@weldsuite/ui/components/chart-tooltip-row';
import { cn } from '@weldsuite/ui/lib/utils';
import { formatCompact, formatNumber } from '../../lib/format';
import { ChartAnnotations, annotationChartClick, annotationMarkLines, annotationTooltipActive } from '../charts/chart-annotations';

export interface ExploreSeries {
  key: string;
  label: string;
  /** CSS color; defaults to the chart palette by position. */
  color?: string;
}

/** A row of a chart; `bucket` (the start of its hour, day, week or month) places annotations on a chart over dates. */
export type ExploreDatum = { label: string; bucket?: string } & Record<string, string | number | null>;

export function paletteColor(index: number): string {
  return `var(--chart-${(index % 5) + 1})`;
}

function chartConfig(series: readonly ExploreSeries[]): ChartConfig {
  return Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, color: s.color ?? paletteColor(i) }]));
}

function tooltip(series: readonly ExploreSeries[], format: (value: number) => string, active?: boolean) {
  return (
    <ChartTooltip
      active={active}
      content={
        <ChartTooltipContent
          formatter={(value, name, item) => (
            <ChartTooltipRow label={series.find((s) => s.key === name)?.label ?? String(name)} color={item.color} value={format(Number(value))} />
          )}
        />
      }
    />
  );
}

interface CartesianProps {
  data: ExploreDatum[];
  series: ExploreSeries[];
  locale: string;
  className?: string;
  /** Tooltip and axis text; numbers by default. */
  format?: (value: number) => string;
  /** Axis ticks when they differ from the tooltip (compact numbers by default). */
  axisFormat?: (value: number) => string;
  legend?: boolean;
}

interface BarProps extends CartesianProps {
  /** Stack the series on one bar per category (lifecycle draws dormant below zero). */
  stacked?: boolean;
}

/** Bars over categories (buckets, periods). */
export function CategoryBarChart({ data, series, locale, className, format, axisFormat, legend, stacked = false }: Readonly<BarProps>) {
  const fmt = format ?? ((v: number) => formatNumber(v, locale));
  return (
    <ChartAnnotations rows={data}>
      {(annotations) => (
        <ChartContainer config={chartConfig(series)} className={cn('aspect-auto h-64 w-full', annotations.onPickIndex && 'cursor-crosshair', className)}>
          <BarChart data={data} margin={{ left: 0, right: 8, top: 8 }} stackOffset={stacked ? 'sign' : undefined} onClick={annotationChartClick(annotations, data)}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
            <YAxis tickLine={false} axisLine={false} width={44} tickFormatter={axisFormat ?? ((v: number) => formatCompact(v, locale))} />
            {tooltip(series, fmt, annotationTooltipActive(annotations))}
            {(legend ?? series.length > 1) && <ChartLegend content={<ChartLegendContent />} />}
            {stacked && <ReferenceLine y={0} stroke="var(--border)" />}
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} stackId={stacked ? 'stack' : undefined} fill={`var(--color-${s.key})`} radius={stacked ? 0 : [3, 3, 0, 0]} isAnimationActive={false} />
            ))}
            {annotationMarkLines(annotations)}
          </BarChart>
        </ChartContainer>
      )}
    </ChartAnnotations>
  );
}

export interface ChartReferenceLine {
  y: number;
  label: string;
  color: string;
}

interface LineProps extends CartesianProps {
  referenceLines?: ChartReferenceLine[];
  /** Fixed y range, e.g. `[0, 1]` for shares. */
  yDomain?: [number, number];
}

/** Lines over categories with a value formatter (percentages, milliseconds). */
export function ValueLineChart({ data, series, locale, className, format, axisFormat, legend, referenceLines = [], yDomain }: Readonly<LineProps>) {
  const fmt = format ?? ((v: number) => formatNumber(v, locale));
  return (
    <ChartAnnotations rows={data}>
      {(annotations) => (
        <ChartContainer config={chartConfig(series)} className={cn('aspect-auto h-64 w-full', annotations.onPickIndex && 'cursor-crosshair', className)}>
          <LineChart data={data} margin={{ left: 0, right: 8, top: 8 }} onClick={annotationChartClick(annotations, data)}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
            <YAxis tickLine={false} axisLine={false} width={52} domain={yDomain} tickFormatter={axisFormat ?? fmt} />
            {tooltip(series, fmt, annotationTooltipActive(annotations))}
            {(legend ?? series.length > 1) && <ChartLegend content={<ChartLegendContent />} />}
            {referenceLines.map((line) => (
              <ReferenceLine key={line.label} y={line.y} stroke={line.color} strokeDasharray="4 4" label={{ value: line.label, position: 'insideTopRight', fontSize: 11, fill: line.color }} />
            ))}
            {series.map((s) => (
              <Line key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} dot={data.length <= 2} isAnimationActive={false} connectNulls />
            ))}
            {annotationMarkLines(annotations)}
          </LineChart>
        </ChartContainer>
      )}
    </ChartAnnotations>
  );
}
