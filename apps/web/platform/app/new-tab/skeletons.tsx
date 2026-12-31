import { AppHeaderSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/** The new tab page (`/new-tab`): the header bar and the app tiles. */
export function NewTabSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <div className="mx-auto w-full max-w-2xl px-6 pt-14">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-1 gap-y-2">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="flex flex-col items-center gap-2.5 py-1.5">
              <Skeleton className="size-14 rounded-2xl" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      </div>
    </ScreenSkeleton>
  );
}
