/**
 * One block of a dashboard's grid, bare on the page (no border, background or
 * footer), as on the WeldBooks dashboard: a title in the figures' regular
 * weight, with an explanation in a tooltip on hover (`info`) and the block's
 * own buttons on the title row (`actions`), then the body: a chart, a ranked
 * list, a table.
 *
 * The title can be text, the app's router link to the full report, or a
 * `MetricPicker` that picks what the block shows.
 */

import type { ReactElement, ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { cn } from '@weldsuite/ui/lib/utils';

export interface ChartSectionProps {
  title: string | ReactElement;
  /** What the figure means, in a tooltip over the title. */
  info?: string;
  /** Buttons at the end of the title row (a menu, "Export CSV", "Add goal"). */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function ChartSection({ title, info, actions, children, className }: Readonly<ChartSectionProps>) {
  const heading = typeof title === 'string' ? <span>{title}</span> : title;
  return (
    <div className={cn('group/card flex min-w-0 flex-col', className)}>
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm">
          {info ? (
            <Tooltip>
              <TooltipTrigger asChild>{heading}</TooltipTrigger>
              <TooltipContent side="top" align="start" className="max-w-60">
                {info}
              </TooltipContent>
            </Tooltip>
          ) : (
            heading
          )}
        </h3>
        {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
      </div>
      <div className="mt-3 flex flex-1 flex-col">{children}</div>
    </div>
  );
}
