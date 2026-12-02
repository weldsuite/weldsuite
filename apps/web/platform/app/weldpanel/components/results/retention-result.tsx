/**
 * A retention result as a cohort grid (one row per cohort, one column per
 * period, shaded by the share that came back) next to the retention curve
 * (the average share per period). A breakdown adds one grid per value and one
 * curve line per value.
 */

import type { PanelRetentionCohort, PanelRetentionResult } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { ChartSection } from '@weldsuite/ui/components/chart-section';
import { Heatmap } from '@weldsuite/ui/components/heatmap';
import { useI18n } from '@/lib/i18n/provider';
import { formatDay, formatNumber, formatPercent } from '../../lib/format';
import { PanelLineChart } from '../charts/panel-line-chart';
import { ValueLineChart, type ExploreDatum, type ExploreSeries } from './charts';

interface RetentionResultViewProps {
  result: PanelRetentionResult;
  /** Leave the curve out (small tiles). */
  gridOnly?: boolean;
}

/** A cohort grid: one row per cohort, one column per period, each cell the share that came back. */
function RetentionGrid({ result, cohorts, averageRetention, label }: Readonly<{ result: PanelRetentionResult; cohorts: PanelRetentionCohort[]; averageRetention: number[]; label?: string }>) {
  const { t, language, format } = useI18n();
  const tr = t.weldpanel.analytics.retention;
  const columns = Array.from({ length: result.periods + 1 }, (_, n) => tr.periodLabel[result.interval].replace('{n}', String(n)));
  const share = (cohort: PanelRetentionCohort, n: number): number | null => {
    const count = cohort.counts[n];
    if (count === undefined) return null;
    return cohort.size > 0 ? count / cohort.size : 0;
  };

  return (
    <Heatmap
      showValues
      rows={cohorts.map((cohort) => formatDay(cohort.cohort, language))}
      columns={columns}
      values={cohorts.map((cohort) => columns.map((_, n) => share(cohort, n)))}
      max={1}
      formatValue={(value) => formatPercent(value, language, 0)}
      valueLabel={tr.cameBack}
      rowLabel={tr.cohort}
      rowNote={{ label: tr.size, values: cohorts.map((cohort) => formatNumber(cohort.size, language)) }}
      summary={{ label: tr.average, values: columns.map((_, n) => averageRetention[n] ?? null) }}
      cellTitle={(row, column) => `${row} · ${column}`}
      cellDetail={(row, n, value) =>
        format(tr.cellTitle, {
          count: formatNumber(cohorts[row]?.counts[n] ?? 0, language),
          size: formatNumber(cohorts[row]?.size ?? 0, language),
          percent: formatPercent(value, language),
        })
      }
      caption={label ?? tr.title}
    />
  );
}

/** The curve's points: one row per period, one column per line (the whole, or each breakdown value). */
export function retentionCurve(result: PanelRetentionResult, periodLabel: string, averageLabel: string, otherLabel: string): { data: ExploreDatum[]; series: ExploreSeries[] } {
  const lines = result.breakdowns && result.breakdowns.length > 0
    ? result.breakdowns.map((b, i) => ({ key: `b${i}`, label: b.value === 'Other' ? otherLabel : b.value, values: b.averageRetention }))
    : [{ key: 'average', label: averageLabel, values: result.averageRetention }];
  const data: ExploreDatum[] = Array.from({ length: result.periods + 1 }, (_, n) => {
    const row: ExploreDatum = { label: periodLabel.replace('{n}', String(n)) };
    for (const line of lines) row[line.key] = line.values[n] ?? null;
    return row;
  });
  return { data, series: lines.map(({ key, label }) => ({ key, label })) };
}

export function RetentionResultView({ result, gridOnly = false }: Readonly<RetentionResultViewProps>) {
  const { t, language, format } = useI18n();
  const tr = t.weldpanel.analytics.retention;
  const tx = t.weldpanel.explore.retention;
  const other = t.weldpanel.analytics.common.other;
  const breakdowns = result.breakdowns ?? null;
  const curve = retentionCurve(result, tr.periodLabel[result.interval], tx.average, other);

  let grids = <RetentionGrid result={result} cohorts={result.cohorts} averageRetention={result.averageRetention} />;
  if (breakdowns !== null && breakdowns.length === 0) grids = <p className="text-sm text-muted-foreground">{tx.noBreakdownData}</p>;
  else if (breakdowns !== null)
    grids = (
      <div className="grid gap-5">
        {breakdowns.map((b) => {
          const title = format(tx.breakdownValue, { value: b.value === 'Other' ? other : b.value });
          return (
            <section key={b.value} className="grid gap-2" aria-label={title}>
              <h3 className="text-sm font-medium">{title}</h3>
              <RetentionGrid result={result} cohorts={b.cohorts} averageRetention={b.averageRetention} label={title} />
            </section>
          );
        })}
      </div>
    );

  if (gridOnly) return grids;

  return (
    <div className="grid gap-6 2xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0">{grids}</div>
      <ChartSection title={tx.curve} className="content-start">
        {curve.series.length === 1 ? (
          <PanelLineChart
            points={curve.data.map((row) => ({ label: row.label, value: row[curve.series[0]!.key] === null ? null : Number(row[curve.series[0]!.key]) }))}
            label={curve.series[0]!.label}
            compareLabel={t.weldpanel.analytics.common.previous}
            formatValue={(v) => formatPercent(v, language)}
            formatAxisValue={(v) => formatPercent(v, language, 0)}
          />
        ) : (
          // A line per breakdown value: WeldPanel's own chart until the library has one for several lines.
          <ValueLineChart
            data={curve.data}
            series={curve.series}
            locale={language}
            format={(v) => formatPercent(v, language)}
            axisFormat={(v) => formatPercent(v, language, 0)}
            yDomain={[0, 1]}
          />
        )}
      </ChartSection>
    </div>
  );
}
