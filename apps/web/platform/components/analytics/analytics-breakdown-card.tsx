import type { AnalyticsBreakdown } from '@weldsuite/app-api-client/schemas/analytics';
import { RankedBars, type RankedBarsItem } from '@weldsuite/ui/components/ranked-bars';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { formatValue, numericValue, primaryCurrency } from './analytics-format';

export interface AnalyticsBreakdownCardProps {
  breakdown: AnalyticsBreakdown;
  /** The metric's label. */
  label: string;
  /** The dimension's name (`t.analytics.dimensions`). */
  dimension: string;
  locale: string;
  /** `t.analytics.breakdownTitle`, with `{metric}` and `{dimension}`. */
  title: string;
  /** `t.analytics.other`: the row for everything past the shown rows. */
  otherLabel: string;
  /** `t.analytics.notSet`: the row keyed `none`, for the records without a value for the dimension. */
  notSetLabel: string;
  /** `t.analytics.noRows`. */
  emptyText: string;
}

/** The key the server gives the row of the records without a value (no owner, no stage). */
export const NOT_SET_KEY = 'none';

/** A metric per value of a dimension, the largest first, as ranked bars in a `SectionCard`. */
export function AnalyticsBreakdownCard({
  breakdown,
  label,
  dimension,
  locale,
  title,
  otherLabel,
  notSetLabel,
  emptyText,
}: Readonly<AnalyticsBreakdownCardProps>) {
  const values = [...breakdown.rows.map((row) => row.value), ...(breakdown.other ? [breakdown.other] : [])];
  const currency = primaryCurrency(values);
  const items: RankedBarsItem[] = breakdown.rows.map((row) => ({
    key: row.key,
    label: row.key === NOT_SET_KEY ? notSetLabel : row.label,
    value: numericValue(row.value, currency) ?? 0,
    display: formatValue(locale, row.value),
  }));
  if (breakdown.other) {
    items.push({
      key: '\u0000other',
      label: otherLabel,
      value: numericValue(breakdown.other, currency) ?? 0,
      display: formatValue(locale, breakdown.other),
    });
  }
  const heading = fillTemplate(title, { metric: label, dimension });

  return (
    <SectionCard title={heading}>
      <RankedBars items={items} emptyText={emptyText} label={heading} />
    </SectionCard>
  );
}
