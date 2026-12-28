import { DetailHeaderSkeleton, FieldGridSkeleton, ScreenSkeleton, SectionCardSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldObjects' (custom objects) screen skeletons. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** A custom object's records (`/objects/$slug`): its title row, the grid toolbar with the create button, then the rows. */
export function ObjectListSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="shrink-0 space-y-1 border-b px-6 py-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <ToolbarSkeleton filters={2} actions={1} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** A custom object's record (`/objects/$slug/$recordId`): the title row with its actions, field cards on the left, related panels on the right. */
export function ObjectRecordSkeleton() {
  return (
    <ScreenSkeleton className="overflow-hidden">
      <div className="shrink-0 border-b px-6 py-4">
        <DetailHeaderSkeleton back badges={0} actions={2} />
      </div>
      <div className="grid gap-6 p-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <SectionCardSkeleton>
            <FieldGridSkeleton rows={6} />
          </SectionCardSkeleton>
        </div>
        <div className="space-y-6">
          <SectionCardSkeleton lines={2} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}
