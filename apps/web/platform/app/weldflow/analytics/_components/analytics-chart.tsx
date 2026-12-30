import { memo, useEffect, useReducer, useRef, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  RadialBar,
  RadialBarChart,
  Tooltip,
  XAxis,
  YAxis,
  type PieLabelRenderProps,
} from 'recharts';
import { ChartContainer, type ChartConfig } from '@weldsuite/ui/components/chart';
import type { ChartDataPoint } from '@/app/weldflow/lib/api-client';
import { formatMetricValue, metricUnit } from '../lib/metric-units';

const PALETTE = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6'];

// Recharts' own tooltip is white, which hides its label in dark mode.
const TOOLTIP_STYLE = {
  backgroundColor: 'var(--popover)',
  borderColor: 'var(--border)',
  borderRadius: 'var(--radius-md)',
  color: 'var(--popover-foreground)',
};
// Colours come from the props, not a series config; the container is here for its theme styling.
const CHART_CONFIG: ChartConfig = {};

/** A point of a chart that can have gaps, or the previous period next to it (WeldInsights). */
export type AnalyticsChartPoint = {
  label: string;
  /** `null` leaves a gap. */
  value: number | null;
  previous?: number | null;
  fill?: string;
};

export interface AnalyticsChartViewProps {
  points: (ChartDataPoint | AnalyticsChartPoint)[];
  /** Builder chart type id, e.g. `area-chart`, `bar-mixed`, `pie-donut`, `radar-lines`. */
  chartType: string;
  /** Metric id; percentage metrics get a % unit on axes, tooltips and labels. */
  metric?: string;
  /** Writes a value in the tooltip, instead of the metric's unit. Keep it stable: a new one draws the chart again. */
  formatValue?: (value: unknown) => string;
  /** The same for the value axis, where there is little room; `formatValue` when left out. */
  formatTick?: (value: unknown) => string;
  /** What the values are called in the tooltip. */
  valueLabel?: string;
  /** What the points' `previous` values are called; an area chart draws them as a dashed line when this is given. */
  previousLabel?: string;
  color: string;
  showLegend?: boolean;
  smoothCurve?: boolean;
  fillArea?: boolean;
  showDataLabels?: boolean;
  /** Off while the chart is being resized: it would replay its animation at every size. */
  animated?: boolean;
  /** Sizing of the chart container. */
  className?: string;
}

function pieLabel(props: PieLabelRenderProps): string {
  return `${props.name ?? ''} ${((props.percent ?? 0) * 100).toFixed(0)}%`;
}

/** What every chart variant below needs; the view resolves it once. */
interface ChartParts {
  props: AnalyticsChartViewProps;
  type: string;
  isAnimationActive: 'auto' | false;
  formatValue: (value: unknown) => string;
  formatTick: (value: unknown) => string;
}

function areaChart({ props, formatValue, formatTick, isAnimationActive }: Readonly<ChartParts>) {
  const { points, color, valueLabel, previousLabel, smoothCurve = true, fillArea = true, showDataLabels = false } = props;
  const curve = smoothCurve ? 'monotone' : 'linear';
  return (
    <AreaChart data={points} margin={{ left: 12, right: 12 }}>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
      <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 12 }} tickFormatter={formatTick} />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={formatValue} />
      {previousLabel && (
        <Area
          dataKey="previous"
          name={previousLabel}
          type={curve}
          stroke="var(--muted-foreground)"
          strokeWidth={1.5}
          strokeDasharray="4 4"
          fill="transparent"
          isAnimationActive={isAnimationActive}
        />
      )}
      <Area
        dataKey="value"
        name={valueLabel}
        type={curve}
        stroke={color}
        strokeWidth={2}
        fill={fillArea ? color : 'transparent'}
        fillOpacity={fillArea ? 0.2 : 0}
        dot={showDataLabels}
        isAnimationActive={isAnimationActive}
      />
    </AreaChart>
  );
}

function pieChart({ props, type, formatValue, isAnimationActive }: Readonly<ChartParts>) {
  const { points, showLegend = false, showDataLabels = false } = props;
  return (
    <PieChart>
      <Pie
        data={points}
        dataKey="value"
        nameKey="label"
        innerRadius={type.includes('donut') ? '36%' : 0}
        outerRadius="64%"
        label={showDataLabels ? pieLabel : false}
        isAnimationActive={isAnimationActive}
      >
        {points.map((point, index) => (
          <Cell key={point.label} fill={point.fill || PALETTE[index % PALETTE.length]} />
        ))}
      </Pie>
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={formatValue} />
      {showLegend && <Legend />}
    </PieChart>
  );
}

