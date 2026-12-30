import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { OfficeTemplatesSkeleton } from '@/components/office-home/skeletons';

/*
 * WeldBoard's screen skeletons. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** WeldBoard home (`/weldboard`): the strip to start a board, then the board list. */
export { OfficeHomeSkeleton as WeldBoardHomeSkeleton } from '@/components/office-home/skeletons';

/** Templates (`/weldboard/templates`), which can be filtered by category. */
export function WeldBoardTemplatesSkeleton() {
  return <OfficeTemplatesSkeleton filters={1} />;
}

/** A board (`/weldboard/$boardId`): the header, the tool row with the zoom controls on its right, and the canvas. */
export function WeldBoardSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b border-border px-3 md:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-[30px] shrink-0 rounded-md" />
          <Skeleton className="h-5 w-44 max-w-[40vw]" />
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-20" />
        </div>
      </div>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b bg-muted/30 px-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden px-1">
          {Array.from({ length: 14 }, (_, i) => (
            <Skeleton key={i} className="size-6 shrink-0" />
          ))}
        </div>
        <Skeleton className="h-6 w-24 shrink-0" />
      </div>
      <div className="min-h-0 flex-1 bg-muted/30" />
    </ScreenSkeleton>
  );
}
