import { ChartSkeleton, ScreenSkeleton, SectionCardSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * Skeletons of the public share pages (full-page, outside the workspace
 * shell, no module header). Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** A shared WeldDrive file (`/s/drive/$token`): the file's header bar (name, size, download), then the preview area. */
export function ShareDriveSkeleton() {
  return (
    <ScreenSkeleton className="h-dvh bg-muted/30">
      <div className="flex shrink-0 items-center gap-3 border-b border-border/60 bg-background px-4 py-3">
        <Skeleton className="size-5 shrink-0" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <Skeleton className="h-4 w-48 max-w-full" />
          <Skeleton className="h-3 w-24" />
        </div>
        <Skeleton className="h-8 w-28" />
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-4">
        <Skeleton className="h-full max-h-[70%] w-full max-w-5xl rounded-lg" />
      </div>
    </ScreenSkeleton>
  );
}

/** A shared WeldPanel report or dashboard (`/s/panel/$token`): the title block with the period picker, then a chart card. */
export function SharePanelSkeleton() {
  return (
    <ScreenSkeleton className="min-h-screen overflow-hidden bg-muted/30 px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto grid w-full max-w-6xl gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-8 w-64 max-w-full" />
          </div>
          <Skeleton className="h-8 w-44" />
        </div>
        <SectionCardSkeleton>
          <ChartSkeleton height={280} />
        </SectionCardSkeleton>
      </div>
    </ScreenSkeleton>
  );
}