function radarChart({ props, formatValue, isAnimationActive }: Readonly<ChartParts>) {
  const { points, color, valueLabel } = props;
  return (
    <RadarChart data={points}>
      <PolarGrid />
      <PolarAngleAxis dataKey="label" tick={{ fontSize: 12 }} />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={formatValue} />
      <Radar dataKey="value" name={valueLabel} stroke={color} fill={color} fillOpacity={0.3} isAnimationActive={isAnimationActive} />
    </RadarChart>
  );
}

function radialChart({ props, formatValue, isAnimationActive }: Readonly<ChartParts>) {
  const { points, showLegend = false, showDataLabels = false } = props;
  return (
    <RadialBarChart
      // The legend reads each ring's `name`.
      data={points.map((p, i) => ({ ...p, name: p.label, fill: p.fill || PALETTE[i % PALETTE.length] }))}
      innerRadius="20%"
      outerRadius="90%"
    >
      <RadialBar
        dataKey="value"
        background
        label={showDataLabels ? { position: 'insideStart', fill: '#fff' } : false}
        isAnimationActive={isAnimationActive}
      />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={formatValue} />
      {showLegend && <Legend />}
    </RadialBarChart>
  );
}

function barChart({ props, type, formatValue, formatTick, isAnimationActive }: Readonly<ChartParts>) {
  const { points, color, valueLabel } = props;
  const horizontalBars = type.includes('mixed');
  return (
    <BarChart data={points} layout={horizontalBars ? 'vertical' : 'horizontal'}>
      {/* Grid lines run across the value axis only. */}
      <CartesianGrid horizontal={!horizontalBars} vertical={horizontalBars} />
      {horizontalBars ? (
        <>
          <XAxis type="number" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} tickFormatter={formatTick} />
          <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} width={90} />
        </>
      ) : (
        <>
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 12 }} tickFormatter={formatTick} />
        </>
      )}
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={formatValue} />
      <Bar dataKey="value" name={valueLabel} fill={color} radius={4} isAnimationActive={isAnimationActive} />
    </BarChart>
  );
}

/**
 * The chart's box. recharts draws a new size a frame or more after the box got
 * it, so the chart would shake while it is resized. This draws it in that frame.
 */
export function ChartBox({
  className,
  config = CHART_CONFIG,
  children,
}: Readonly<{ className: string; config?: ChartConfig; children: ReactElement }>) {
  const ref = useRef<HTMLDivElement>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!ref.current) return;
    // Observers run in the order they were made: recharts' own one just set the new size, and this renders it.
    const observer = new ResizeObserver(() => flushSync(redraw));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  // ChartContainer gives the grid, axis text, radial ring tracks and hover cursor the
  // theme's border and muted colours instead of recharts' light-grey defaults.
  return (
    <ChartContainer ref={ref} config={config} className={`aspect-auto ${className}`}>
      {children}
    </ChartContainer>
  );
}

/**
 * The chart a builder chart type id selects (bar is the fallback). The recharts element itself, not a
 * component around it: ChartContainer has a recharts of its own, which gives the size to its child as props.
 */
function chartFor(parts: ChartParts): ReactElement {
  const { type } = parts;
  if (type.startsWith('area')) return areaChart(parts);
  if (type.startsWith('pie')) return pieChart(parts);
  if (type.startsWith('radar')) return radarChart(parts);
  if (type.startsWith('radial')) return radialChart(parts);
  return barChart(parts);
}

/**
 * The one place that turns chart data into a recharts chart. The builder preview, the
 * workspace report page and the project report page all render through it, so a chart
 * looks the same in the builder as on the report it is saved to. Drawing one takes a
 * while, so it only happens for a change to the chart itself.
 */
export const AnalyticsChartView = memo(function AnalyticsChartView(props: Readonly<AnalyticsChartViewProps>) {
  const { chartType, metric, formatTick, animated = true, className = 'h-72 w-full' } = props;
  const unit = metricUnit(metric);
  const formatValue = props.formatValue ?? ((value: unknown) => formatMetricValue(value, unit));
  const chart = chartFor({
    props,
    type: chartType.toLowerCase(),
    formatValue,
    formatTick: formatTick ?? formatValue,
    isAnimationActive: animated && 'auto',
  });

  return <ChartBox className={className}>{chart}</ChartBox>;
});
