'use client';

/**
 * "As of 14:32": when the numbers on a page were read, in the app's locale
 * (the date comes with the time when it was not today), as a `<time>` element,
 * with an optional refresh button. While it refreshes the button is disabled,
 * its icon spins (not with reduced motion) and a polite live region says so.
 */

import { RefreshCw } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { cn } from '@weldsuite/ui/lib/utils';

export interface AsOfStampProps {
  /** When the numbers were read: an ISO 8601 string or a Date. */
  asOf: string | Date;
  /** Shows a refresh button that calls this. */
  onRefresh?: () => void;
  refreshing?: boolean;
  /** IANA zone to show the time in; the browser's when left out. */
  timeZone?: string;
  /** "Now", to tell today from another day; the clock when left out. */
  now?: Date;
  className?: string;
}

/** The time of `date` ("14:32"), with the date before it when it is not the same day as `now`. */
export function formatAsOf(locale: string, date: Date, now: Date, timeZone?: string): string {
  const options = { timeZone } satisfies Intl.DateTimeFormatOptions;
  let sameDay: boolean;
  let time: Intl.DateTimeFormat;
  let full: Intl.DateTimeFormat;
  try {
    time = new Intl.DateTimeFormat(locale, { ...options, timeStyle: 'short' });
    full = new Intl.DateTimeFormat(locale, { ...options, dateStyle: 'medium', timeStyle: 'short' });
    const day = new Intl.DateTimeFormat('en-CA', { ...options, dateStyle: 'short' });
    sameDay = day.format(date) === day.format(now);
  } catch {
    // An unknown locale or zone: the browser's own.
    time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
    full = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    sameDay = date.toDateString() === now.toDateString();
  }
  return (sameDay ? time : full).format(date);
}

export function AsOfStamp({ asOf, onRefresh, refreshing = false, timeZone, now, className }: Readonly<AsOfStampProps>) {
  const { locale, asOfStamp } = useUiLabels();
  const date = asOf instanceof Date ? asOf : new Date(asOf);
  const valid = !Number.isNaN(date.getTime());
  const when = valid ? formatAsOf(locale, date, now ?? new Date(), timeZone) : '';
  const [before = '', after = ''] = asOfStamp.asOf.split('{when}');

  return (
    <span className={cn('inline-flex items-center gap-1 text-xs text-muted-foreground', className)}>
      <span>
        {before}
        {valid ? <time dateTime={date.toISOString()}>{when}</time> : null}
        {after}
      </span>
      {onRefresh && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={asOfStamp.refresh}
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw className={cn(refreshing && 'animate-spin motion-reduce:animate-none')} aria-hidden />
        </Button>
      )}
      <span role="status" className="sr-only">
        {refreshing ? asOfStamp.refreshing : ''}
      </span>
    </span>
  );
}
