import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { EntityGridSkeleton } from '@/components/entity-grid/components/grid-skeleton';

/*
 * WeldData's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code, so skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** Find leads (`/welddata`): the 400px filter panel on the left, the results grid beside it. */
export function DataFindLeadsSkeleton() {
  return (
    <ScreenSkeleton className="flex-row">
      <aside className="w-[400px] shrink-0 space-y-5 border-r p-4 pr-3">
        <Skeleton className="h-9 w-full" />
        <div className="space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-9 w-full" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-full" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-9 w-full" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-9 w-full" />
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <EntityGridSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** A saved list (`/welddata/lists/$id`): the leads grid. */
export function DataListSkeleton() {
  return <EntityGridSkeleton />;
}
