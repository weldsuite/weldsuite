import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { DashboardPageSkeleton, KpiGridSkeleton, ScreenSkeleton, TableSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldAds' screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Every page is a `p-6` column
 * with a `text-2xl` title and a muted description. Route-tree code, so
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The title, the description, and an optional button on the right. */
function AdsTitleRow({ action = false }: Readonly<{ action?: boolean }>) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <Skeleton className="h-8 w-56 max-w-full" />
        <Skeleton className="h-5 w-80 max-w-full" />
      </div>
      {action && <Skeleton className="h-9 w-32" />}
    </div>
  );
}

/** Overview (`/weldads`): the title, then three linked count tiles. */
export function AdsOverviewSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-6">
      <AdsTitleRow />
      <KpiGridSkeleton count={3} className="sm:grid-cols-1 md:grid-cols-3 lg:grid-cols-3" />
    </ScreenSkeleton>
  );
}

/** Ad accounts (`/weldads/accounts`): the title with Add ad account, then a bordered list of accounts with a switch. */
export function AdsAccountsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-6">
      <AdsTitleRow action />
      <div className="divide-y rounded-lg border">
        {['a', 'b', 'c', 'd'].map((key) => (
          <div key={key} className="flex items-center justify-between gap-4 p-4">
            <div className="space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-28" />
            </div>
            <Skeleton className="h-5 w-9 rounded-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Campaigns (`/weldads/campaigns`): the title with "Create campaign", then the campaign table. */
export function AdsCampaignsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-6">
      <AdsTitleRow action />
      <div className="overflow-hidden rounded-lg border">
        <TableSkeleton columns={6} avatar={false} rows={6} />
      </div>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldads/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function AdsAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
