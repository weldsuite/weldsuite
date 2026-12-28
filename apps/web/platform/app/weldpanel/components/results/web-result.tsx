/**
 * The figures and the chart of a web result; the Overview and dashboard tiles
 * both use them. They are the WeldBooks dashboard's pieces: the figures a
 * `FigureRow`, the chart the shared `HeadlineChart` (a metric picker, the
 * period's total next to the previous period's, the line under them).
 */

import { useMemo, useState } from 'react';
import type { PanelResolvedRange, PanelWebResult } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { useI18n } from '@/lib/i18n/provider';
import { formatBucket, formatCompact, formatDuration, formatNumber, formatPercent } from '../../lib/format';
import { HeadlineChart } from '../charts/headline-chart';
import type { PanelLinePoint } from '../charts/panel-line-chart';
import { ChangeBadge } from './trends-result';

export function WebKpis({ result, loading }: Readonly<{ result: PanelWebResult | undefined; loading?: boolean }>) {
  const { t, language } = useI18n();
  const tk = t.weldpanel.analytics.overview.kpi;
  const totals = result?.totals;
  const previous = result?.previousTotals ?? null;

  const note = (current: number | undefined, before: number | undefined, lowerIsBetter = false) =>
    current !== undefined && before !== undefined && result?.previousTotals ? (
      <span className="inline-flex items-center gap-1">
        <ChangeBadge current={current} previous={before} lowerIsBetter={lowerIsBetter} /> {tk.vsPrevious}
      </span>
    ) : undefined;

  return (
    <FigureRow
      columns={5}
      loading={loading || !totals}
      items={[
        { key: 'visitors', label: tk.visitors, value: totals ? formatNumber(totals.visitors, language) : '', note: note(totals?.visitors, previous?.visitors) },
        { key: 'visits', label: tk.visits, value: totals ? formatNumber(totals.visits, language) : '', note: note(totals?.visits, previous?.visits) },
        { key: 'pageviews', label: tk.pageviews, value: totals ? formatNumber(totals.pageviews, language) : '', note: note(totals?.pageviews, previous?.pageviews) },
        { key: 'bounceRate', label: tk.bounceRate, value: totals ? formatPercent(totals.bounceRate, language) : '', note: note(totals?.bounceRate, previous?.bounceRate, true) },
        {
          key: 'visitDuration',
          label: tk.visitDuration,
          value: totals ? formatDuration(totals.avgVisitDurationSeconds) : '',
          note: note(totals?.avgVisitDurationSeconds, previous?.avgVisitDurationSeconds),
        },
      ]}
    />
  );
}

type WebMetric = 'visitors' | 'pageviews';

/** "Nov 2 – Dec 1, 2026" in the range's own time zone. */
function formatSpan(from: string | null, to: string | null, timeZone: string, locale: string): string {
  if (!from || !to) return '';
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).formatRange(new Date(from), new Date(to));
  } catch {
    return new Intl.DateTimeFormat(locale, options).formatRange(new Date(from), new Date(to));
  }
}

/** What a result's period and the one before it cover, as the headline chart's notes. */
export const spanOf = (range: PanelResolvedRange, locale: string) => ({
  current: formatSpan(range.from, range.to, range.timezone, locale),
  previous: formatSpan(range.previousFrom, range.previousTo, range.timezone, locale),
});

/**
 * Visitors or pageviews over the range, against the previous period when it
 * is compared. The project's annotations show as markers along the bottom.
 */
export function WebChart({ result, loading, className }: Readonly<{ result: PanelWebResult | undefined; loading?: boolean; className?: string }>) {
  const { t, language } = useI18n();
  const tk = t.weldpanel.analytics.overview.kpi;
  const [metric, setMetric] = useState<WebMetric>('visitors');

  const interval = result?.interval ?? 'day';
  const points = useMemo<PanelLinePoint[]>(
    () =>
      (result?.series ?? []).map((point, index) => {
        const before = result?.previousSeries?.[index];
        return {
          label: formatBucket(point.bucket, interval, language),
          bucket: point.bucket,
          value: point[metric],
          previous: before?.[metric],
          previousLabel: before ? formatBucket(before.bucket, interval, language) : undefined,
        };
      }),
    [result, metric, interval, language],
  );
  const span = result ? spanOf(result.range, language) : { current: '', previous: '' };
  const compared = result?.previousTotals ?? null;

  return (
    <HeadlineChart
      metrics={(['visitors', 'pageviews'] as const).map((m) => ({ value: m, label: tk[m] }))}
      metric={metric}
      onMetricChange={setMetric}
      value={result ? formatNumber(result.totals[metric], language) : ''}
      note={span.current}
      previous={compared ? { value: formatNumber(compared[metric], language), note: span.previous } : null}
      points={points}
      formatValue={(value) => formatNumber(value, language)}
      formatAxisValue={(value) => formatCompact(value, language)}
      loading={loading || !result}
      emptyText={t.weldpanel.analytics.common.noData}
      className={className}
    />
  );
}
