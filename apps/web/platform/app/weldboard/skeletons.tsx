import { ScreenSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBoard's screen skeletons. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The 4:3 template cards of a strip or gallery, each with its name under it. */
function TemplateTiles({ count }: Readonly<{ count: number }>) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex w-44 shrink-0 flex-col gap-1.5">
          <Skeleton className="aspect-[4/3] w-full rounded-lg" />
          <Skeleton className="h-4 w-24" />
        </div>
      ))}
    </>
  );
}

/** Boards (`/weldboard`): the strip with the import card and templates, then the board list. */
export function WeldBoardHomeSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="shrink-0 border-b bg-muted/40">
        <div className="flex w-full flex-col gap-3 px-4 py-6">
          <div className="flex items-center justify-between">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-24" />
          </div>
          <div className="flex gap-4 overflow-hidden pb-1">
            <TemplateTiles count={7} />
          </div>
        </div>
      </div>
      <ToolbarSkeleton filters={0} />
      <TableSkeleton columns={2} avatar={false} rowActions rows={6} />
    </ScreenSkeleton>
  );
}

/** Templates (`/weldboard/templates`): title, the workspace templates list, then the built-in gallery. */
export function WeldBoardTemplatesSkeleton() {
  return (
    <ScreenSkeleton className="gap-6 px-4 py-6">
      <div className="space-y-1">
        <Skeleton className="h-6 w-32" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-4 w-24" />
        <div className="flex flex-wrap gap-4">
          <TemplateTiles count={8} />
        </div>
      </div>
    </ScreenSkeleton>
  );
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
