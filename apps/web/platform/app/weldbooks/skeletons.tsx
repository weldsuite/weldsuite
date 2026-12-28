import {
  CardGridSkeleton,
  ChartSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FieldGridSkeleton,
  FormSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SkeletonText,
  SplitViewSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBooks' screen skeletons (invoices, bills, quotes, journal, deposits, VAT,
 * 1099, documents, dashboard, ...): each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. They draw only the area
 * under the module header. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The centred page column (`PageColumn`): max 7xl, 12px sides, 16px from `md`. */
const PAGE_COLUMN = 'mx-auto w-full max-w-7xl px-3 md:px-4';

/**
 * A WeldBooks record list (`WeldbooksEntityList`): invoices, credit notes,
 * quotes, bills, recurring, journal, deposits, contacts, documents, received
 * NF-e, VAT returns, tax calendar, annual reports and fiscal periods.
 */
export function WeldbooksListSkeleton({ columns = 5 }: Readonly<{ columns?: number }>) {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={columns} avatar={false} rowActions />
    </ScreenSkeleton>
  );
}

/** The dashboard (`/weldbooks/dashboard`): the overview's control bar, then Today, the overview cards and the activity lists. */
export function WeldbooksDashboardSkeleton() {
  return (
    <ScreenSkeleton className="h-full">
      <ToolbarSkeleton filters={3} search={false} create={false} />
      <div className={`${PAGE_COLUMN} space-y-14 overflow-hidden pt-8 pb-6 md:pt-16`}>
        <div className="space-y-6">
          <div className="flex flex-wrap gap-x-12 gap-y-4">
            {['a', 'b', 'c'].map((slot) => (
              <div key={slot} className="space-y-2">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-9 w-36" />
                <Skeleton className="h-3 w-24" />
              </div>
            ))}
          </div>
          <ChartSkeleton variant="block" height={200} />
        </div>
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {['a', 'b', 'c'].map((slot) => (
            <SectionCardSkeleton key={slot} contentClassName="pt-0">
              <ChartSkeleton height={140} />
            </SectionCardSkeleton>
          ))}
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <SectionCardSkeleton>
            <ListSkeleton rows={4} lines={1} />
          </SectionCardSkeleton>
          <SectionCardSkeleton>
            <ListSkeleton rows={4} lines={1} />
          </SectionCardSkeleton>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The dashboard chart builder (`/weldbooks/dashboard/builder`): a preview card on the left, the chart settings on the right. */
export function WeldbooksDashboardBuilderSkeleton() {
  return (
    <ScreenSkeleton className="@container">
      <div className="flex flex-col @3xl:h-[calc(100vh-3.5rem)] @3xl:min-h-[560px] @3xl:flex-row @3xl:overflow-hidden">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="absolute inset-x-0 top-0 flex items-center justify-between p-6">
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
          <div className="flex flex-1 items-center justify-center px-8 py-20">
            <SectionCardSkeleton className="w-full max-w-[352px]">
              <ChartSkeleton height={180} />
            </SectionCardSkeleton>
          </div>
        </div>
        <div className="w-full shrink-0 border-t p-5 @3xl:w-[360px] @3xl:border-t-0 @3xl:border-l">
          <FormSkeleton fields={5} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The invoice and quote editor (`/weldbooks/invoices/add`, `.../$id/edit`, `/weldbooks/quotes/...`): action bar, live preview, the fields on the right. */
export function WeldbooksDocumentEditorSkeleton() {
  return (
    <ScreenSkeleton className="h-full min-h-0">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2.5">
        <Skeleton className="size-7" />
        <Skeleton className="h-5 w-40" />
        <div className="ml-auto flex items-center gap-2">
          <Skeleton className="hidden h-8 w-16 sm:block" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-32" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
        <div className="order-2 hidden bg-muted/40 px-8 py-8 lg:order-1 lg:block lg:flex-1">
          <Skeleton className="mx-auto h-[640px] w-full max-w-2xl rounded-md" />
        </div>
        <div className="order-1 shrink-0 lg:order-2 lg:w-[480px] lg:border-l xl:w-[540px]">
          {['a', 'b'].map((slot) => (
            <div key={slot} className="space-y-4 border-b border-border px-5 py-5">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-9 w-full" />
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            </div>
          ))}
          <div className="space-y-2 px-5 py-5">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A form page under a back-arrow title row: bill, recurring invoice and journal entry forms (`p-6`, stacked cards). */
export function WeldbooksFormPageSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 overflow-hidden p-6">
      <div className="flex items-center gap-4">
        <Skeleton className="size-9" />
        <Skeleton className="h-8 w-48" />
      </div>
      <SectionCardSkeleton contentClassName="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
      </SectionCardSkeleton>
      <SectionCardSkeleton>
        <TableSkeleton columns={4} rows={3} avatar={false} checkbox={false} dense />
      </SectionCardSkeleton>
      <div className="flex justify-end gap-2">
        <Skeleton className="h-9 w-20" />
        <Skeleton className="h-9 w-28" />
      </div>
    </ScreenSkeleton>
  );
}

/** The customer and supplier form (`/weldbooks/customers/add`, `.../$id/edit`): a back-arrow title, then a narrow form. */
export function WeldbooksContactFormSkeleton() {
  return (
    <ScreenSkeleton className="max-w-3xl space-y-6 overflow-hidden p-4 sm:p-6">
      <div className="flex items-center gap-4">
        <Skeleton className="size-9" />
        <Skeleton className="h-8 w-48" />
      </div>
      <FormSkeleton fields={6} />
    </ScreenSkeleton>
  );
}

/** A deposit form (`/weldbooks/deposits/new`): title row, the undeposited payments, then the details cards. */
export function WeldbooksDepositFormSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 overflow-hidden p-6">
      <div className="flex items-center gap-4">
        <Skeleton className="size-9" />
        <Skeleton className="h-8 w-48" />
      </div>
      <SectionCardSkeleton>
        <TableSkeleton columns={4} rows={4} avatar={false} dense />
      </SectionCardSkeleton>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <SectionCardSkeleton className="lg:col-span-2" lines={4} />
        <SectionCardSkeleton lines={4} />
      </div>
    </ScreenSkeleton>
  );
}

/** A to-do style page in a centred column: To process, Questions and Pay bills (title, description, then cards or rows). */
export function WeldbooksColumnPageSkeleton() {
  return (
    <ScreenSkeleton className={`${PAGE_COLUMN} space-y-6 overflow-hidden py-8`}>
      <div className="space-y-2">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {['a', 'b', 'c', 'd'].map((slot) => (
          <SectionCardSkeleton key={slot} lines={3} />
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Documents inbox review (`/weldbooks/documents/$id/review`): back link and title, the original beside the review form. */
export function WeldbooksDocumentReviewSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 overflow-hidden p-4 md:p-6">
      <div className="space-y-2">
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-7 w-72 max-w-full" />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Skeleton className="hidden h-[640px] w-full rounded-md lg:block" />
        <div className="min-w-0 space-y-4">
          <SectionCardSkeleton>
            <FormSkeleton fields={4} actions={false} />
          </SectionCardSkeleton>
          <SectionCardSkeleton lines={4} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** 1099 filings (`/weldbooks/form-1099`): title and tax year, tabs, the summary cards and the vendor table. */
export function WeldbooksForm1099Skeleton() {
  return (
    <ScreenSkeleton className="space-y-6 overflow-hidden p-4 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <Skeleton className="h-9 w-40" />
      </div>
      <Skeleton className="h-9 w-80 max-w-full" />
      <KpiGridSkeleton count={4} />
      <TableSkeleton columns={5} avatar={false} checkbox={false} rows={6} />
    </ScreenSkeleton>
  );
}

/** A 1099 filing (`/weldbooks/form-1099/filings/$id`): back arrow and title, step text, summary cards, then the lines. */
export function WeldbooksFilingSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 overflow-hidden p-4 sm:p-6">
      <DetailHeaderSkeleton back actions={3} />
      <SkeletonText lines={2} className="max-w-3xl" />
      <KpiGridSkeleton count={4} />
      <TableSkeleton columns={5} avatar={false} checkbox={false} rows={5} />
    </ScreenSkeleton>
  );
}

/** An annual report (`/weldbooks/annual-reports/$id`): the record header, then its sections in a 5xl column. */
export function WeldbooksAnnualReportSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton className="mx-auto w-full max-w-5xl">
        <DetailHeaderSkeleton back badges={2} actions={2} />
        <SectionCardSkeleton description>
          <FieldGridSkeleton rows={6} />
        </SectionCardSkeleton>
        <SectionCardSkeleton description>
          <FormSkeleton fields={3} actions={false} />
        </SectionCardSkeleton>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Unbilled time (`/weldbooks/time/unbilled`): title and description, then the customer list beside the entries. */
export function WeldbooksUnbilledTimeSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="space-y-2 border-b border-border px-4 py-4 sm:px-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <SplitViewSkeleton
        listWidth={320}
        list={<ListSkeleton rows={8} lines={2} />}
        detail={
          <div className="mx-auto grid w-full max-w-6xl gap-6 p-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="space-y-4">
              <Skeleton className="h-6 w-48" />
              <TableSkeleton columns={3} avatar={false} rows={6} />
            </div>
            <CardGridSkeleton count={1} icon={false} lines={3} className="sm:grid-cols-1 lg:grid-cols-1" />
          </div>
        }
      />
    </ScreenSkeleton>
  );
}
