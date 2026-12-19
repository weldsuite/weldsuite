import { AppHeaderSkeleton, ScreenSkeleton, TableSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * The installed WeldApps' screen skeletons: each is its route's
 * `pendingComponent` and what the page shows until its first data arrives.
 * Route-tree code, so skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/**
 * A WeldApp's frame while its record and bundle load (`/apps/$appCode`): the
 * rounded content area the sandboxed iframe will fill, with a title, a
 * description and rows of placeholder content like an app's first screen.
 */
export function WeldAppFrameSkeleton() {
  return (
    <ScreenSkeleton className="rounded-xl bg-background">
      <div className="flex flex-col gap-4 p-6">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
        <div className="mt-2 flex flex-col gap-3">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-3/4" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The host page's loading state: the module's 60px header bar, then the app's frame. */
export function WeldAppHostSkeleton() {
  return (
    <ScreenSkeleton>
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <WeldAppFrameSkeleton />
    </ScreenSkeleton>
  );
}

/** My apps (`/apps/manage`): the breadcrumb bar with "Create app", then the apps table. */
export function WeldAppsManageSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />
      <div className="min-h-0 flex-1 overflow-hidden p-6">
        <div className="overflow-hidden rounded-lg border">
          <TableSkeleton columns={5} avatar={false} rows={6} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}
