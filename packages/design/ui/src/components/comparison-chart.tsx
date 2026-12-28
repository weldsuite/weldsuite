/**
 * The line chart of Stripe's dashboard, on the shadcn chart container: the
 * period as a solid 2px line, the comparison as a dashed grey one, straight
 * segments (no smoothing, no area fill) and only the first and last x label,
 * pinned to the chart's edges (one label when both read the same).
 *
 * - `hero` is a page's headline chart: no y axis and no grid, just the baseline.
 * - `card` is a dashboard card's chart: light horizontal grid lines with the
 *   y labels on the right, at round values (€0, €10K, €20K, €30K).
 *
 * A point without a value is a gap, so a running total stops at "now".
 * All-zero figures draw flat lines on the zero line.
 *
 * The period can also draw as an `area` (the line over a soft fill) or as
 * `bar`s, in any colour. Bars keep the dashed comparison line, drawn over
 * them, so each period is one wide bar rather than half of a pair.
 *
 * The tooltip follows the pointer (`FollowingTooltip`) with a row per series
 * (`ChartTooltipRow`). The chart holds no text of its own: names come in as
 * labels and every value goes through the formatters it is given.
 */

import { useId, useMemo, type ReactElement } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@weldsuite/ui/components/chart';
import { ChartTooltipRow } from '@weldsuite/ui/components/chart-tooltip-row';
import { FOLLOWING_TOOLTIP_PROPS, FollowingTooltip } from '@weldsuite/ui/components/following-tooltip';
import { niceTicks } from '@weldsuite/ui/lib/nice-ticks';

export const CURRENT_COLOR = 'var(--chart-1)';
export const COMPARISON_COLOR = 'var(--muted-foreground)';
/** Both axes' labels: the page's caption style (muted, 12px), digits of one width so the y labels line up. */
const AXIS_LABEL = 'fill-muted-foreground text-xs tabular-nums';
/**
 * A 1px rule's y, moved to the middle of a pixel row. Centred anywhere else a
 * 1px stroke is anti-aliased over two rows: on a whole y (8, 220) as two dim
 * rows, on y = 78.67 as one brighter row, so the grid lines looked unequal.
 * Centred on a row (7.5, 78.5) each fills exactly one row (two at 2x).
 * `shape-rendering: crispEdges` does not change this in Chrome.
 */
const onPixelRow = (y: number) => Math.round(y - 0.5) + 0.5;
/** Recharts' tick size (6) and our tick margin (8) between the plot and a y label, plus 2px of slack. */
const Y_LABEL_OFFSET = 16;

/** One x position: the period's value and, when there is one, the value it is compared with. */
export interface ComparisonPoint {
  /** The period's key, such as `2026-10`; the formatters turn it into text. */
  month: string;
  /** Leave it out for a gap. */
  value?: number;
  /** The key of the period it is compared with, such as `2025-10`. */
  compareMonth?: string;
  compareValue?: number;
}

/**
 * What a click on the plot reports: the index of the point under the pointer,
 * empty for a click off the data.
 */
export interface ChartClickState {
  activeTooltipIndex?: number | string | null;
}

