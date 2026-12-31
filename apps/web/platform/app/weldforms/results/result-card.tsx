import type { ReactNode } from 'react';
import { CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { CHART_DRAG_HANDLE } from '@/app/weldflow/analytics/_components/report-chart-grid';
import { cn } from '@/lib/utils';

/** What the grid gives every chart: whether it is being arranged, and its menu then. */
export interface ResultCardFrame {
  editing: boolean;
  menu: ReactNode;
}

/** One chart straight on the page, as a report's charts are: the title, a line under it, then the chart. */
export function ResultCard({
  title,
  description,
  actions,
  frame: { editing, menu },
  children,
}: Readonly<{ title: ReactNode; description?: ReactNode; actions?: ReactNode; frame: ResultCardFrame; children: ReactNode }>) {
  return (
    <div className="flex h-full flex-col gap-5 overflow-hidden pb-6">
      <CardHeader className={cn('gap-0.5 px-0', editing && `${CHART_DRAG_HANDLE} cursor-grab touch-none select-none active:cursor-grabbing`)}>
        <CardTitle className="line-clamp-2 text-base leading-5">{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
        {(editing || actions) && <CardAction>{editing ? menu : actions}</CardAction>}
      </CardHeader>
      {/* What does not fit scrolls in the chart's own box. */}
      <CardContent className={cn('min-h-0 flex-1 overflow-y-auto px-0', editing && 'pointer-events-none')}>{children}</CardContent>
    </div>
  );
}

/** In place of a chart that has nothing to draw. */
export function ResultCardMessage({ children }: Readonly<{ children: ReactNode }>) {
  return <p className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">{children}</p>;
}
