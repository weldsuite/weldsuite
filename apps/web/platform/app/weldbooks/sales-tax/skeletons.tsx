import {
  KpiGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBooks Sales Tax Center skeletons: each is its route's `pendingComponent`
 * and what the page shows until its first data arrives. Route-tree code:
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** `SalesTaxFrame`: the title and subtitle, the five section tabs, then the content. */
function SalesTaxFrameSkeleton({
  actions = 0,
  children,
}: Readonly<{ actions?: number; children?: React.ReactNode }>) {
  return (
    <ScreenSkeleton className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-5 w-72 max-w-full" />
        </div>
        {actions > 0 && (
          <div className="flex items-center gap-2">
            {Array.from({ length: actions }, (_, i) => `action-${i}`).map((key) => (
              <Skeleton key={key} className="h-8 w-28" />
            ))}
          </div>
        )}
      </div>
      <div className="flex gap-1 border-b" aria-hidden="true">
        {['overview', 'returns', 'reports', 'certificates', 'nexus'].map((key) => (
          <div key={key} className="px-3 py-2">
            <Skeleton className="h-5 w-16" />
          </div>
        ))}
      </div>
      {children}
    </ScreenSkeleton>
  );
}

/** The `max-w-3xl` form column of a create page: a ghost back button, the title and subtitle. */
function FormHeaderSkeleton() {
  return (
    <div className="space-y-1">
      <Skeleton className="h-8 w-20" />
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-5 w-72 max-w-full" />
    </div>
  );
}

/** The content of the overview: three totals tiles, then one card per agency. */
export function SalesTaxOverviewBodySkeleton() {
  return (
    <ScreenSkeleton className="space-y-4">
      <KpiGridSkeleton count={3} className="lg:grid-cols-3" />
      <div className="space-y-3">
        {['one', 'two'].map((key) => (
          <SectionCardSkeleton key={key} description action lines={2} />
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Sales Tax Center overview (`/weldbooks/sales-tax`): the frame, then the totals and agency cards. */
export function SalesTaxOverviewSkeleton() {
  return (
    <SalesTaxFrameSkeleton actions={2}>
      <SalesTaxOverviewBodySkeleton />
    </SalesTaxFrameSkeleton>
  );
}

/** Returns (`/weldbooks/sales-tax/returns`): the frame, then the bordered period list with its date range. */
export function SalesTaxReturnsSkeleton() {
  return (
    <SalesTaxFrameSkeleton>
      <div className="overflow-hidden rounded-md border">
        <ToolbarSkeleton filters={2} create={false} />
        <TableSkeleton columns={5} avatar={false} rows={8} className="flex-none" />
      </div>
    </SalesTaxFrameSkeleton>
  );
}

/** Nexus monitor (`/weldbooks/sales-tax/nexus`): the frame, the four summary tiles, then the state list. */
export function SalesTaxNexusSkeleton() {
  return (
    <SalesTaxFrameSkeleton>
      <KpiGridSkeleton count={4} />
      <div className="overflow-hidden rounded-md border">
        <ToolbarSkeleton filters={2} create={false} />
        <TableSkeleton columns={4} avatar={false} rows={8} className="flex-none" />
      </div>
    </SalesTaxFrameSkeleton>
  );
}

/** Sales tax reports (`/weldbooks/sales-tax/reports`): the frame, the report tabs, then the report. */
export function SalesTaxReportsSkeleton() {
  return (
    <SalesTaxFrameSkeleton>
      <TabsSkeleton count={4} />
      <KpiGridSkeleton count={3} className="lg:grid-cols-3" />
    </SalesTaxFrameSkeleton>
  );
}

/** Certificate reports (`/weldbooks/sales-tax/certificates/reports`): the frame, two tabs, a description and filter, then the table. */
export function SalesTaxCertificateReportsSkeleton() {
  return (
    <SalesTaxFrameSkeleton>
      <TabsSkeleton count={2} />
      <div className="space-y-4">
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-9 w-44" />
        <TableSkeleton columns={5} avatar={false} rows={5} className="flex-none rounded-md border" />
      </div>
    </SalesTaxFrameSkeleton>
  );
}

/** Agencies (`/weldbooks/sales-tax/agencies`, and the old agency URL): toolbar, then the agency rows. */
export function SalesTaxAgenciesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <TableSkeleton columns={5} avatar={false} />
    </ScreenSkeleton>
  );
}

/** Exemption certificates (`/weldbooks/sales-tax/certificates`, and the old certificate URL): toolbar with its three filters, then the rows. */
export function SalesTaxCertificatesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} actions={1} />
      <TableSkeleton columns={5} avatar={false} />
    </ScreenSkeleton>
  );
}

/** Register in a state (`/weldbooks/sales-tax/agencies/new`): the title, the step pills, then the form beside the state info. */
export function SalesTaxAgencyWizardSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
      <FormHeaderSkeleton />
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-7 w-24 rounded-full" />
        <Skeleton className="h-7 w-32 rounded-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <SectionCardSkeleton>
          <div className="space-y-5">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
          </div>
        </SectionCardSkeleton>
        <SectionCardSkeleton className="hidden lg:block" lines={5} />
      </div>
    </ScreenSkeleton>
  );
}

/** Add an exemption certificate (`/weldbooks/sales-tax/certificates/new`): the title, then the certificate form. */
export function SalesTaxCertificateFormSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
      <FormHeaderSkeleton />
      <SectionCardSkeleton>
        <div className="grid gap-4 sm:grid-cols-2">
          {['customer', 'reason', 'form', 'number', 'issued', 'expires'].map((key) => (
            <div key={key} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-9 w-full" />
            </div>
          ))}
        </div>
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** The content of one return: the heading with its buttons, the stepper, the tabs, then the worksheet. */
export function SalesTaxReturnBodySkeleton() {
  return (
    <ScreenSkeleton className="space-y-4">
      <Skeleton className="h-5 w-28" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-5 w-48" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <SectionCardSkeleton lines={1} />
      <TabsSkeleton count={3} />
      <SectionCardSkeleton description>
        <Skeleton className="h-48 w-full" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** One return (`/weldbooks/sales-tax/returns/$id`): the page padding around the return. */
export function SalesTaxReturnSkeleton() {
  return (
    <ScreenSkeleton className="p-4 sm:p-6">
      <SalesTaxReturnBodySkeleton />
    </ScreenSkeleton>
  );
}

/** The content of one state of the nexus monitor: a title, the measurement and the monthly table. */
export function SalesTaxNexusDetailBodySkeleton() {
  return (
    <ScreenSkeleton className="space-y-4">
      <Skeleton className="h-8 w-64" />
      <SectionCardSkeleton description lines={3} />
      <SectionCardSkeleton>
        <Skeleton className="h-48 w-full" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** One state of the nexus monitor (`/weldbooks/sales-tax/nexus/$state`): the back link, then the state's detail. */
export function SalesTaxNexusDetailSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-4 sm:p-6">
      <Skeleton className="h-5 w-32" />
      <SalesTaxNexusDetailBodySkeleton />
    </ScreenSkeleton>
  );
}
