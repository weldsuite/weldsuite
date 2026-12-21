/**
 * A row of figures, as under the WeldBooks dashboard's chart (Stripe's
 * "balance / payouts" row): per figure a title, the value in larger tabular
 * numbers and one muted line under it. No boxes: the figures sit on the page
 * and wrap into fewer columns on narrow screens. A title or note can be a
 * link (underlined on hover).
 *
 * `columns="auto"` is the headline above a chart: the figures side by side at
 * their own width, such as this year's total next to last year's, the first
 * title a `MetricPicker`.
 *
 * With `onSelect` the figures pick something (a signal, a metric): each is a
 * button, and the picked one is underlined on the line under the row (give
 * the row's container that bottom border and no bottom padding).
 *
 * `size="large"` is for figures read from across a room (the WeldDesk
 * wallboard): the same row, with much bigger numbers.
 */

import type { ReactNode } from 'react';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@weldsuite/ui/lib/utils';

export interface FigureRowItem {
  key: string;
  /** What the figure is, such as "Cash balance"; may be a link to the list behind it, or a `MetricPicker`. */
  label: ReactNode;
  /** The figure as shown, such as "€ 1.200,00" or "47". */
  value: ReactNode;
  /** One muted line under it, such as "3 open invoices". */
  note?: ReactNode;
  /** Shows the note in the destructive colour, for something overdue. */
  warn?: boolean;
  /**
   * Colours the value: `muted` for a figure it is compared with (last year),
   * `destructive` for a loss or a breach, `warning` for something at risk.
   */
  tone?: 'muted' | 'destructive' | 'warning';
}

export interface FigureRowProps {
  items: FigureRowItem[];
  /**
   * Columns on wide screens: 4 (the default; 2 on small screens), 5, 3 (for
   * half a dashboard) or 2 (for a narrow column); `auto` for a chart's
   * headline, each figure at its own width.
   */
  columns?: 2 | 3 | 4 | 5 | 'auto';
  /** `large` for figures read from a distance (a wallboard): much bigger numbers. */
  size?: 'default' | 'large';
  /** Shows a placeholder in place of each value. */
  loading?: boolean;
  /** Makes the figures pick: each is a button, the `selected` one underlined. */
  onSelect?: (key: string) => void;
  /** The picked figure's key. */
  selected?: string;
  /** Names the row of buttons for assistive tech. */
  label?: string;
  className?: string;
}

const COLUMNS = {
  2: 'grid grid-cols-2',
  3: 'grid grid-cols-2 sm:grid-cols-3',
  4: 'grid sm:grid-cols-2 lg:grid-cols-4',
  5: 'grid sm:grid-cols-3 lg:grid-cols-5',
} as const;
const TONE = {
  muted: 'text-muted-foreground',
  destructive: 'text-destructive',
  warning: 'text-amber-600 dark:text-amber-400',
} as const;

function FigureContent({ item, loading, size }: Readonly<{ item: FigureRowItem; loading: boolean; size: 'default' | 'large' }>) {
  const large = size === 'large';
  return (
    <>
      <div className="w-fit text-sm font-medium [&_a:hover]:underline">{item.label}</div>
      {loading ? (
        <Skeleton className={large ? 'h-12 w-24' : 'h-7 w-16'} />
      ) : (
        <p
          className={cn(
            'tabular-nums',
            large ? 'text-4xl font-medium leading-tight tracking-tight lg:text-5xl' : 'text-xl',
            item.tone && TONE[item.tone],
          )}
        >
          {item.value}
        </p>
      )}
      {item.note && (
        <p className={cn('text-xs [&_a:hover]:underline', item.warn ? 'text-destructive' : 'text-muted-foreground')}>{item.note}</p>
      )}
    </>
  );
}

export function FigureRow({
  items,
  columns = 4,
  size = 'default',
  loading = false,
  onSelect,
  selected,
  label,
  className,
}: Readonly<FigureRowProps>) {
  const layout = columns === 'auto' ? 'flex flex-wrap gap-x-16 gap-y-4' : cn(COLUMNS[columns], 'gap-x-8');
  if (onSelect) {
    return (
      <fieldset className={cn('min-w-0', layout, className)}>
        {label && <legend className="sr-only">{label}</legend>}
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={selected === item.key}
            onClick={() => onSelect(item.key)}
            className={cn(
              // The underline sits on the container's bottom border.
              '-mb-px min-w-0 space-y-1 border-b-2 pb-4 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50',
              selected === item.key ? 'border-foreground' : 'border-transparent hover:border-border',
            )}
          >
            <FigureContent item={item} loading={loading} size={size} />
          </button>
        ))}
      </fieldset>
    );
  }
  return (
    <div className={cn(layout, columns !== 'auto' && 'gap-y-6', className)}>
      {items.map((item) => (
        <div key={item.key} className="min-w-0 space-y-1">
          <FigureContent item={item} loading={loading} size={size} />
        </div>
      ))}
    </div>
  );
}
