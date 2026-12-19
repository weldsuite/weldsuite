/**
 * Pieces the list visuals share (meetings, tickets, emails, invoices,
 * pipeline, progress, activity). Each list is drawn with its own app's rows,
 * so what is shared is reading the dates the AI passes and the frame of an
 * app list row: its divider, its group header and its click target.
 */

import { cn } from '@/lib/utils';

/** A moment as the AI passed it: a plain `2026-12-18` is that day here, a timestamp its local time. Null when it does not parse. */
export function parseMoment(value: string | undefined): Date | null {
  if (!value) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Whether the AI passed a date without a time. */
export function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * The bar above a group of rows, as `EntityList` draws it on the app list
 * pages (WeldMeet's Upcoming, WeldBooks' invoices): a muted strip with the
 * group's name and a count chip.
 */
export function ListGroupHeader({ label, count }: Readonly<{ label: string; count: number }>) {
  return (
    <div className="relative flex h-8 items-center gap-2 border-b border-border/70 bg-background px-3 md:px-4">
      <div className="pointer-events-none absolute inset-0 bg-muted/50" />
      <span className="relative text-xs font-medium text-muted-foreground">{label}</span>
      <span className="relative flex h-[16px] min-w-[16px] -translate-y-px items-center justify-center rounded-[5px] border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground">
        <span className="translate-y-[1px]">{count}</span>
      </span>
    </div>
  );
}

/**
 * The click target of an app list row (WeldFlow's projects, WeldMeet's
 * meetings): a button stretched over the whole row; links and controls in the
 * row sit above it with `relative z-[1]`.
 */
export function RowOverlay({
  label,
  onClick,
  onMouseDown,
}: Readonly<{ label: string; onClick: (event: React.MouseEvent) => void; onMouseDown?: (event: React.MouseEvent) => void }>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      onMouseDown={onMouseDown}
      onAuxClick={onMouseDown}
      className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    />
  );
}

/** The divider, hover and spacing of an app list row (WeldFlow's projects, WeldMeet's meetings). */
export function appRowClass(acts: boolean, gap = 'gap-4'): string {
  return cn(
    'group relative flex items-center px-4 py-3 border-b border-gray-200/70 dark:border-border',
    gap,
    acts && 'cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50',
  );
}
