import { ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldDrive's screen skeletons. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The card grid: two columns on a phone, as many as fit from there. */
export const DRIVE_GRID_CLASS =
  'grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] md:gap-4';

/** The grid view: its toolbar, a folders row, then file cards (squares, as `DriveFileCard`). */
export function DriveGridSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <div className="p-4">
        <Skeleton className="mb-3 ml-1 h-3 w-16" />
        <div className={`mb-6 ${DRIVE_GRID_CLASS}`}>
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-[157px] rounded-xl md:h-[189px]" />
          ))}
        </div>
        <Skeleton className="mb-3 ml-1 h-3 w-12" />
        <div className={DRIVE_GRID_CLASS}>
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="aspect-square rounded-xl" />
          ))}
        </div>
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
