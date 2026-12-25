import {
  FormSkeleton,
  PageHeaderSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldHost's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** Domains (`/weldhost`, `/weldhost/domains`): the list's toolbar, then the domain rows. */
export function HostDomainsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** A domain (`/weldhost/domains/$id`): the record bar (icon, name, status, actions), the tabs, then the DNS records in a `960px` column. */
export function HostDomainSkeleton() {
  return (
    <ScreenSkeleton className="h-[calc(100vh-var(--app-header-height,60px))]">
      <div className="flex shrink-0 items-center justify-between px-3 py-[12.5px] md:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-7 shrink-0 rounded-lg" />
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <div className="flex items-center gap-1">
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
          <Skeleton className="size-8" />
        </div>
      </div>
      <TabsSkeleton count={4} className="px-4 pt-1" />
      <div className="max-w-[960px] space-y-3 p-6">
        <TableSkeleton columns={3} rows={6} avatar={false} className="flex-none rounded-lg border" />
      </div>
    </ScreenSkeleton>
  );
}

/** Domain search (`/weldhost/domains/search`): title, the search box, then result rows, in a `1400px` column. */
export function HostDomainSearchSkeleton() {
  return (
    <ScreenSkeleton className="container mx-auto max-w-[1400px] space-y-6 p-8">
      <PageHeaderSkeleton actions={0} />
      <Skeleton className="h-12 w-full" />
      <TableSkeleton columns={2} rows={6} avatar={false} />
    </ScreenSkeleton>
  );
}

/** Register a domain (`/weldhost/domains/register`): a centred heading and the domain search box. */
export function HostDomainRegisterSkeleton() {
  return (
    <ScreenSkeleton className="items-center justify-center">
      <div className="w-full max-w-[540px] space-y-4 px-4 text-center">
        <Skeleton className="mx-auto h-9 w-64 max-w-full" />
        <Skeleton className="mx-auto h-5 w-80 max-w-full" />
        <Skeleton className="mx-auto mt-6 h-12 w-full max-w-[440px]" />
      </div>
    </ScreenSkeleton>
  );
}

/** Add an external domain (`/weldhost/domains/external`): the wizard's form sections beside its summary panel. */
export function HostExternalDomainSkeleton() {
  return (
    <ScreenSkeleton className="container mx-auto max-w-[1600px] gap-6 px-4 pb-20 pt-5 md:px-6 md:pt-6">
      <PageHeaderSkeleton actions={0} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <SectionCardSkeleton description>
          <FormSkeleton fields={3} actions={false} />
        </SectionCardSkeleton>
        <SectionCardSkeleton className="hidden lg:block" lines={5} />
      </div>
    </ScreenSkeleton>
  );
}

/** A domain checkout result (`/weldhost/domains/purchase/success`, `…/cancel`): a centred heading and a status card. */
export function HostPurchaseResultSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-2xl space-y-8 px-6 py-12">
      <div className="space-y-3 text-center">
        <Skeleton className="mx-auto size-12 rounded-full" />
        <Skeleton className="mx-auto h-9 w-72 max-w-full" />
        <Skeleton className="mx-auto h-5 w-80 max-w-full" />
      </div>
      <SectionCardSkeleton lines={4} />
    </ScreenSkeleton>
  );
}
