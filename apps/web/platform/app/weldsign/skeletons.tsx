import { DashboardPageSkeleton, ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldSign's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code, so skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** Signature requests (`/weldsign` and its folder pages): the filter and search bar, then the request table. */
export function SignHomeSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={4} avatar={false} />
    </ScreenSkeleton>
  );
}

/** Templates (`/weldsign/templates`): the search bar, then the template table. */
export function SignTemplatesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} />
      <TableSkeleton columns={2} avatar={false} />
    </ScreenSkeleton>
  );
}

/**
 * The request and template editors (`/weldsign/$envelopeId`,
 * `/weldsign/templates/$templateId`): the 53px bar (back, title, step tabs),
 * a document column, and the Back / Next footer.
 */
export function SignEditorSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex min-h-[53px] shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2">
        <Skeleton className="size-[30px] shrink-0" />
        <Skeleton className="ml-1 h-5 w-48" />
        <Skeleton className="h-5 w-16 rounded-full" />
        <div className="ml-auto hidden items-center gap-2 md:flex">
          <Skeleton className="h-7 w-28" />
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-7 w-20" />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="mx-auto w-full max-w-3xl space-y-4 p-6">
          <div className="flex items-center justify-between">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-8 w-32" />
          </div>
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
        </div>
      </div>
      <div className="flex items-center justify-between border-t px-4 py-3 sm:px-6">
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-8 w-20" />
      </div>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldsign/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function SignAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