/** Where a reference line sits in the plot, in pixels, once the chart has laid out. */
export interface ChartLineBox {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/**
 * A line across the plot, which the chart draws itself, so a caller needs no
 * Recharts of its own to mark a date or a threshold.
 */
export interface ChartReferenceLine {
  key: string;
  /** A vertical line at a point (its `month`), such as a marker on a date. */
  x?: string;
  /** A horizontal line at a value, such as a threshold. It is kept in view. */
  y?: number;
  stroke: string;
  strokeDasharray?: string;
  /** A name in the line's top left corner. */
  label?: string;
  /** Draws something of its own at the line instead of `label`, such as a badge: an SVG element. */
  renderLabel?: (box: ChartLineBox) => ReactElement<SVGElement>;
}

function referenceLabel({ label, renderLabel }: ChartReferenceLine) {
  if (renderLabel) return (props: { viewBox?: ChartLineBox }) => renderLabel(props.viewBox ?? {});
  if (label) return { value: label, position: 'insideTopLeft' as const, fontSize: 11, fill: 'var(--muted-foreground)' };
  return undefined;
}

/** The end labels are pinned to the chart's edges; a lone point's sits under it, in the middle. */
function tickAnchor(index: number, points: number): 'start' | 'middle' | 'end' {
  if (points === 1) return 'middle';
  return index === 0 ? 'start' : 'end';
}

export interface ComparisonChartProps {
  points: ComparisonPoint[];
  variant: 'hero' | 'card';
  /** The period's name, for assistive tech and the chart config. */
  label: string;
  /** The comparison's name. */
  compareLabel: string;
  /** The text under each x end, from a point's `month`: "Dec 2025". */
  formatTick: (month: string) => string;
  /** A y-axis label (cards only), short: "€30K". */
  formatAxisValue: (value: number) => string;
  /** A value in the tooltip, in full: "€30,120.00". */
  formatValue: (value: number) => string;
  /** A row's period in the tooltip, from its `month` or `compareMonth`: "October 2026". */
  formatPeriod: (month: string) => string;
  className?: string;
  /** How the period draws; `line` by default. */
  shape?: 'line' | 'area' | 'bar';
  /** The period's colour; `--chart-1` by default. */
  color?: string;
  /** Lines over the plot: markers on dates (WeldPanel's annotations), thresholds. */
  referenceLines?: ChartReferenceLine[];
  /** A click on the plot, with the point under the pointer. */
  onClick?: (state: ChartClickState) => void;
  /** `false` hides the tooltip, for example while a marker shows its own card. */
  tooltipActive?: boolean;
}

/**
 * The widest of `labels` at the axis labels' 12px in the page's font, so the
 * y-axis gutter fits "€30K" as well as "€ 1,5 mln." or "30.000 €". Recharts'
 * `width="auto"` does not measure custom tick elements.
 */
function useTextWidth(labels: string[]): number {
  const key = labels.join('\n');
  return useMemo(() => {
    const texts = key.split('\n');
    const context = document.createElement('canvas').getContext('2d');
    // Tabular digits run a little wider than the canvas measures; without a canvas, estimate per character.
    if (!context) return Math.max(0, ...texts.map((text) => text.length * 7.5));
    context.font = `12px ${getComputedStyle(document.body).fontFamily}`;
    return Math.ceil(Math.max(0, ...texts.map((text) => context.measureText(text).width * 1.1)));
  }, [key]);
}

export function ComparisonChart({
  points,
  variant,
  label,
  compareLabel,
  formatTick,
  formatAxisValue,
  formatValue,
  formatPeriod,
  className,
  shape = 'line',
  color = CURRENT_COLOR,
  referenceLines = [],
  onClick,
  tooltipActive,
}: Readonly<ComparisonChartProps>) {
  const fillId = `fill-${useId().replace(/:/g, '')}`;
  const config = {
    value: { label, color },
    compareValue: { label: compareLabel, color: COMPARISON_COLOR },
  } satisfies ChartConfig;
  const first = points[0]?.month;
  const last = points[points.length - 1]?.month;
  // One point, or both ends in the same period ("Dec 27"): one label, not the same one twice.
  const oneTick = first !== undefined && last !== undefined && (first === last || formatTick(first) === formatTick(last));
  const xTicks = [first, oneTick ? undefined : last].filter((key) => key !== undefined);
  const hasComparison = points.some((p) => p.compareValue !== undefined);
  const card = variant === 'card';
  // A threshold counts as a value, so the grid's ticks reach it.
  const values = [...points.flatMap((p) => [p.value ?? 0, p.compareValue ?? 0]), ...referenceLines.flatMap((line) => (line.y === undefined ? [] : [line.y]))];
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const yLabelWidth = useTextWidth(ticks.map((t) => formatAxisValue(t)));
  const domainMin = ticks[0];
  const domainMax = ticks[ticks.length - 1] || 1;

  // The card's lines at its ticks, the hero's single baseline under the plot; each on a pixel row.
  const gridLines = ({ offset }: { offset: { top?: number; height?: number } }) => {
    const top = offset.top ?? 0;
    const height = offset.height ?? 0;
    if (!card) return [onPixelRow(top + height)];
    return ticks.map((t) => onPixelRow(top + (height * (domainMax - t)) / (domainMax - domainMin)));
  };

  return (
    <ChartContainer config={config} className={className}>
      <ComposedChart
        accessibilityLayer
        data={points}
        margin={{ top: 8, left: 0, right: 0, bottom: 0 }}
        barCategoryGap="15%"
        maxBarSize={56}
        onClick={onClick}
      >
        <CartesianGrid vertical={false} stroke="var(--border)" horizontalCoordinatesGenerator={gridLines} />
        <YAxis
          hide={!card}
          orientation="right"
          width={card ? yLabelWidth + Y_LABEL_OFFSET : 0}
          ticks={card ? ticks : undefined}
          interval={0}
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tick={({ x, y, payload }: { x: number; y: number; payload: { value: number } }) => (
            <text x={x} y={y} dy="0.355em" textAnchor="start" className={AXIS_LABEL}>
              {formatAxisValue(payload.value)}
            </text>
          )}
          domain={
            card ? [domainMin, domainMax] : [(min: number) => Math.min(0, min), (max: number) => (max > 0 ? max : 1)]
          }
        />
        <XAxis
          dataKey="month"
          ticks={xTicks}
          interval={0}
          tickLine={false}
          // The hero's baseline is a grid line, so it sits on a pixel row like the card's.
          axisLine={false}
          tick={({ x, y, payload, index }: { x: number; y: number; payload: { value: string }; index: number }) => (
            <text x={x} y={y + 14} textAnchor={tickAnchor(index, points.length)} className={AXIS_LABEL}>
              {formatTick(payload.value)}
            </text>
          )}
        />
        <ChartTooltip
          {...FOLLOWING_TOOLTIP_PROPS}
          active={tooltipActive}
          cursor={shape === 'bar' ? { fill: 'var(--muted)', opacity: 0.6 } : { stroke: 'var(--border)' }}
          content={(props) => (
            <FollowingTooltip active={props.active} coordinate={props.coordinate}>
              <ChartTooltipContent
                active={props.active}
                // The dashed line is drawn first so it sits under the solid one; list the period first anyway.
                // (Recharts' `itemSorter` only applies to its own default content.)
                payload={[...(props.payload ?? [])].sort((a, b) => Number(b.dataKey === 'value') - Number(a.dataKey === 'value'))}
                hideLabel
                formatter={(value, name, item) => {
                  const point = item.payload as ComparisonPoint;
                  const isCurrent = name === 'value';
                  return (
                    <ChartTooltipRow
                      label={formatPeriod((isCurrent ? point.month : point.compareMonth) ?? '')}
                      color={isCurrent ? color : COMPARISON_COLOR}
                      dashed={!isCurrent}
                      value={formatValue(Number(value))}
                    />
                  );
                }}
              />
            </FollowingTooltip>
          )}
        />
        {shape === 'area' && (
          <defs>
            <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-value)" stopOpacity={0.25} />
              <stop offset="100%" stopColor="var(--color-value)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
        )}
        {shape === 'bar' && (
          <Bar dataKey="value" fill="var(--color-value)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        )}
        {hasComparison && (
          <Line
            dataKey="compareValue"
            type="linear"
            stroke="var(--color-compareValue)"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={false}
            activeDot={{ r: 3, fill: COMPARISON_COLOR, stroke: 'var(--background)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
        )}
        {shape === 'area' && (
          <Area
            dataKey="value"
            type="linear"
            stroke="var(--color-value)"
            strokeWidth={2}
            fill={`url(#${fillId})`}
            dot={false}
            activeDot={{ r: 4, fill: color, stroke: 'var(--background)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
        )}
        {shape === 'line' && (
          <Line
            dataKey="value"
            type="linear"
            stroke="var(--color-value)"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, fill: color, stroke: 'var(--background)', strokeWidth: 2 }}
            isAnimationActive={false}
          />
        )}
        {referenceLines.map((line) => (
          <ReferenceLine
            key={line.key}
            x={line.x}
            y={line.y}
            stroke={line.stroke}
            strokeDasharray={line.strokeDasharray}
            ifOverflow="extendDomain"
            label={referenceLabel(line)}
          />
        ))}
      </ComposedChart>
    </ChartContainer>
  );
}
