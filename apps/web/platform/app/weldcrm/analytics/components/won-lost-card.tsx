import type { ComponentProps } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, XAxis, YAxis } from 'recharts';
import type { AnalyticsSeries } from '@weldsuite/app-api-client/schemas/analytics';
import {
  ChartContainer,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@weldsuite/ui/components/chart';
import { ChartTooltipRow } from '@weldsuite/ui/components/chart-tooltip-row';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { formatAxisTick, formatBucketStart, formatCount, numericValue } from '@/components/analytics/analytics-format';

export interface WonLostCardProps {
  won: AnalyticsSeries;
  lost: AnalyticsSeries;
  title: string;
  wonLabel: string;
  lostLabel: string;
  locale: string;
}

/**
 * The deals won and lost over time: per bucket the deals closed as one stacked
 * bar, won at the bottom. Screen readers get the same numbers as a table.
 */
export function WonLostCard({ won, lost, title, wonLabel, lostLabel, locale }: Readonly<WonLostCardProps>) {
  // Both series come from one answer, over the same buckets.
  const lostAt = new Map(lost.points.map((point) => [point.start, numericValue(point.value, null) ?? 0]));
  const data = won.points.map((point) => ({
    start: point.start,
    label: formatBucketStart(locale, won.bucket, point.start),
    won: numericValue(point.value, null) ?? 0,
    lost: lostAt.get(point.start) ?? 0,
  }));
  const config = {
    won: { label: wonLabel, color: 'var(--chart-1)' },
    lost: { label: lostLabel, color: 'var(--chart-5)' },
  } satisfies ChartConfig;
  const tooltipRow: NonNullable<ComponentProps<typeof ChartTooltipContent>['formatter']> = (value, name, item) => (
    <ChartTooltipRow
      label={name === 'lost' ? lostLabel : wonLabel}
      value={formatCount(locale, Number(value))}
      color={item.color}
      swatch="square"
    />
  );

  return (
    <SectionCard title={title}>
      <figure aria-label={title} className="m-0">
        <ChartContainer config={config} className="h-[240px] w-full">
          <BarChart accessibilityLayer data={data}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
            <YAxis
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              width={40}
              tickFormatter={(value: number) => formatAxisTick(locale, 'count', value, null)}
            />
            <ChartTooltip content={<ChartTooltipContent formatter={tooltipRow} />} />
            {/* In the order of the bars, not the alphabet. */}
            <Legend itemSorter={null} content={<ChartLegendContent />} />
            {/* The card-coloured stroke keeps a gap between the two parts of a bar. */}
            <Bar dataKey="won" stackId="closed" fill="var(--color-won)" stroke="var(--card)" strokeWidth={1} maxBarSize={24} radius={2} />
            <Bar dataKey="lost" stackId="closed" fill="var(--color-lost)" stroke="var(--card)" strokeWidth={1} maxBarSize={24} radius={2} />
          </BarChart>
        </ChartContainer>
        <table className="sr-only">
          <caption>{title}</caption>
          <thead>
            <tr>
              <td />
              <th scope="col">{wonLabel}</th>
              <th scope="col">{lostLabel}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.start}>
                <th scope="row">{row.label}</th>
                <td>{formatCount(locale, row.won)}</td>
                <td>{formatCount(locale, row.lost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </figure>
    </SectionCard>
  );
}
