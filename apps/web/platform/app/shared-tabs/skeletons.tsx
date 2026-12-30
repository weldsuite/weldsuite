import { AppHeaderSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/** The shared tabs page (`/shared-tabs`): the header bar, the group's name and its links. */
export function SharedTabsSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <div className="mx-auto w-full max-w-2xl space-y-6 px-6 pt-12">
        <div className="space-y-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-3 w-72 max-w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}
