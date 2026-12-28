import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { EntityGridSkeleton } from '@/components/entity-grid/components/grid-skeleton';

/*
 * WeldData's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code, so skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/**
 * Find leads (`/welddata`): the filter panel on the left (from `lg`), the results
 * grid beside it. The grid skeleton announces loading, so the row is a plain
 * box rather than a `ScreenSkeleton` (which would announce it a second time).
 */
export function DataFindLeadsSkeleton() {
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 overflow-hidden">
      <aside aria-hidden="true" className="hidden w-[320px] shrink-0 space-y-5 border-r p-4 pr-3 lg:block xl:w-[400px]">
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
    </div>
  );
}

/** A saved list (`/welddata/lists/$id`): the leads grid. */
export function DataListSkeleton() {
  return <EntityGridSkeleton />;
}
