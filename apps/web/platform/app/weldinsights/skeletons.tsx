import {
  DashboardPageSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldInsights' screen skeletons: the route's `pendingComponent` and what the
 * page shows until the installed apps and permissions are known. Route-tree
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

/** The dashboard (`/weldinsights`): title row, then a few app sections. */
export function WeldInsightsSkeleton() {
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
