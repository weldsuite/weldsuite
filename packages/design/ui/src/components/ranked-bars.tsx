/**
 * A ranked list, as on dub.co's analytics ("Top links"): a row per item,
 * biggest first, whose bar is a light tint behind the label, as wide as the
 * item's share of the biggest one, with the value on the right. The bars run
 * edge to edge, in line with the column headings above them. Under the
 * pointer (or keyboard focus) the row gets a faint tint and the item's share
 * of the total shows before its value.
 *
 * With `columns` the list gets a heading row (what the rows are, what the
 * numbers count) and each item can carry a second number before its value,
 * such as pageviews next to visitors. When the list has a title row of its
 * own (a `ChartSection`), the number headings can sit on it instead:
 * `RankedBarsColumnHeadings` as the section's `actions`, `hideHeadings` on the
 * list, and they still line up over the numbers. Rows can be buttons (`onSelect`), but for
 * one marked `selectable: false` (an "Other" row that stands for many), and a
 * picked row (`selected`, a row the page is filtered on) is outlined. A long
 * list can stop at `limit` with a "show all" button under it (`onShowAll`).
 * `keepOrder` leaves the items as given, for a list with an order of its own
 * (a form's questions, the steps of a funnel).
 * The component holds no text of its own: labels and formatted values come
 * in with the items.
 */

import type { CSSProperties, ReactNode } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@weldsuite/ui/lib/utils';

export interface RankedBarsItem {
  key: string;
  label: string;
  /** Sizes the bar and the share. */
  value: number;
  /** The value as shown, such as "€21,400" or "1,284". */
  display: string;
  /** A second number before the value, as shown ("4,913" pageviews next to the visitors); needs `columns.secondary`. */
  secondary?: string;
  /** Outlines the row, for one the page is filtered on. */
  selected?: boolean;
  /** `false` keeps this row plain while the others are buttons (`onSelect`): an "Other" row that stands for many items. */
  selectable?: boolean;
  /** A favicon, flag, avatar or icon, about 20px. */
  icon?: ReactNode;
}

export interface RankedBarsColumns {
  /** Over the labels ("Page"); empty by default. */
  label?: string;
  /** Over the values ("Visitors"). */
  value: string;
  /** Over the second numbers ("Pageviews"). */
  secondary?: string;
}

export interface RankedBarsProps {
  items: RankedBarsItem[];
  /** A heading row over the list, and a column for `secondary` numbers. */
  columns?: RankedBarsColumns;
  /** Leaves out the heading row, when `RankedBarsColumnHeadings` shows the headings on a title row above the list. */
  hideHeadings?: boolean;
  /** The bars' colour; `--chart-1` by default. */
  color?: string;
  /** A 0-1 share as text; a whole percentage by default, `null` for a list whose values are no parts of a total. */
  formatShare?: ((share: number) => string) | null;
  /** Shows the items in the order given instead of biggest first. */
  keepOrder?: boolean;
  /** Shows only the first rows; with `onShowAll`, a button under them shows the rest. */
  limit?: number;
  onShowAll?: () => void;
  showAllLabel?: string;
  /** Makes each row a button. */
  onSelect?: (item: RankedBarsItem) => void;
  /** A row button's accessible name ("Filter by /pricing"); its label by default. */
  itemLabel?: (item: RankedBarsItem) => string;
  /** Placeholder rows while the items load. */
  loading?: boolean;
  /** Shown in place of the list when there are no items. */
  emptyText?: ReactNode;
  /** Names the list for assistive tech. */
  label?: string;
  className?: string;
}

const defaultShare = (share: number) => `${Math.round(share * 100)}%`;
/** One number column's width when the list has columns, so the numbers line up under their headings. */
const NUMBER_COLUMN = 'w-20 text-right';

/**
 * The number columns' headings ("Pageviews", "Visitors") on their own, for a
 * title row above a list with the same `columns` and `hideHeadings`, such as a
 * `ChartSection`'s `actions`. The end padding matches the rows', so each
 * heading sits over its numbers.
 */
