import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * Skeleton of the invitation screens (full-page, outside the module shell):
 * the logo above a centred card. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** An invitation (`/invite`, `/invite/accept`): the logo, then a card with the workspace mark, a title, a line and the join buttons. */
export function InviteSkeleton() {
  return (
    <ScreenSkeleton className="min-h-dvh items-center justify-center bg-gray-50 px-4 py-10 dark:bg-background">
      <Skeleton className="mb-8 h-7 w-32" />
      <div className="w-full max-w-[440px] space-y-4 rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
        <Skeleton className="mx-auto size-14 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="mx-auto h-6 w-3/4" />
          <Skeleton className="mx-auto h-4 w-full" />
        </div>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </ScreenSkeleton>
  );
}
