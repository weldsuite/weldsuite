import { DashboardPageSkeleton, ListSkeleton, ScreenSkeleton, SectionCardSkeleton, TableSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldVPN's screen skeletons. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The person's offices, then their computers. */
export function MyVpnSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={1}>
        <SectionCardSkeleton>
          <ListSkeleton rows={2} />
        </SectionCardSkeleton>
        <SectionCardSkeleton description>
          <ListSkeleton rows={2} />
        </SectionCardSkeleton>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** One card per office. */
export function VpnOfficesSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={1}>
        <SectionCardSkeleton action lines={4} />
        <SectionCardSkeleton action lines={4} />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

export function VpnDevicesSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={0}>
        <TableSkeleton rows={6} columns={4} />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The card that asks for a code. */
export function VpnConnectSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="mx-auto mt-10 w-full max-w-md space-y-4 rounded-xl border p-6">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </div>
    </ScreenSkeleton>
  );
}
