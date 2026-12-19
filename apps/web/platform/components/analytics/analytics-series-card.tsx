import type { ComponentProps } from 'react';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import type { AnalyticsSeries } from '@weldsuite/app-api-client/schemas/analytics';
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@weldsuite/ui/components/chart';
import { ChartTooltipRow } from '@weldsuite/ui/components/chart-tooltip-row';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import {
  formatAxisTick,
  formatBucketStart,
  formatNumeric,
  numericValue,
  primaryCurrency,
} from './analytics-format';

export interface AnalyticsSeriesCardProps {
  series: AnalyticsSeries;
  /** The metric's label. */
  label: string;
  /** The metric's value kind (count, money, ratio, duration). */
  kind: 'count' | 'money' | 'ratio' | 'duration';
  locale: string;
  /** `t.analytics.previousPeriod`. */
  previousLabel: string;
  /** `t.analytics.chartLabel`, with `{metric}`. */
  chartLabel: string;
}

type TooltipFormatter = NonNullable<ComponentProps<typeof ChartTooltipContent>['formatter']>;

/** The tooltip's row for each line: this period, or the previous one dashed. */
function tooltipRows(labels: { current: string; previous: string }, format: (value: number | null) => string): TooltipFormatter {
  return function tooltipRow(value, name, item) {
    return (
      <ChartTooltipRow
        label={name === 'previous' ? labels.previous : labels.current}
        value={format(typeof value === 'number' ? value : null)}
        color={item.color}
        dashed={name === 'previous'}
      />
    );
  };
}

/**
 * A metric over time as a line chart, the previous period dashed under it, in
 * a `SectionCard`. Screen readers get the same numbers as a table.
 */
export function AnalyticsSeriesCard({ series, label, kind, locale, previousLabel, chartLabel }: Readonly<AnalyticsSeriesCardProps>) {
  const currency = primaryCurrency([...series.points.map((point) => point.value), ...(series.previous ?? []).map((point) => point.value)]);
  const data = series.points.map((point, index) => {
    const before = series.previous?.[index];
    return {
      label: formatBucketStart(locale, series.bucket, point.start),
      current: numericValue(point.value, currency),
      previous: before ? numericValue(before.value, currency) : null,
    };
  });
  const config = {
    current: { label, color: 'var(--chart-1)' },
    previous: { label: previousLabel, color: 'var(--chart-2)' },
  } satisfies ChartConfig;
  const title = fillTemplate(chartLabel, { metric: label });
  const hasPrevious = series.previous !== null;

  return (
    <SectionCard title={label}>
      <figure aria-label={title} className="m-0">
        <ChartContainer config={config} className="h-[240px] w-full">
          <LineChart accessibilityLayer data={data}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} />
            <YAxis
              tickLine={false}
              axisLine={false}
              width={kind === 'count' ? 40 : 64}
              tickFormatter={(value: number) => formatAxisTick(locale, kind, value, currency)}
            />
            <ChartTooltip
              content={
                <ChartTooltipContent
                  formatter={tooltipRows({ current: label, previous: previousLabel }, (value) =>
                    formatNumeric(locale, kind, value, currency),
                  )}
                />
              }
            />
            {hasPrevious && (
              <Line
                dataKey="previous"
                stroke="var(--color-previous)"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                dot={false}
                connectNulls
              />
            )}
            <Line dataKey="current" stroke="var(--color-current)" strokeWidth={2} dot={false} connectNulls />
          </LineChart>
        </ChartContainer>
        <table className="sr-only">
          <caption>{title}</caption>
          <tbody>
            {data.map((row, index) => (
              <tr key={`${index}:${row.label}`}>
                <th scope="row">{row.label}</th>
                <td>{formatNumeric(locale, kind, row.current, currency)}</td>
                {hasPrevious && <td>{formatNumeric(locale, kind, row.previous, currency)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </figure>
    </SectionCard>
  );
}
