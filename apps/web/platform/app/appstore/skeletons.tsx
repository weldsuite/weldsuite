import { AppHeaderSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * The App Store's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Route-tree code, so
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The page's own 60px breadcrumb bar (`BreadcrumbHeader`), which the App Store draws itself. */
function StoreHeaderSkeleton() {
  return <AppHeaderSkeleton className="bg-[var(--shell-panel)]" />;
}

/** The App Store (`/appstore`): the breadcrumb bar, the categories column, then the filter row and a two-column grid of app cards. */
export function AppStoreSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <StoreHeaderSkeleton />
      <div className="flex min-h-0 flex-1 justify-center overflow-hidden">
        <div className="relative flex min-h-full w-full max-w-[1150px] self-start">
          <div className="hidden border-r border-border py-6 md:flex md:w-60 md:shrink-0 md:flex-col md:pl-8">
            <Skeleton className="mb-4 h-3 w-24" />
            <div className="flex flex-col gap-2">
              {['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => (
                <Skeleton key={key} className="h-8 w-40" />
              ))}
            </div>
          </div>
          <div className="min-w-0 flex-1 p-4 md:p-6 md:pl-8">
            <div className="mb-6 flex items-center justify-between gap-2">
              <Skeleton className="h-8 w-24" />
              <div className="flex items-center gap-2">
                <Skeleton className="size-8" />
                <Skeleton className="h-8 w-24" />
              </div>
            </div>
            <Skeleton className="mb-4 h-3 w-28" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {['a', 'b', 'c', 'd', 'e', 'f'].map((key) => (
                <div key={key} className="flex items-start gap-3 rounded-xl border p-4">
                  <Skeleton className="size-10 shrink-0 rounded-[0.625rem]" />
                  <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-4 w-32" />
                    <Skeleton className="h-3.5 w-full" />
                    <Skeleton className="h-3.5 w-2/3" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** One app (`/appstore/$code`): the framed page with the breadcrumb row, the header, and the facts beside the overview. */
export function AppStoreDetailSkeleton() {
  return (
    <ScreenSkeleton className="bg-background">
      <StoreHeaderSkeleton />
      <div className="flex min-h-0 flex-1 px-6">
        <div className="mx-auto flex min-h-0 w-full max-w-[1392px] flex-1 flex-col overflow-hidden border-x border-border">
          <div className="flex h-28 shrink-0 items-end gap-3 px-6 pb-5">
            <Skeleton className="size-[30px]" />
            <Skeleton className="h-3 w-40" />
          </div>
          <div className="flex gap-5 px-6 pb-16 pt-12 md:px-[8.5%]">
            <Skeleton className="size-20 shrink-0 rounded-2xl" />
            <div className="min-w-0 flex-1 space-y-3">
              <Skeleton className="h-10 w-64 max-w-full" />
              <Skeleton className="h-6 w-96 max-w-full" />
              <Skeleton className="h-9 w-28" />
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col border-t border-border lg:grid lg:grid-cols-12">
            <div className="space-y-6 bg-muted/40 px-6 py-10 lg:col-span-3 lg:border-r lg:border-border lg:py-[88px]">
              <Skeleton className="h-8 w-32 rounded-[10px]" />
              <Skeleton className="h-10 w-40" />
              <Skeleton className="h-10 w-36" />
            </div>
            <div className="space-y-4 px-6 py-10 lg:col-span-9 lg:px-16 lg:py-[88px]">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="mt-6 h-40 w-full rounded-xl" />
            </div>
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}
