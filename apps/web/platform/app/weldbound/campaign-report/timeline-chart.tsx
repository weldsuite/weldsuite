/**
 * Opens and clicks per hour. Two lines on one axis (they are the same kind of
 * count), a tooltip per hour, and the same numbers as a visually hidden table
 * for screen readers (the chart's own accessibility layer only steps through
 * the points).
 */

import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { useTranslations } from '@weldsuite/i18n/client';
import type { BoundReport } from '@weldsuite/app-api-client/schemas/bound';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@weldsuite/ui/components/chart';
import { clockOptions } from '@/lib/i18n/use-preferred-date-time';
import { useReachFormat } from '@/lib/reach/format';
import { useWorkspaceFormat } from '@/lib/weldbooks/workspace-format';

const MAX_TABLE_ROWS = 200;

export function TimelineChart({ timeline }: Readonly<{ timeline: BoundReport['timeline'] }>) {
  const t = useTranslations();
  const format = useReachFormat();
  const { timeFormat } = useWorkspaceFormat();

  const config = useMemo(
    () =>
      ({
        opens: { label: t('weldbound.report.timeline.opens'), color: 'var(--chart-1)' },
        clicks: { label: t('weldbound.report.timeline.clicks'), color: 'var(--chart-3)' },
      }) satisfies ChartConfig,
    [t],
  );
  const hourFormat = useMemo(() => new Intl.DateTimeFormat(format.locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', ...clockOptions(timeFormat) }), [format.locale, timeFormat]);
  const label = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : hourFormat.format(date);
  };

  return (
    <figure className="space-y-2">
      <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
        <LineChart accessibilityLayer data={timeline} margin={{ left: 0, right: 8, top: 8 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="hour" tickLine={false} axisLine={false} tickMargin={8} minTickGap={48} tickFormatter={label} />
          <YAxis width={40} tickLine={false} axisLine={false} allowDecimals={false} />
          <ChartTooltip content={<ChartTooltipContent labelFormatter={(value) => label(String(value))} />} />
          <ChartLegend content={<ChartLegendContent />} />
          <Line dataKey="opens" type="monotone" stroke="var(--color-opens)" strokeWidth={2} dot={false} />
          <Line dataKey="clicks" type="monotone" stroke="var(--color-clicks)" strokeWidth={2} dot={false} />
        </LineChart>
      </ChartContainer>
      <table className="sr-only">
        <caption>{t('weldbound.report.timeline.tableCaption')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('weldbound.report.timeline.hour')}</th>
            <th scope="col">{t('weldbound.report.timeline.opens')}</th>
            <th scope="col">{t('weldbound.report.timeline.clicks')}</th>
          </tr>
        </thead>
        <tbody>
          {timeline.slice(0, MAX_TABLE_ROWS).map((point) => (
            <tr key={point.hour}>
              <th scope="row">{label(point.hour)}</th>
              <td>{point.opens}</td>
              <td>{point.clicks}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
