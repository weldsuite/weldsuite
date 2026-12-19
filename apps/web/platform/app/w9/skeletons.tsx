import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * Skeleton of the public W-9 form (full-page, outside the module shell).
 * Route-tree code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The W-9 form (`/w9/$token`): the "secure" line, then a panel of fields and a second panel. */
export function W9Skeleton() {
  return (
    <ScreenSkeleton className="min-h-screen overflow-hidden bg-muted/30 px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        <Skeleton className="h-4 w-40" />
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
            <div className="space-y-1.5">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-3 w-64 max-w-full" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {Array.from({ length: 4 }, (_, j) => (
                <div key={j} className="space-y-2">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}
