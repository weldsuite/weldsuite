import {
  DashboardPageSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FieldGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldStash's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** Today (`/weldstash`): the greeting, then the things that are ready, in one narrow column. */
export function StashDashboardSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-3xl space-y-4 px-6 pt-6">
      <Skeleton className="h-9 w-72 max-w-full" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <SectionCardSkeleton />
      <SectionCardSkeleton />
    </ScreenSkeleton>
  );
}

/**
 * A record list: products, stock, suppliers, warehouses, pick lists, packing and
 * shipments (`/weldstash/products` and its siblings): toolbar, then the table.
 */
export function StashListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={5} />
    </ScreenSkeleton>
  );
}

/** Purchase orders (`/weldstash/purchase-orders`): the filter row (search, three selects, new button), then the table. */
export function StashPurchaseOrdersSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
        <Skeleton className="h-8 w-56 max-w-full" />
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-8 w-32" />
        <Skeleton className="ml-auto h-8 w-28" />
      </div>
      <TableSkeleton columns={5} avatar={false} />
    </ScreenSkeleton>
  );
}

/** The lines table of a purchase order: heading row and a few lines. */
export function StashPurchaseOrderLinesSkeleton() {
  return (
    <ScreenSkeleton inline>
      <TableSkeleton columns={4} rows={4} avatar={false} dense className="flex-none" />
    </ScreenSkeleton>
  );
}

/** A purchase order (`/weldstash/purchase-orders/$orderId`): back, title, badge and actions; details card; tabs; lines. */
export function StashPurchaseOrderSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back badges={1} actions={3} />
        <SectionCardSkeleton>
          <FieldGridSkeleton rows={8} />
        </SectionCardSkeleton>
        <div>
          <TabsSkeleton count={2} />
          <div className="pt-4">
            <StashPurchaseOrderLinesSkeleton />
          </div>
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The picking screen (`/weldstash/pick-lists/$pickListId`): header, the scan field, then the line cards. */
export function StashPickingSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back badges={1} actions={0} />
        <Skeleton className="h-11 w-full" />
        <SectionCardSkeleton>
          <FieldGridSkeleton rows={3} />
        </SectionCardSkeleton>
        <SectionCardSkeleton>
          <FieldGridSkeleton rows={3} />
        </SectionCardSkeleton>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The plan rows of a replenishment tab, while its plans load. */
export function StashReplenishmentRowsSkeleton() {
  return (
    <ScreenSkeleton inline>
      <TableSkeleton columns={5} checkbox avatar={false} />
    </ScreenSkeleton>
  );
}

/** A replenishment tab: filter row, then plan rows. */
function StashReplenishmentTabSkeleton() {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-2">
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-8 w-28" />
        </div>
        <Skeleton className="h-8 w-32" />
      </div>
      <StashReplenishmentRowsSkeleton />
    </div>
  );
}

/** Replenishment (`/weldstash/replenishment`): title row with run status, tabs, then the plan list. */
export function StashReplenishmentSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 pt-3">
        <Skeleton className="h-7 w-40" />
        <div className="flex items-center gap-3">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <TabsSkeleton count={2} className="mt-2 px-4" />
      <StashReplenishmentTabSkeleton />
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldstash/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function StashAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
