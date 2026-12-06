import type { ComponentProps } from 'react';
import { Badge } from '@weldsuite/ui/components/badge';
import { cn } from '@weldsuite/ui/lib/utils';

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';

export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'unknown'];

const SEVERITY_CLASSES: Record<Severity, string> = {
  critical: 'bg-red-600 text-white dark:bg-red-500/90',
  high: 'bg-orange-500/15 text-orange-700 dark:bg-orange-500/20 dark:text-orange-300',
  medium: 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
  low: 'bg-sky-500/15 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300',
  unknown: 'bg-muted text-muted-foreground',
};

export type SeverityBadgeProps = {
  severity: Severity;
  /** The written severity ("Critical"): text, not colour, carries the meaning. */
  children: React.ReactNode;
} & Omit<ComponentProps<typeof Badge>, 'variant' | 'children'>;

/**
 * A vulnerability or finding severity in five steps, from `critical` (solid
 * red) to `unknown` (muted). The label comes from the caller so it can be
 * translated; the colours hold in light and dark mode.
 */
export function SeverityBadge({ severity, className, children, ...props }: Readonly<SeverityBadgeProps>) {
  return (
    <Badge
      variant="outline"
      data-severity={severity}
      className={cn('border-transparent', SEVERITY_CLASSES[severity], className)}
      {...props}
    >
      {children}
    </Badge>
  );
}
