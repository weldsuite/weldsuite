/**
 * The answer to a question about the business: the finding as a sentence, the
 * computed numbers as a chart, tiles and a table. App-neutral: every text and
 * number format comes from the props.
 */
import type { ReactNode } from 'react';
import type { AssistantChart } from '@weldsuite/app-api-client/schemas/app-assistant';
import { ColumnBars } from '@weldsuite/ui/components/column-bars';
import { ComparisonChart } from '@weldsuite/ui/components/comparison-chart';
import { KpiCard, KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { RankedBars } from '@weldsuite/ui/components/ranked-bars';
import { cn } from '@/lib/utils';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface AnswerChartProps {
  data: AssistantChart;
  /** Heads the card: what is drawn. */
  title: string;
  /** What a value counts, for the tooltip and the table behind the chart. */
  valueLabel: string;
  periodLabel: string;
  formatValue: (value: number) => string;
  /** A point's name or date as shown. */
  formatLabel: (label: string) => string;
}

export interface AnswerFigure {
  key: string;
  label: string;
  value: string;
  hint?: string | null;
}

export interface AnswerTable {
  caption: string;
  /** The first names the rows; the others head `cells`, in order. */
  columns: readonly string[];
  rows: ReadonlyArray<{ id: string; name: string; detail?: string | null; cells: readonly string[]; marked?: boolean }>;
}

/** An axis has room for whole amounts only: `€1,500.00` becomes `€1,500`, in any number format. */
export const wholeAmount = (text: string): string => text.replace(/[.,]00(?=\D*$)/, '');

function AnswerChartCard({ data, title, valueLabel, periodLabel, formatValue, formatLabel }: Readonly<AnswerChartProps>) {
  const overTime = data.points.every((point) => ISO_DATE.test(point.label));
  let chart: ReactNode;
  if (!overTime) {
    chart = (
      <RankedBars
        label={title}
        columns={{ label: periodLabel, value: valueLabel }}
        items={data.points.map((point) => ({
          key: point.label,
          label: formatLabel(point.label),
          value: point.value,
          display: formatValue(point.value),
          selected: point.marked,
        }))}
      />
    );
  } else if (data.kind === 'line') {
    chart = (
      <ComparisonChart
        variant="card"
        points={data.points.map((point) => ({ month: point.label, value: point.value }))}
        label={valueLabel}
        compareLabel=""
        formatTick={formatLabel}
        formatAxisValue={(value) => wholeAmount(formatValue(value))}
        formatValue={formatValue}
        formatPeriod={formatLabel}
        className="aspect-auto h-[240px] w-full"
      />
    );
  } else {
    const every = Math.max(1, Math.ceil(data.points.length / 6));
    chart = (
      <ColumnBars
        label={title}
        valueLabel={valueLabel}
        periodLabel={periodLabel}
        height={200}
        formatAxis={(value) => wholeAmount(formatValue(value))}
        items={data.points.map((point, index) => ({
          key: point.label,
          label: formatLabel(point.label),
          value: point.value,
          display: formatValue(point.value),
          axisLabel: index % every === 0 ? formatLabel(point.label) : undefined,
        }))}
      />
    );
  }
  return (
    <section aria-label={title} className="space-y-4 rounded-2xl border bg-card p-4 text-card-foreground">
      <h2 className="text-sm font-medium">{title}</h2>
      {chart}
    </section>
  );
}

export interface AnswerViewProps {
  headline: string;
  subline?: string | null;
  chart?: AnswerChartProps | null;
  figures?: readonly AnswerFigure[];
  table?: AnswerTable | null;
  /** Buttons under the answer. */
  actions?: ReactNode;
}

export function AnswerView({ headline, subline, chart, figures = [], table, actions }: Readonly<AnswerViewProps>) {
  return (
    <article className="space-y-5">
      <header className="space-y-1.5">
        <h1 className="text-balance text-[29px] font-medium leading-tight tracking-tight">{headline}</h1>
        {subline ? <p className="text-sm text-muted-foreground">{subline}</p> : null}
      </header>
      {chart && chart.data.points.length > 0 ? <AnswerChartCard {...chart} /> : null}
      {figures.length > 0 ? (
        <KpiGrid>
          {figures.map((figure) => (
            <KpiCard key={figure.key} label={figure.label} value={figure.value} hint={figure.hint ?? undefined} />
          ))}
        </KpiGrid>
      ) : null}
      {table && table.rows.length > 0 ? (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">{table.caption}</caption>
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                {table.columns.map((column, index) => (
                  <th key={column} scope="col" className={cn('px-4 py-2.5 font-medium', index > 0 && 'text-right')}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row) => (
                <tr key={row.id} className={cn('border-b last:border-b-0', row.marked && 'bg-agent-soft')}>
                  <th scope="row" className="px-4 py-2.5 text-left font-normal">
                    <span className="block">{row.name}</span>
                    {row.detail ? <span className="block text-xs text-muted-foreground">{row.detail}</span> : null}
                  </th>
                  {row.cells.map((cell, index) => (
                    <td key={table.columns[index + 1] ?? index} className="px-4 py-2.5 text-right tabular-nums">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </article>
  );
}
