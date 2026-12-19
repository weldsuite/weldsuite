import { ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldDrive's screen skeletons. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The file grid under the toolbar: a folders row, then file cards (241px squares, as `DriveFileCard`). */
export function DriveGridContentSkeleton() {
  return (
    <ScreenSkeleton className="block p-4">
      <Skeleton className="mb-3 ml-1 h-3 w-16" />
      <div className="mb-6 grid grid-cols-[repeat(auto-fill,241px)] gap-4">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-[89px] rounded-xl" />
        ))}
      </div>
      <Skeleton className="mb-3 ml-1 h-3 w-12" />
      <div className="grid grid-cols-[repeat(auto-fill,241px)] gap-4">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-[241px] rounded-xl" />
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Every WeldDrive view (my drive, all files, recent, shared, starred, trash, uploads): the file list's toolbar, then its rows. */
export function WeldDriveSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <TableSkeleton columns={3} rows={10} />
    </ScreenSkeleton>
  );
}
