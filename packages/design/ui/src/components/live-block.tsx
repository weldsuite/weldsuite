import type { ComponentType, ReactNode } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { cn } from '@weldsuite/ui/lib/utils';
import { Button } from './button';
import { Skeleton } from './skeleton';

type IconComponent = ComponentType<{ className?: string }>;

// These blocks sit inside the document editor, whose stylesheet restyles what
// it takes for content: it resets any svg without a `size-*` class, sizes every
// `<p>`, colours every link and fixes the layout of tables. Hence `size-*`,
// `<div>` text, and the `!` on links and the table.

export interface LiveBlockProps {
  /** Decorative: the title names the block. */
  icon: IconComponent;
  /** The source's name, or what kind of block this is while there is none to show. */
  title: string;
  /** Muted text after the title, for example how many rows there are. */
  meta?: string;
  /** Where the data lives; opens in a new tab, so the document stays open. */
  openHref?: string;
  openLabel?: string;
  onRefresh?: () => void;
  refreshLabel?: string;
  /** Data is being fetched while the block already shows some. */
  refreshing?: boolean;
  /**
   * Take the height of the element around it, which then needs one, and scroll
   * inside: for a block with a size of its own, as on a whiteboard.
   */
  fill?: boolean;
  /** More buttons, at the end of the header. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

/**
 * The frame of a live block: WeldSuite data shown inside a document. It only
 * draws; the host loads the data with the reader's own access and picks what
 * goes inside: a `LiveBlockTable`, a chart, `LiveBlockSkeleton` or a
 * `LiveBlockMessage`. It holds no translations: every word comes from props.
 */
export function LiveBlock({
  icon: Icon,
  title,
  meta,
  openHref,
  openLabel,
  onRefresh,
  refreshLabel,
  refreshing = false,
  fill = false,
  actions,
  children,
  className,
}: Readonly<LiveBlockProps>) {
  return (
    <section
      aria-label={title}
      aria-busy={refreshing}
      className={cn('w-full min-w-0 overflow-hidden rounded-lg border bg-card text-card-foreground', fill && 'flex h-full flex-col', className)}
    >
      <header className="flex min-h-10 shrink-0 items-center gap-2 border-b bg-muted/30 py-1 pr-1.5 pl-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 truncate text-sm font-medium" title={title}>
          {title}
        </span>
        {meta && <span className="shrink-0 text-xs text-muted-foreground">{meta}</span>}
        <span className="ml-auto flex shrink-0 items-center">
          {onRefresh && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={refreshLabel}
              title={refreshLabel}
              onClick={onRefresh}
              disabled={refreshing}
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'motion-safe:animate-spin')} />
            </Button>
          )}
          {openHref && (
            <Button asChild variant="ghost" size="icon" className="size-7">
              <a href={openHref} target="_blank" rel="noopener noreferrer" aria-label={openLabel} title={openLabel} className="text-foreground!">
                <ExternalLink className="size-3.5" />
              </a>
            </Button>
          )}
          {actions}
        </span>
      </header>
      {fill ? <div className="group/fill flex min-h-0 flex-1 flex-col overflow-auto" data-fill="">{children}</div> : children}
    </section>
  );
}

export interface LiveBlockMessageProps {
  icon?: IconComponent;
  title: string;
  description?: string;
  action?: ReactNode;
}

/** What a live block says instead of data: no access, no longer available, failed to load, nothing in it. */
export function LiveBlockMessage({ icon: Icon, title, description, action }: Readonly<LiveBlockMessageProps>) {
  return (
    <div className="flex flex-col items-center gap-1 px-6 py-8 text-center">
      {Icon && <Icon className="mb-1 size-6 text-muted-foreground/60" aria-hidden />}
      <div className="text-sm font-medium">{title}</div>
      {description && <div className="max-w-md text-sm text-muted-foreground">{description}</div>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

/** The rows of a live block while its data loads. */
export function LiveBlockSkeleton({ rows = 4, label }: Readonly<{ rows?: number; label?: string }>) {
  return (
    <div className="space-y-3 p-3">
      {/* `output` announces the label, without drawing it. */}
      {label && <output className="sr-only">{label}</output>}
      {Array.from({ length: rows }, (_, row) => (
        <Skeleton key={row} className="h-4 w-full" />
      ))}
    </div>
  );
}

export interface LiveBlockTableColumn {
  key: string;
  label: string;
  /** Numbers line up at the end. */
  align?: 'start' | 'end';
}

export interface LiveBlockTableRow {
  key: string;
  /** The record behind the row: its first cell links there, in a new tab. */
  href?: string;
  /** One per column, already formatted. An empty text shows as an empty cell. */
  cells: string[];
}

export interface LiveBlockTableProps {
  /** Names the scrolling region for screen readers, usually the source's name. */
  label: string;
  columns: LiveBlockTableColumn[];
  rows: LiveBlockTableRow[];
  /** Text under the rows, for example that there are more than these. */
  footer?: ReactNode;
}

/**
 * A read-only table that scrolls inside its block, both ways, so a wide
 * source never widens the page. The region takes focus, which lets the arrow
 * keys scroll it.
 */
export function LiveBlockTable({ label, columns, rows, footer }: Readonly<LiveBlockTableProps>) {
  return (
    <>
      <div
        role="region"
        aria-label={label}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container needs focus to scroll by keyboard
        tabIndex={0}
        className="max-h-96 overflow-auto overscroll-x-contain group-data-fill/fill:max-h-none group-data-fill/fill:min-h-0 group-data-fill/fill:flex-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        <table className="w-full table-auto! border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(
                    // The shadow closes the hairline rows would show through above it when the block is scaled.
                    'sticky top-0 z-10 border-b bg-card shadow-[0_-1px_0_var(--card)] px-3 py-2 text-xs font-medium whitespace-nowrap text-muted-foreground',
                    column.align === 'end' ? 'text-right' : 'text-left',
                  )}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="group hover:bg-muted/40">
                {columns.map((column, index) => {
                  const cell = row.cells[index] ?? '';
                  return (
                    <td
                      key={column.key}
                      title={cell || undefined}
                      className={cn(
                        'max-w-72 truncate border-b px-3 py-2 group-last:border-b-0',
                        column.align === 'end' ? 'text-right tabular-nums' : 'text-left',
                      )}
                    >
                      {index === 0 && row.href && cell ? (
                        <a
                          href={row.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-foreground! no-underline! hover:underline!"
                        >
                          {cell}
                        </a>
                      ) : (
                        cell
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {footer && <div className="shrink-0 border-t px-3 py-2 text-xs text-muted-foreground">{footer}</div>}
    </>
  );
}
