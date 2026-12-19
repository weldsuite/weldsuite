/**
 * A row of KPI tiles from a list: each item brings its label, its formatted
 * value and, optionally, the change against the previous period and a hint.
 * It is `KpiGrid` + `KpiCard` + `KpiDelta`, so a dashboard that only has
 * numbers to show doesn't wire the three by hand. The component formats
 * nothing: values come in as text.
 */

import type { ComponentType, ReactNode } from 'react';
import { KpiCard, KpiDelta, KpiGrid, type KpiDeltaProps, type KpiTone } from '@weldsuite/ui/components/kpi-card';

export interface KpiRowItem {
  key: string;
  label: string;
  /** The value as shown ("1,284", "€21,400.00", "12.5%"). */
  value: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  /** The change against the previous period; leave out without a comparison. */
  change?: Pick<KpiDeltaProps, 'direction' | 'percent' | 'good'> | null;
  /** A short line after the change ("€3,100.00 · $400.00"). */
  hint?: ReactNode;
  tone?: KpiTone;
  loading?: boolean;
}

export interface KpiRowProps {
  items: KpiRowItem[];
  /** Visible text after each change ("vs previous period"). */
  changeSuffix?: ReactNode;
  className?: string;
}

export function KpiRow({ items, changeSuffix, className }: Readonly<KpiRowProps>) {
  return (
    <KpiGrid className={className}>
      {items.map((item) => {
        const hasHint = Boolean(item.change) || Boolean(item.hint);
        return (
          <KpiCard
            key={item.key}
            label={item.label}
            value={item.value}
            icon={item.icon}
            tone={item.tone}
            loading={item.loading}
            hint={
              hasHint ? (
                <span className="flex flex-col gap-0.5">
                  {item.change && <KpiDelta {...item.change} suffix={changeSuffix} />}
                  {item.hint && <span>{item.hint}</span>}
                </span>
              ) : undefined
            }
          />
        );
      })}
    </KpiGrid>
  );
}
