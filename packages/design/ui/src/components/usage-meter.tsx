import type * as React from 'react';
import { cn } from '@weldsuite/ui/lib/utils';

export type UsageMeterTone = 'default' | 'warning' | 'danger';

export interface UsageMeterProps extends Omit<React.ComponentProps<'div'>, 'children'> {
  /** How much is used. May be above `max`: the part beyond it shows as a second segment. */
  value: number;
  /** The allowance. */
  max: number;
  /**
   * Colours the fill, or above `max` the part beyond it (the allowance part
   * then turns neutral).
   * @default "default"
   */
  tone?: UsageMeterTone;
}

const TONE: Record<UsageMeterTone, string> = {
  default: 'bg-primary',
  warning: 'bg-amber-500',
  danger: 'bg-destructive',
};

/**
 * A slim usage bar against an allowance, which also shows going over it:
 * above `max` the bar splits into the allowance and the overage. Give it an
 * `aria-label`, and an `aria-valuetext` with the numbers as people read them.
 *
 * @example
 * <UsageMeter value={11380} max={10000} tone="warning" aria-label="Recordings" aria-valuetext="11,380 of 10,000" />
 */
export function UsageMeter({ value, max, tone = 'default', className, ...props }: Readonly<UsageMeterProps>) {
  const used = Math.max(0, value);
  const over = max > 0 && used > max;
  let within = 0;
  if (over) within = (max / used) * 100;
  else if (max > 0) within = (used / max) * 100;

  return (
    <div
      role="meter"
      aria-valuemin={0}
      aria-valuemax={Math.max(max, used)}
      aria-valuenow={used}
      data-slot="usage-meter"
      className={cn('flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted', className)}
      {...props}
    >
      <div
        data-slot="usage-meter-fill"
        className={cn('h-full shrink-0 rounded-full', over ? 'bg-foreground/70' : TONE[tone])}
        style={{ width: `${within}%` }}
      />
      {over && <div data-slot="usage-meter-overage" className={cn('h-full flex-1 rounded-full', TONE[tone])} />}
    </div>
  );
}
