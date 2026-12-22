import {
  DashboardPageSkeleton,
  ListSkeleton,
  ScreenSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldKnow's screen skeleton. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

const LINES = ['100%', '94%', '100%', '78%', '0', '100%', '88%', '100%', '62%'];

/**
 * A page (`/weldknow/page/$pageId`), and the module's index (`/weldknow`),
 * which opens the latest page: the status row, then the centred title and
 * the text column.
 */
export function WeldKnowPageSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-9 shrink-0 items-center justify-end gap-2 px-5 sm:px-6">
        <Skeleton className="h-5 w-16" />
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        <div className="mx-auto max-w-[820px] px-5 pt-4 pb-24 sm:px-12 sm:pt-10">
          <Skeleton className="mb-8 h-10 w-3/5" />
          <div className="flex flex-col gap-3">
            {LINES.map((width, i) => (
              <Skeleton key={i} className={width === '0' ? 'h-4 w-0' : 'h-4'} style={width === '0' ? undefined : { width }} />
            ))}
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The trash (`/weldknow/trash`): the title, then a row per deleted page. */
export function WeldKnowTrashSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton contentClassName="max-w-3xl" actions={0}>
        <ListSkeleton rows={4} avatar={false} meta={false} />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
