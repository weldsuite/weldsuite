/**
 * A web vitals result: the percentile value with its rating and the 0-100
 * experience score, the good / needs improvement / poor split, the value over
 * time against Google's thresholds, and the worst pages, elements, countries
 * and devices.
 *
 * Two layouts: the report builder's and the dashboard tile's (`VitalsSummaryView`,
 * `VitalsList` in cards), and a page's report laid out as the Overview
 * (`VitalsHeadline`, `VitalsFigures` and `VitalsRankedList` in a `DashboardShell`).
 */

import type { ReactNode } from 'react';
import { CircleAlert, CircleCheck, CircleDashed, CircleX, type LucideIcon } from 'lucide-react';
import {
  PANEL_VITALS_METRICS,
  type PanelVitalsMetric,
  type PanelVitalsResult,
  type PanelVitalsRating,
  type PanelVitalsRow,
} from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ChartSection } from '@weldsuite/ui/components/chart-section';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { RankedBars, RankedBarsColumnHeadings } from '@weldsuite/ui/components/ranked-bars';
import { SegmentedBar } from '@weldsuite/ui/components/segmented-bar';
import { SoftBadge, type SoftTone } from '@weldsuite/ui/components/soft-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { cn } from '@weldsuite/ui/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { countryName, formatBucket, formatNumber, formatPercent } from '../../lib/format';
import { HeadlineChart } from '../charts/headline-chart';
import { PanelLineChart } from '../charts/panel-line-chart';

const RATING_TONES: Record<PanelVitalsRating, SoftTone> = { good: 'success', needs_improvement: 'warning', poor: 'danger' };
/** The rating's colour as a dot, as in the rating split's legend (`SegmentedBar`). */
const RATING_DOTS: Record<PanelVitalsRating, string> = { good: 'bg-emerald-500', needs_improvement: 'bg-amber-500', poor: 'bg-destructive' };

/** A row's rating as an icon: its shape says it too, not only its colour (and it stays in forced colours). */
const RATING_ICONS: Record<PanelVitalsRating, { icon: LucideIcon; className: string }> = {
  good: { icon: CircleCheck, className: 'text-emerald-500' },
  needs_improvement: { icon: CircleAlert, className: 'text-amber-500' },
  poor: { icon: CircleX, className: 'text-destructive' },
};

function RatingIcon({ rating }: Readonly<{ rating: PanelVitalsRating | null }>) {
  const { t } = useI18n();
  if (!rating) return <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden />;
  const { icon: Icon, className } = RATING_ICONS[rating];
  const label = t.weldpanel.explore.performance.ratings[rating];
  return (
    <span role="img" aria-label={label} title={label} className="flex">
      <Icon className={cn('size-3.5', className)} aria-hidden />
    </span>
  );
}

/** Google's thresholds as lines across the chart, kept in view even when every value is far from them. */
function thresholdLines(result: PanelVitalsResult, labels: Readonly<Record<'good' | 'poor', string>>) {
  return [
    { key: 'good', y: result.thresholds.good, stroke: 'var(--color-emerald-500, #10b981)', strokeDasharray: '4 4', label: labels.good },
    { key: 'poor', y: result.thresholds.poor, stroke: 'var(--destructive)', strokeDasharray: '4 4', label: labels.poor },
  ];
}

