import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';
import { usePathname } from '@/lib/router';

/** A WeldSlides path that opens one deck (`…/weldslides/<id>`), not the list. */
export function isDeckPath(pathname: string): boolean {
  return /\/weldslides\/[^/]+\/?$/.test(pathname);
}

/**
 * Pending UI of the `/weldslides` route, which loads first on a page load: a
 * deck's shape on a deck's URL, the generic skeleton on the list.
 */
export function WeldSlidesPendingSkeleton() {
  const pathname = usePathname();
  return isDeckPath(pathname) ? <DeckSkeleton withAppHeader /> : <RoutePendingSkeleton />;
}

/**
 * A deck while it loads: the header row, toolbar, filmstrip and a blank
 * slide, so it opens in place instead of jumping in from the generic route
 * skeleton. `withAppHeader` adds the app's breadcrumb bar above it, for when
 * the WeldSlides layout has not loaded yet either.
 */
export function DeckSkeleton({ withAppHeader = false }: Readonly<{ withAppHeader?: boolean }>) {
  return (
    <ScreenSkeleton>
      <div className="flex min-h-0 flex-1 flex-col bg-background" data-slot="deck-pending">
        {withAppHeader && (
          <div className="hidden h-[var(--app-header-height,60px)] shrink-0 items-center gap-2 border-b border-border px-4 md:flex">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-4 w-32" />
          </div>
        )}
        <div className="flex h-[53px] shrink-0 items-center justify-between gap-3 border-b border-border px-3 md:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="size-[30px] shrink-0 rounded-md" />
            <Skeleton className="h-5 w-48 max-w-[40vw]" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {/* The menus, before the buttons. */}
            <div className="mr-2 hidden items-center gap-4 md:flex">
              {Array.from({ length: 7 }, (_, i) => (
                <Skeleton key={i} className="h-4 w-9 shrink-0" />
              ))}
            </div>
            <Skeleton className="size-7 rounded-[32%]" />
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-8 w-16" />
          </div>
        </div>
        <div className="flex h-12 shrink-0 items-center gap-2 overflow-hidden border-b bg-muted/30 px-3">
          {Array.from({ length: 14 }, (_, i) => (
            <Skeleton key={i} className="h-5 w-6 shrink-0" />
          ))}
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="hidden w-48 shrink-0 flex-col gap-3 overflow-hidden border-r bg-muted/30 p-3 md:flex">
            {Array.from({ length: 4 }, (_, i) => (
              <div key={i} className="aspect-video w-full animate-pulse rounded bg-neutral-200 dark:bg-neutral-700" />
            ))}
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-center bg-muted/60 p-6">
            {/* A 16:9 slide; always white, like the slides it stands in for. */}
            <div className="aspect-video w-full max-w-4xl bg-white shadow-[0_1px_3px_rgba(60,64,67,0.3),0_4px_8px_3px_rgba(60,64,67,0.15)]" />
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}
