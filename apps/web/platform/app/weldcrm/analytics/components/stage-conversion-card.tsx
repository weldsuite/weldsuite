import type { AnalyticsBreakdown, AnalyticsValue } from '@weldsuite/app-api-client/schemas/analytics';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { TargetBars, type TargetBarsItem } from '@weldsuite/ui/components/target-bars';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { formatCount, formatRatio } from '@/components/analytics/analytics-format';

export interface StageConversionCardProps {
  breakdown: AnalyticsBreakdown;
  title: string;
  description: string;
  /** "{count} of {total}": the deals that moved on, of those that entered the stage. */
  movedOn: string;
  otherLabel: string;
  emptyText: string;
  locale: string;
}

/**
 * Per pipeline stage, how many of the deals that entered it moved on, as a bar
 * of the whole. The rows keep the server's order, the pipeline's.
 */
export function StageConversionCard({
  breakdown,
  title,
  description,
  movedOn,
  otherLabel,
  emptyText,
  locale,
}: Readonly<StageConversionCardProps>) {
  const item = (key: string, label: string, value: AnalyticsValue): TargetBarsItem[] =>
    value.kind === 'ratio'
      ? [
          {
            key,
            label,
            value: value.numerator,
            target: value.denominator,
            display: formatRatio(locale, value.value),
            targetDisplay: fillTemplate(movedOn, {
              count: formatCount(locale, value.numerator),
              total: formatCount(locale, value.denominator),
            }),
          },
        ]
      : [];
  const items = [
    ...breakdown.rows.flatMap((row) => item(row.key, row.label, row.value)),
    ...(breakdown.other ? item('\u0000other', otherLabel, breakdown.other) : []),
  ];

  return (
    <SectionCard title={title} description={description}>
      {items.length > 0 ? (
        <TargetBars items={items} targetLabel={(target) => `\u00b7 ${target}`} />
      ) : (
        <EmptyText>{emptyText}</EmptyText>
      )}
    </SectionCard>
  );
}
