import { AppHeaderSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/** The new tab page (`/new-tab`): the header bar, the search field and the app tiles. */
export function NewTabSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <div className="mx-auto w-full max-w-2xl px-6 pt-16">
        <Skeleton className="h-11 w-full rounded-lg" />
        <Skeleton className="mt-10 mb-3 h-4 w-28" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-1">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="flex flex-col items-center gap-2.5 px-2 pt-4 pb-3">
              <Skeleton className="size-8 rounded-lg" />
              <Skeleton className="h-3 w-14" />
            </div>
          ))}
        </div>
      </div>
    </ScreenSkeleton>
  );
}