export function RankedBarsColumnHeadings({ columns, className }: Readonly<{ columns: RankedBarsColumns; className?: string }>) {
  return (
    <span className={cn('flex shrink-0 items-center gap-4 pr-2 text-xs text-muted-foreground', className)}>
      {columns.secondary !== undefined && <span className={NUMBER_COLUMN}>{columns.secondary}</span>}
      <span className={NUMBER_COLUMN}>{columns.value}</span>
    </span>
  );
}

export function RankedBars({
  items,
  columns,
  hideHeadings = false,
  color = 'var(--chart-1)',
  formatShare = defaultShare,
  keepOrder = false,
  limit,
  onShowAll,
  showAllLabel,
  onSelect,
  itemLabel,
  loading = false,
  emptyText,
  label,
  className,
}: Readonly<RankedBarsProps>) {
  const ranked = keepOrder ? items : [...items].sort((a, b) => b.value - a.value);
  const shown = limit === undefined ? ranked : ranked.slice(0, limit);
  const max = Math.max(0, ...ranked.map((item) => item.value));
  const total = ranked.reduce((sum, item) => sum + Math.max(item.value, 0), 0);
  const style = { '--rank-color': color } as CSSProperties;
  const twoNumbers = columns?.secondary !== undefined;

  const heading = columns && !hideHeadings && (
    <div className="flex items-center gap-2.5 px-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">{columns.label}</span>
      <RankedBarsColumnHeadings columns={columns} className="pr-0" />
    </div>
  );

  let list: ReactNode;
  if (loading) {
    list = (
      <div className="grid gap-1" aria-busy="true">
        {[0, 1, 2, 3, 4].map((row) => (
          <Skeleton key={row} className="h-8 w-full" />
        ))}
      </div>
    );
  } else if (items.length === 0 && emptyText !== undefined) {
    list = <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>;
  } else {
    list = (
      <ul className="grid grid-cols-[minmax(0,1fr)]" aria-label={label}>
        {shown.map((item) => {
          const width = max > 0 ? (Math.max(item.value, 0) / max) * 100 : 0;
          const content = (
            <>
              <span
                aria-hidden
                className="absolute inset-y-0 left-0 rounded-md bg-[color-mix(in_oklab,var(--rank-color)_16%,transparent)] transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${width}%` }}
              />
              {item.icon && <span className="relative flex size-5 shrink-0 items-center justify-center">{item.icon}</span>}
              <span className="relative min-w-0 flex-1 truncate" title={item.label}>
                {item.label}
              </span>
              <span className={cn('relative flex shrink-0 items-center text-muted-foreground tabular-nums', columns && 'gap-4')}>
                {formatShare && (
                  <span className="absolute right-full mr-3 whitespace-nowrap opacity-0 group-hover/rank:opacity-100 group-focus-within/rank:opacity-100">
                    {formatShare(total > 0 ? Math.max(item.value, 0) / total : 0)}
                  </span>
                )}
                {twoNumbers && <span className={NUMBER_COLUMN}>{item.secondary}</span>}
                <span className={cn(columns && NUMBER_COLUMN, columns && 'text-foreground')}>{item.display}</span>
              </span>
            </>
          );
          const row = 'relative flex h-8 w-full items-center gap-2.5 px-2 text-left text-sm';
          return (
            <li
              key={item.key}
              className={cn(
                'group/rank rounded-md py-0.5 hover:bg-[color-mix(in_oklab,var(--rank-color)_6%,transparent)]',
                item.selected && 'ring-1 ring-inset ring-[color-mix(in_oklab,var(--rank-color)_60%,transparent)]',
              )}
            >
              {onSelect && item.selectable !== false ? (
                <button
                  type="button"
                  aria-pressed={item.selected}
                  aria-label={itemLabel?.(item)}
                  className={cn(row, 'rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring')}
                  onClick={() => onSelect(item)}
                >
                  {content}
                </button>
              ) : (
                <div className={row}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-2', className)} style={style}>
      {heading}
      {list}
      {!loading && onShowAll && limit !== undefined && ranked.length > limit && (
        <div className="flex justify-center">
          <Button type="button" variant="outline" size="sm" onClick={onShowAll}>
            {showAllLabel}
          </Button>
        </div>
      )}
    </div>
  );
}
