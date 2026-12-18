import type { ComponentType, ReactNode } from 'react';
import { cn } from '@weldsuite/ui/lib/utils';

export type ActivityTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

export interface ActivityTimelineItem {
  id: string;
  /** What happened, in words. */
  title: ReactNode;
  /** A second line: to whom, how much, why. */
  description?: ReactNode;
  /** The moment as the reader should see it (already formatted). */
  time?: string;
  /** The same moment machine readable (ISO 8601), for `<time dateTime>`. */
  dateTime?: string;
  /** Decorative: the title names the event. */
  icon?: ComponentType<{ className?: string }>;
  /** Colours the marker. Pair it with words in the title: colour alone says nothing. */
  tone?: ActivityTone;
  /** Has not happened yet (a reminder that is scheduled). Drawn dashed and muted; an empty ring in the small size. */
  upcoming?: boolean;
  /** Said to screen readers in front of the title when `upcoming` or the tone needs it, e.g. "Planned:". */
  srPrefix?: string;
}

export interface ActivityTimelineProps {
  items: readonly ActivityTimelineItem[];
  /** Accessible name of the list. */
  label: string;
  /**
   * `sm` is for a few steps in a narrow column (a plan, a schedule): small
   * markers, the time at the end of the title line, a solid rail, and
   * upcoming steps as empty rings that keep their text colour, as the empty
   * ring already says they are to come.
   */
  size?: 'default' | 'sm';
  className?: string;
}

const MARKER: Record<ActivityTone, string> = {
  neutral: 'border-border bg-muted text-muted-foreground',
  primary: 'border-foreground bg-foreground text-background',
  success: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  danger: 'border-destructive/40 bg-destructive/10 text-destructive',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400',
};

/**
 * A vertical list of what happened to a record, oldest first as given: a
 * marker on a rail, the event in words, a second line and the time. It is an
 * ordered list, so a screen reader announces "3 of 5"; events that are still
 * to come (`upcoming`), and the rail leading to them, are drawn dashed (in
 * the small size, solid: there the empty ring says it). It
 * holds no translations: every word comes from props.
 */
export function ActivityTimeline({ items, label, size = 'default', className }: Readonly<ActivityTimelineProps>) {
  const small = size === 'sm';
  return (
    <ol aria-label={label} data-size={size} className={cn('m-0 list-none p-0', className)}>
      {items.map((item, index) => {
        const next = items[index + 1];
        return (
          <li
            key={item.id}
            data-upcoming={item.upcoming ? '' : undefined}
            className={cn('relative flex gap-3 last:pb-0', small ? 'pb-5' : 'pb-4')}
          >
            {next ? (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute w-px -translate-x-1/2',
                  // From the bottom of this marker to the top of the next one.
                  small ? 'top-[18px] -bottom-0.5 left-2' : 'top-6 bottom-0 left-3',
                  railClass(small, item, next),
                )}
              />
            ) : null}
            <TimelineMarker item={item} small={small} />
            {small ? <SmallItemText item={item} /> : <ItemText item={item} />}
          </li>
        );
      })}
    </ol>
  );
}

/**
 * The rail from an item to the next: solid in the small size (on a tinted
 * column the default hairline is too faint), dashed towards an event still
 * to come in the default size.
 */
function railClass(small: boolean, item: ActivityTimelineItem, next: ActivityTimelineItem): string {
  if (small) return 'bg-foreground/15';
  return item.upcoming || next.upcoming ? 'border-l border-dashed border-border' : 'bg-border';
}

function TimelineMarker({ item, small }: Readonly<{ item: ActivityTimelineItem; small: boolean }>) {
  const Icon = item.icon;
  // Small upcoming markers stay empty rings: an empty ring reads as "to come" on its own.
  const empty = small && item.upcoming;
  const upcomingRing = small ? 'border-foreground/25' : 'border-dashed border-border';
  let marker: ReactNode = null;
  if (!empty && Icon) marker = <Icon className={small ? 'size-2.5' : 'size-3.5'} />;
  else if (!empty) marker = <span className={cn('rounded-full bg-current', small ? 'size-1' : 'size-1.5')} />;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative z-[1] flex shrink-0 items-center justify-center rounded-full border',
        small ? 'mt-0.5 size-4 [&_svg]:size-2.5' : 'size-6 [&_svg]:size-3.5',
        item.upcoming ? cn(upcomingRing, 'bg-background text-muted-foreground') : MARKER[item.tone ?? 'neutral'],
      )}
    >
      {marker}
    </span>
  );
}

function ItemTitle({ item, className }: Readonly<{ item: ActivityTimelineItem; className: string }>) {
  return (
    <p className={className}>
      {item.srPrefix ? <span className="sr-only">{item.srPrefix} </span> : null}
      {item.title}
    </p>
  );
}

/** Small size: the time at the end of the title line. */
function SmallItemText({ item }: Readonly<{ item: ActivityTimelineItem }>) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-3">
        <ItemTitle item={item} className="text-sm leading-5 font-medium text-pretty" />
        {item.time ? (
          <time dateTime={item.dateTime} className="shrink-0 text-[13px] leading-5 tabular-nums text-muted-foreground">
            {item.time}
          </time>
        ) : null}
      </div>
      {item.description ? (
        <p className="text-[13px] leading-5 text-muted-foreground text-pretty">{item.description}</p>
      ) : null}
    </div>
  );
}

/** Default size: title, description, then the time; muted while still to come. */
function ItemText({ item }: Readonly<{ item: ActivityTimelineItem }>) {
  return (
    <div className={cn('min-w-0 flex-1 pt-0.5', item.upcoming && 'text-muted-foreground')}>
      <ItemTitle item={item} className="text-sm leading-snug font-medium text-pretty" />
      {item.description ? (
        <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground text-pretty">{item.description}</p>
      ) : null}
      {item.time ? (
        <time dateTime={item.dateTime} className="mt-0.5 block text-xs tabular-nums text-muted-foreground">
          {item.time}
        </time>
      ) : null}
    </div>
  );
}