/** `2 340 ms` as "2.34 s", `180` as "180 ms"; CLS as a plain number with three decimals. */
export function formatVital(value: number | null, unit: PanelVitalsResult['unit'], locale: string): string {
  if (value === null) return '–';
  if (unit === 'unitless') return new Intl.NumberFormat(locale, { maximumFractionDigits: 3, minimumFractionDigits: 2 }).format(value);
  if (value >= 1000) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value / 1000)} s`;
  return `${formatNumber(Math.round(value), locale)} ms`;
}

export function RatingBadge({ rating }: Readonly<{ rating: PanelVitalsRating | null }>) {
  const { t } = useI18n();
  if (!rating) return null;
  return <SoftBadge tone={RATING_TONES[rating]}>{t.weldpanel.explore.performance.ratings[rating]}</SoftBadge>;
}

interface VitalsListProps {
  title: string;
  rows: PanelVitalsRow[];
  unit: PanelVitalsResult['unit'];
  valueLabel?: (value: string) => string;
  hint?: ReactNode;
}

export function VitalsList({ title, rows, unit, valueLabel = (v) => v, hint }: Readonly<VitalsListProps>) {
  const { t, language } = useI18n();
  const tx = t.weldpanel.explore.performance;
  return (
    <section className="grid content-start gap-2" aria-label={title}>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {rows.length === 0 ? (
        <EmptyText>{t.weldpanel.analytics.common.noData}</EmptyText>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{title}</TableHead>
              <TableHead className="text-right">{tx.columns.value}</TableHead>
              <TableHead className="text-right">{tx.columns.samples}</TableHead>
              <TableHead className="text-right">{tx.columns.rating}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.value}>
                <TableCell className="max-w-64 truncate font-medium" title={valueLabel(row.value)}>
                  {valueLabel(row.value) || t.weldpanel.analytics.common.unknown}
                </TableCell>
                <TableCell className="text-right tabular-nums">{formatVital(row.metric, unit, language)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatNumber(row.samples, language)}</TableCell>
                <TableCell className="text-right">
                  <RatingBadge rating={row.rating} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/** The summary tiles, the rating split and the chart over time. Lists are separate cards on the page. */
export function VitalsSummaryView({ result }: Readonly<{ result: PanelVitalsResult }>) {
  const { t, language, format } = useI18n();
  const tx = t.weldpanel.explore.performance;
  const data = result.series.map((p) => ({ label: formatBucket(p.bucket, result.interval, language), bucket: p.bucket, value: p.value }));
  const fmt = (v: number) => formatVital(v, result.unit, language);

  return (
    <div className="grid gap-8">
      <FigureRow
        columns="auto"
        items={[
          {
            key: 'value',
            label: format(tx.value, { percentile: result.percentile }),
            value: (
              <span className="flex flex-wrap items-center gap-2">
                {formatVital(result.value, result.unit, language)}
                <RatingBadge rating={result.rating} />
              </span>
            ),
            note: format(tx.thresholds, { good: fmt(result.thresholds.good), poor: fmt(result.thresholds.poor) }),
          },
          { key: 'score', label: tx.score, value: result.score === null ? '–' : formatNumber(Math.round(result.score), language), note: tx.scoreHint },
          {
            key: 'samples',
            label: tx.columns.samples,
            value: formatNumber(result.samples, language),
            note: format(tx.samples, { count: formatNumber(result.samples, language) }),
          },
        ]}
      />

      <ChartSection title={tx.distribution}>
        <SegmentedBar
          label={tx.distribution}
          formatShare={(share) => formatPercent(share, language, 0)}
          segments={[
            { key: 'good', label: tx.ratings.good, value: result.shares.good, tone: 'success' },
            { key: 'needs_improvement', label: tx.ratings.needs_improvement, value: result.shares.needsImprovement, tone: 'warning' },
            { key: 'poor', label: tx.ratings.poor, value: result.shares.poor, tone: 'danger' },
          ]}
        />
      </ChartSection>

      <ChartSection title={tx.overTime}>
        <PanelLineChart
          points={data.map((p) => ({ label: p.label, bucket: p.bucket, value: p.value }))}
          label={format(tx.value, { percentile: result.percentile })}
          compareLabel={t.weldpanel.analytics.common.previous}
          formatValue={fmt}
          formatAxisValue={fmt}
          referenceLines={thresholdLines(result, tx.ratings)}
        />
      </ChartSection>
    </div>
  );
}

/** Compact view for a dashboard tile: the summary only. */
export function VitalsResultView({ result }: Readonly<{ result: PanelVitalsResult }>) {
  const { t, language } = useI18n();
  const tx = t.weldpanel.explore.performance;
  return (
    <div className="grid gap-4">
      <VitalsSummaryView result={result} />
      <div className="grid gap-4 lg:grid-cols-2">
        <VitalsList title={tx.paths} rows={result.paths} unit={result.unit} />
        <VitalsList title={tx.countries} rows={result.countries} unit={result.unit} valueLabel={(v) => (v ? countryName(v, language) : v)} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// A page's report, laid out as the Overview.
// ---------------------------------------------------------------------------

interface VitalsHeadlineProps {
  result: PanelVitalsResult | undefined;
  loading: boolean;
  metric: PanelVitalsMetric;
  onMetricChange: (metric: PanelVitalsMetric) => void;
}

/** The metric, picked in the title, at its percentile with its rating, over the line against Google's thresholds. */
export function VitalsHeadline({ result, loading, metric, onMetricChange }: Readonly<VitalsHeadlineProps>) {
  const { t, language, format } = useI18n();
  const tx = t.weldpanel.explore.performance;
  const fmt = (v: number) => (result ? formatVital(v, result.unit, language) : '');
  return (
    <HeadlineChart
      metrics={PANEL_VITALS_METRICS.map((m) => ({ value: m, label: tx.metricNames[m] }))}
      metric={metric}
      onMetricChange={onMetricChange}
      value={
        result ? (
          <span className="flex flex-wrap items-center gap-2">
            {formatVital(result.value, result.unit, language)}
            <RatingBadge rating={result.rating} />
          </span>
        ) : (
          ''
        )
      }
      note={result ? format(tx.thresholds, { good: fmt(result.thresholds.good), poor: fmt(result.thresholds.poor) }) : undefined}
      points={(result?.series ?? []).map((p) => ({ label: formatBucket(p.bucket, result?.interval ?? 'day', language), bucket: p.bucket, value: p.value }))}
      formatValue={fmt}
      formatAxisValue={fmt}
      referenceLines={result ? thresholdLines(result, tx.ratings) : undefined}
      loading={loading || !result}
      emptyText={t.weldpanel.analytics.common.noData}
    />
  );
}

/** The experience score, the page views, and the share of them rated good, needs improvement and poor. */
export function VitalsFigures({ result, loading }: Readonly<{ result: PanelVitalsResult | undefined; loading: boolean }>) {
  const { t, language } = useI18n();
  const tx = t.weldpanel.explore.performance;
  const share = (rating: PanelVitalsRating, value: number | undefined) => ({
    key: rating,
    label: (
      <span className="inline-flex items-center gap-1.5">
        <span className={cn('size-2 rounded-full', RATING_DOTS[rating])} aria-hidden />
        {tx.ratings[rating]}
      </span>
    ),
    value: value === undefined ? '' : formatPercent(value, language, 0),
  });
  return (
    <FigureRow
      columns={5}
      loading={loading || !result}
      items={[
        { key: 'score', label: tx.score, value: result?.score == null ? '–' : formatNumber(Math.round(result.score), language), note: tx.scoreHint },
        { key: 'samples', label: tx.columns.samples, value: result ? formatNumber(result.samples, language) : '' },
        share('good', result?.shares.good),
        share('needs_improvement', result?.shares.needsImprovement),
        share('poor', result?.shares.poor),
      ]}
    />
  );
}

interface VitalsRankedListProps {
  title: string;
  /** What the list means, in a tooltip over its title. */
  info?: string;
  rows: PanelVitalsRow[];
  result: PanelVitalsResult;
  valueLabel?: (value: string) => string;
}

/** One of a page's lists (elements, countries, devices): slowest first, the bar as long as the value, its rating as an icon. */
export function VitalsRankedList({ title, info, rows, result, valueLabel = (v) => v }: Readonly<VitalsRankedListProps>) {
  const { t, language, format } = useI18n();
  const tx = t.weldpanel.explore.performance;
  const columns = { value: format(tx.value, { percentile: result.percentile }), secondary: tx.columns.samples };
  return (
    <ChartSection
      title={title}
      info={info}
      actions={<RankedBarsColumnHeadings columns={columns} />}
    >
      <RankedBars
        items={rows.map((row) => ({
          key: row.value,
          label: valueLabel(row.value) || t.weldpanel.analytics.common.unknown,
          value: row.metric ?? 0,
          display: formatVital(row.metric, result.unit, language),
          secondary: formatNumber(row.samples, language),
          icon: <RatingIcon rating={row.rating} />,
        }))}
        columns={columns}
        hideHeadings
        // A share of the summed values means nothing for timings: no share on hover.
        formatShare={() => ''}
        emptyText={t.weldpanel.analytics.common.noData}
        label={title}
      />
    </ChartSection>
  );
}
