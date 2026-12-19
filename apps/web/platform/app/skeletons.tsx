import { AppHeaderSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * Skeletons of the root screens (home, a new chat, not found): each is its
 * route's `pendingComponent`. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The agent composer under the content: a stacked input with its send row. */
function ComposerSkeleton() {
  return (
    <div className="shrink-0 px-6 pb-6">
      <div className="mx-auto w-full max-w-3xl space-y-3 rounded-2xl border p-4">
        <Skeleton className="h-5 w-2/5" />
        <div className="flex items-center justify-between">
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="size-8 rounded-full" />
        </div>
      </div>
    </div>
  );
}

/** Home (`/`): the header bar, the greeting, two widget sections and the agent composer. */
export function HomeSkeleton() {
  return (
    <ScreenSkeleton>
      <AppHeaderSkeleton />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-6 pt-6 pb-3">
        <div className="mx-auto w-full max-w-3xl">
          <Skeleton className="mb-6 h-9 w-72 max-w-full" />
          <div className="flex flex-col gap-4">
            {Array.from({ length: 2 }, (_, i) => (
              <div key={i} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Skeleton className="size-4 shrink-0" />
                  <Skeleton className="h-4 w-32" />
                </div>
                <Skeleton className="h-40 w-full rounded-xl" />
              </div>
            ))}
          </div>
        </div>
      </div>
      <ComposerSkeleton />
    </ScreenSkeleton>
  );
}

/** A new chat (`/new-chat`): the header bar, an empty thread and the agent composer. */
export function NewChatSkeleton() {
  return (
    <ScreenSkeleton>
      <AppHeaderSkeleton />
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 py-6">
        <Skeleton className="size-12 rounded-full" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-56 max-w-full" />
      </div>
      <ComposerSkeleton />
    </ScreenSkeleton>
  );
}

/** Not found (`/$`): the centred code, message and link. */
export function NotFoundSkeleton() {
  return (
    <ScreenSkeleton className="items-center justify-center gap-3">
      <Skeleton className="h-10 w-20" />
      <Skeleton className="h-4 w-48" />
      <Skeleton className="h-4 w-24" />
    </ScreenSkeleton>
  );
}
