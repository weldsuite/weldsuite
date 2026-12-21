import { useCallback } from 'react';
import type { AnalyticsBreakdown } from '@weldsuite/app-api-client/schemas/analytics';
import { useI18n } from '@/lib/i18n/provider';
import { AnalyticsBreakdownCard } from './analytics-breakdown-card';
import { dimensionLabel, metricLabel } from './analytics-labels';
import type { AnalyticsRenderContext } from './analytics-overview-page';

/** Row labels by dimension, then by the row's raw key: `{ type: { damage: 'Damage' } }`. */
export type KeyedRowLabels = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** The breakdown with each row of a labelled dimension named from `labels`; rows without an entry keep the server's label. */
export function relabelBreakdown(breakdown: AnalyticsBreakdown, labels: KeyedRowLabels): AnalyticsBreakdown {
  const byKey = labels[breakdown.dimension];
  if (!byKey) return breakdown;
  return {
    ...breakdown,
    rows: breakdown.rows.map((row) =>
      Object.hasOwn(byKey, row.key) ? { ...row, label: byKey[row.key] as string } : row,
    ),
  };
}

/**
 * A `renderBreakdown` for the shared overview page, for dimensions whose rows
 * arrive with a raw key (an adjustment type, a form source) instead of a label
 * the server translated. It draws the standard ranked bars with the rows named
 * from `labels`; every other breakdown gets the page's standard drawing.
 */
export function useKeyedBreakdown(labels: KeyedRowLabels) {
  const { t } = useI18n();
  const ta = t.analytics;
  return useCallback(
    (breakdown: AnalyticsBreakdown, context: AnalyticsRenderContext) => {
      if (!labels[breakdown.dimension]) return undefined;
      const metric = context.metric;
      return (
        <AnalyticsBreakdownCard
          breakdown={relabelBreakdown(breakdown, labels)}
          label={metric ? metricLabel(ta.metrics, metric.labelKey, breakdown.metric) : breakdown.metric}
          dimension={dimensionLabel(ta.dimensions, breakdown.dimension)}
          locale={context.locale}
          title={ta.breakdownTitle}
          otherLabel={ta.other}
          notSetLabel={ta.notSet}
          emptyText={ta.noRows}
        />
      );
    },
    [labels, ta],
  );
}
