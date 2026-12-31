/** The charts about the form itself: how it is doing over time, where people leave it and where they came from. */

import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import type { FormInsights } from '@weldsuite/app-api-client/schemas/weldforms';
import { ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@weldsuite/ui/components/chart';
import { RankedBars } from '@weldsuite/ui/components/ranked-bars';
import { ChartBox } from '@/app/weldflow/analytics/_components/analytics-chart';
import { useI18n } from '@/lib/i18n/provider';
import { activityPoints } from './period';
import { ResultCard, ResultCardMessage, type ResultCardFrame } from './result-card';
import { percentOf } from './summary-cards';

interface ActivityCardProps {
  insights: FormInsights;
  title: string;
  /** Said under the title when the page is narrowed to a version these numbers are not split by. */
  note?: string;
  frame: ResultCardFrame;
}

const withNote = (description: string, note?: string) => (note ? `${description} ${note}` : description);

const LINES = ['views', 'starts', 'completions'] as const;

export function ActivityCard({ insights, title, note, animated, frame }: Readonly<ActivityCardProps & { animated: boolean }>) {
  const { t, language } = useI18n();
  const ti = t.weldformsResults.results.insights;
  const points = useMemo(() => activityPoints(insights.byDay), [insights.byDay]);
  // The days are the server's, in UTC.
  const day = new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const dayLabel = (value: unknown) => day.format(new Date(String(value)));
  const config: ChartConfig = {
    views: { label: ti.series.views, color: 'var(--chart-1)' },
    starts: { label: ti.series.starts, color: 'var(--chart-2)' },
    completions: { label: ti.series.completions, color: 'var(--chart-3)' },
  };
  const blank = points.every((point) => LINES.every((line) => point[line] === 0));
  return (
    <ResultCard title={title} description={withNote(ti.activityDescription, note)} frame={frame}>
      {blank ? (
        <ResultCardMessage>{ti.noData}</ResultCardMessage>
      ) : (
        <ChartBox config={config} className="h-full w-full">
          <LineChart accessibilityLayer data={points} margin={{ left: 4, right: 12, top: 8 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={dayLabel} />
            <YAxis tickLine={false} axisLine={false} width={32} allowDecimals={false} />
            <ChartTooltip content={<ChartTooltipContent labelFormatter={dayLabel} />} />
            <ChartLegend content={<ChartLegendContent />} />
            {LINES.map((line) => (
              <Line key={line} dataKey={line} type="monotone" stroke={`var(--color-${line})`} strokeWidth={2} dot={false} isAnimationActive={animated && 'auto'} />
            ))}
          </LineChart>
        </ChartBox>
      )}
    </ResultCard>
  );
}

/** Every question in the form's order: how many reached it, and how many went no further. */
export function DropOffCard({ insights, title, note, frame }: Readonly<ActivityCardProps>) {
  const { t, format, language } = useI18n();
  const { insights: ti, summary: ts } = t.weldformsResults.results;
  const number = new Intl.NumberFormat(language);
  const items = insights.dropOff.map((step, index) => ({
    key: step.blockId,
    label: `${index + 1}. ${step.title}`,
    value: step.reached,
    display: number.format(step.reached),
    secondary: format(ts.counts, { count: step.leftHere, percent: percentOf(step.dropOffRate, 1) }),
  }));
  return (
    <ResultCard title={title} description={withNote(ti.dropOffDescription, note)} frame={frame}>
      <RankedBars items={items} keepOrder formatShare={null} columns={{ label: ti.question, secondary: ti.left, value: ti.reached }} label={title} />
    </ResultCard>
  );
}

function sourceLabel(source: string, labels: Record<string, string>): string {
  return Object.hasOwn(labels, source) ? (labels[source] ?? source) : source || labels.unknown || source;
}

export function SourcesCard({ insights, title, note, frame }: Readonly<ActivityCardProps>) {
  const { t, language } = useI18n();
  const ti = t.weldformsResults.results.insights;
  const number = new Intl.NumberFormat(language);
  const items = insights.bySource.map(({ source, starts, completions }) => ({
    key: source,
    label: sourceLabel(source, ti.sources),
    value: starts,
    display: number.format(starts),
    secondary: number.format(completions),
  }));
  return (
    <ResultCard title={title} description={withNote(ti.sourceDescription, note)} frame={frame}>
      <RankedBars
        items={items}
        columns={{ label: ti.source, secondary: ti.completions, value: ti.starts }}
        emptyText={ti.sourceEmpty}
        label={title}
      />
    </ResultCard>
  );
}
