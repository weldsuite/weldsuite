import {
  ChartSkeleton,
  DashboardPageSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldInsights' screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. The report screens mirror
 * WeldFlow's (`app/weldflow/skeletons.tsx`), whose design they share. Route-tree
 * code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** One app's section while its numbers load: its heading and the tiles. */
export function InsightSectionSkeleton({ tiles = 4 }: Readonly<{ tiles?: number }>) {
  return (
    <ScreenSkeleton inline className="space-y-3">
      <Skeleton className="h-6 w-40" />
      <KpiGridSkeleton count={tiles} />
    </ScreenSkeleton>
  );
}

/** The overview (`/weldinsights/overview`): title row, then a few app sections. */
export function InsightsOverviewSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={1} description>
        <div className="space-y-8">
          <InsightSectionSkeleton />
          <InsightSectionSkeleton />
        </div>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The saved reports (`/weldinsights`): the toolbar, then the list. */
export function InsightReportsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} />
      <TableSkeleton columns={3} avatar={false} />
    </ScreenSkeleton>
  );
}

/** One report (`/weldinsights/reports/$id`): a 53px bar with back, title and buttons, then a two-column grid of charts. */
export function InsightReportSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-4 border-b border-border px-3 md:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-8 shrink-0" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-7xl px-3 py-6 md:px-4">
        <div className="grid gap-4 md:grid-cols-2">
          <SectionCardSkeleton>
            <ChartSkeleton variant="bars" height={300} />
          </SectionCardSkeleton>
          <SectionCardSkeleton>
            <ChartSkeleton variant="donut" height={300} />
          </SectionCardSkeleton>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The chart builder (`/weldinsights/reports/$id/builder`): the chart, with the settings column on the right. */
export function InsightBuilderSkeleton() {
  return (
    <ScreenSkeleton className="flex-row overflow-hidden bg-gray-50/50 dark:bg-background/50">
      <div className="relative flex min-w-0 flex-1 items-center justify-center p-8">
        <Skeleton className="absolute left-6 top-6 h-9 w-36" />
        <Skeleton className="absolute right-6 top-6 h-8 w-20" />
        <div className="w-full max-w-3xl">
          <ChartSkeleton variant="bars" height={320} />
        </div>
      </div>
      <div className="hidden w-[360px] shrink-0 flex-col gap-5 border-l border-border/50 bg-white p-5 dark:bg-background md:flex">
        <Skeleton className="h-5 w-32" />
        {['a', 'b', 'c', 'd', 'e'].map((field) => (
          <div key={field} className="space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}
