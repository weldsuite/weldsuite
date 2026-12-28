import type { ComponentType, ReactNode } from 'react';
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { formatNumber, fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { useUiLabels } from '@weldsuite/ui/providers/ui-labels-provider';
import { cn } from '@weldsuite/ui/lib/utils';

export type KpiTone = 'default' | 'warning' | 'danger' | 'success';

const TONE_CLASS: Record<KpiTone, string | undefined> = {
  default: undefined,
  warning: 'text-amber-600 dark:text-amber-400',
  danger: 'text-destructive',
  success: 'text-emerald-600 dark:text-emerald-400',
};

/**
 * The row of KPI tiles at the top of a dashboard: 1, 2 or 4 columns by width.
 * `fit="viewport"` (default) follows the window; `fit="container"` follows the
 * space the grid itself gets, for tiles in a narrow side panel on a wide
 * screen (an AI reply in the WeldAgent panel), with a tighter gap.
 * `twoLineLabels` keeps room for two lines above every value, so the values
 * line up when some of the labels wrap.
 */
export function KpiGrid({
  children,
  className,
  fit = 'viewport',
  twoLineLabels = false,
}: Readonly<{ children: ReactNode; className?: string; fit?: 'viewport' | 'container'; twoLineLabels?: boolean }>) {
  if (fit === 'container') {
    return (
      <div className="@container">
        <div className={cn('grid grid-cols-1 gap-3 @[20rem]:grid-cols-2 @[40rem]:grid-cols-4', className)}>{children}</div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        'grid gap-4 sm:grid-cols-2 lg:grid-cols-4',
        twoLineLabels && 'sm:[&_[data-slot=card-header]]:min-h-12 [&_[data-slot=card-title]]:leading-5',
        className,
      )}
    >
      {children}
    </div>
  );
}

export interface KpiCardProps {
  label: string;
  value: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  /** A short line under the value ("3 overdue", "vs. last month"). */
  hint?: ReactNode;
  /** Colors the value: amber for warning, red for danger, green for success. */
  tone?: KpiTone;
  /** `large` for a tile read from a distance (a wallboard): a much bigger value. */
  size?: 'default' | 'large';
  /** Shows a skeleton in place of the value. */
  loading?: boolean;
  /**
   * Hover treatment for a tile that is a link or button. The tile renders no
   * link itself (the app's router owns that): wrap it, for example
   * `<Link to="/orders" className="block rounded-xl"><KpiCard interactive … /></Link>`.
   */
  interactive?: boolean;
  className?: string;
}

/** One KPI tile: muted label and icon on top, a large value, an optional hint. */
export function KpiCard({
  label,
  value,
  icon: Icon,
  hint,
  tone = 'default',
  size = 'default',
  loading = false,
  interactive = false,
  className,
}: Readonly<KpiCardProps>) {
  return (
    <Card className={cn('h-full', interactive && 'transition-colors hover:bg-accent/40', className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
      </CardHeader>
      <CardContent>
        {loading ? (
          <Skeleton className="h-8 w-16" />
        ) : (
          <div
            className={cn(
              'font-bold tabular-nums',
              size === 'large' ? 'text-5xl leading-tight xl:text-6xl' : 'text-2xl',
              TONE_CLASS[tone],
            )}
          >
            {value}
          </div>
        )}
        {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

export interface KpiDeltaProps {
  direction: 'up' | 'down' | 'flat';
  /** Percent change (12.5 for +12.5%); `null` when the previous value was 0 or missing. */
  percent: number | null;
  /** Whether the change is good news: green for true, red for false, muted for `null` (a neutral metric). */
  good: boolean | null;
  /** Visible text after the figure ("vs previous period"). */
  suffix?: ReactNode;
  className?: string;
}

const DELTA_ICON = { up: ArrowUp, down: ArrowDown, flat: ArrowRight } as const;

/**
 * The change of a KPI against the previous period: an arrow and the percent,
 * coloured by whether the change is good, and a full sentence for screen
 * readers ("up 12.5% compared with the previous period"). Renders spans only,
 * so it fits a `KpiCard` hint.
 */
export function KpiDelta({ direction, percent, good, suffix, className }: Readonly<KpiDeltaProps>) {
  const { locale, kpiDelta } = useUiLabels();
  const Icon = DELTA_ICON[direction];
  const size = percent === null ? null : Math.abs(percent);
  const shown = size === null ? null : formatNumber(locale, size / 100, { style: 'percent', maximumFractionDigits: 1 });
  let sentence: string;
  if (direction === 'flat') sentence = kpiDelta.flat;
  else if (shown === null) sentence = direction === 'up' ? kpiDelta.upNoPercent : kpiDelta.downNoPercent;
  else sentence = fillTemplate(direction === 'up' ? kpiDelta.up : kpiDelta.down, { percent: shown });

  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-1.5', className)}>
      <span
        className={cn(
          'inline-flex items-center gap-0.5 font-medium tabular-nums',
          good === true && 'text-emerald-600 dark:text-emerald-400',
          good === false && 'text-destructive',
          good === null && 'text-muted-foreground',
        )}
      >
        <Icon aria-hidden className="size-3" />
        {shown !== null && <span aria-hidden>{shown}</span>}
        <span className="sr-only">{sentence}</span>
      </span>
      {suffix && <span aria-hidden>{suffix}</span>}
    </span>
  );
}
