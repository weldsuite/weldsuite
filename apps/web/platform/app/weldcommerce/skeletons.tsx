import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import {
  CardGridSkeleton,
  DashboardPageSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FormSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldCommerce's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The overview (`/weldcommerce`): four stat tiles, the revenue card and the recent orders card. */
export function CommerceOverviewSkeleton() {
  return (
    <ScreenSkeleton className="container mx-auto max-w-[1600px] space-y-6 overflow-hidden p-6">
      <KpiGridSkeleton count={4} />
      <SectionCardSkeleton description lines={2} />
      <SectionCardSkeleton>
        <TableSkeleton columns={5} rows={5} avatar={false} dense className="flex-none" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** A record list: products, categories, discounts and orders (`/weldcommerce/products` and its siblings): toolbar, then the table. */
export function CommerceListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={5} />
    </ScreenSkeleton>
  );
}

/** Marks an inline body (inside a page that already drew its header) as a decorative placeholder. */
function InlineBody({ children }: Readonly<{ children: React.ReactNode }>) {
  return <ScreenSkeleton inline>{children}</ScreenSkeleton>;
}

/** The store cards of the online store page, while the sites load (the page's title row is already there). */
export function CommerceStoreCardsSkeleton() {
  return (
    <InlineBody>
      <CardGridSkeleton count={2} icon={false} lines={3} className="sm:grid-cols-1 @3xl:grid-cols-2" />
    </InlineBody>
  );
}

/** The online store (`/weldcommerce/online-store`): title row with the domains button, then a store card per channel. */
export function CommerceOnlineStoreSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton>
        <CardGridSkeleton count={2} icon={false} lines={3} className="sm:grid-cols-1 @3xl:grid-cols-2" />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A store's table body (pages and redirects): a bordered table with a few rows. */
export function CommerceStoreTableSkeleton() {
  return (
    <InlineBody>
      <div className="overflow-hidden rounded-md border">
        <TableSkeleton columns={2} rows={5} avatar={false} rowActions className="flex-none" />
      </div>
    </InlineBody>
  );
}

/** A store's menus body: the menu list on the left, the menu form on the right. */
export function CommerceStoreMenusSkeleton() {
  return (
    <InlineBody>
      <div className="grid gap-6 md:grid-cols-[14rem_1fr]">
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
        <FormSkeleton fields={3} />
      </div>
    </InlineBody>
  );
}

/** A store's sub-page (`…/online-store/$siteId/pages`, `/redirects`): back, title and subtitle, then a table. */
export function CommerceStorePagesSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton className="mx-auto w-full max-w-5xl">
        <DetailHeaderSkeleton back badges={0} actions={1} />
        <CommerceStoreTableSkeleton />
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A store's menus (`…/online-store/$siteId/menus`): back and title, then the menu list and form. */
export function CommerceStoreMenusPageSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton className="mx-auto w-full max-w-5xl">
        <DetailHeaderSkeleton back badges={0} actions={1} />
        <CommerceStoreMenusSkeleton />
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A new order (`/weldcommerce/orders/new`): back link, title and description, then the order form. */
export function CommerceNewOrderSkeleton() {
  return (
    <ScreenSkeleton className="container mx-auto max-w-[1200px] space-y-6 overflow-hidden p-6">
      <div className="space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-5 w-80 max-w-full" />
      </div>
      <SectionCardSkeleton>
        <FormSkeleton fields={4} actions={false} />
      </SectionCardSkeleton>
      <SectionCardSkeleton>
        <ListSkeleton rows={3} avatar={false} lines={1} meta />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** The sections list of the store editor's left panel. */
export function CommerceEditorSectionsSkeleton() {
  return (
    <ScreenSkeleton inline className="space-y-2 p-3">
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-12 w-full" />
    </ScreenSkeleton>
  );
}

/**
 * The store editor (`/weldcommerce/online-store/$siteId/editor`, full screen): top bar, the
 * sections panel, the preview and the settings panel.
 */
export function CommerceEditorSkeleton() {
  return (
    <ScreenSkeleton className="h-dvh bg-background">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-3">
        <Skeleton className="size-8 shrink-0" />
        <Skeleton className="hidden h-4 w-32 lg:block" />
        <Skeleton className="h-8 min-w-0 flex-1 md:w-48 md:flex-none" />
        <div className="mx-auto hidden items-center md:flex gap-1">
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
        </div>
        <Skeleton className="size-8" />
        <Skeleton className="size-8" />
        <Skeleton className="h-8 w-20" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="w-full shrink-0 md:w-64 md:border-r lg:w-72">
          <CommerceEditorSectionsSkeleton />
        </div>
        <div className="hidden min-w-0 flex-1 bg-muted/40 p-4 md:block">
          <Skeleton className="h-full w-full" />
        </div>
        <div className="hidden w-72 shrink-0 border-l p-4 md:block lg:w-80">
          <FormSkeleton fields={4} actions={false} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldcommerce/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function CommerceAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
