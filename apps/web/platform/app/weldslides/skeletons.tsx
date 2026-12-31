import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { OfficeHomeSkeleton } from '@/components/office-home/skeletons';

/*
 * WeldSlides' screen skeletons (the editor's own is `deck/deck-skeleton.tsx`).
 * Route-tree code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** WeldSlides home (`/weldslides`): the strip with the template cards (16:9), then the deck list. */
export function WeldSlidesHomeSkeleton() {
  return <OfficeHomeSkeleton tiles={5} wide titled />;
}

/** The slideshow (`/weldslides/$presentationId/present`): a full-screen black stage with the slide. */
export function WeldSlidesPresentSkeleton() {
  return (
    <ScreenSkeleton className="fixed inset-0 z-50 items-center justify-center bg-black p-6">
      <Skeleton className="aspect-video w-full max-w-5xl rounded bg-neutral-800" />
    </ScreenSkeleton>
  );
}

/** The presenter's window (`/weldslides/$presentationId/presenter`): header with the timer, the current slide, then the next slide and notes. */
export function WeldSlidesPresenterSkeleton() {
  return (
    <ScreenSkeleton className="fixed inset-0 z-50 bg-background">
      <div className="flex shrink-0 items-center gap-4 border-b px-4 py-2">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-4 w-20" />
        <div className="ml-auto flex items-center gap-3">
          <Skeleton className="h-7 w-24" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Skeleton className="aspect-video w-full" />
        <div className="hidden flex-col gap-4 md:flex">
          <Skeleton className="aspect-video w-full" />
          <Skeleton className="min-h-0 flex-1" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A show's results (`/weldslides/$presentationId/shows/$showId`): back link, title row, the fact tiles, then the poll cards. */
export function WeldSlidesShowResultsSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-4xl gap-6 p-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-20" />
        <div className="flex items-center gap-3">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-5 w-14 rounded-full" />
          <div className="ml-auto flex gap-2">
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-8 w-24" />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 rounded-lg border p-4 sm:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-5 w-24" />
          </div>
        ))}
      </div>
      <Skeleton className="h-6 w-20" />
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="space-y-3 rounded-lg border p-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-32 w-full" />
        </div>
      ))}
    </ScreenSkeleton>
  );
}

/** A published deck (`/weldslides/view/$presentationId`): title row with the slide controls, a slide list and the stage. */
export function WeldSlidesViewSkeleton() {
  return (
    <ScreenSkeleton className="gap-3 p-4">
      <div className="flex items-center gap-3">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-20" />
        <div className="ml-auto flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[10rem_minmax(0,1fr)]">
        <div className="hidden flex-col gap-2 overflow-hidden md:flex">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="aspect-video w-full rounded-md" />
          ))}
        </div>
        <Skeleton className="min-h-0 rounded-lg" />
      </div>
    </ScreenSkeleton>
  );
}
