import {
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBooks banking screen skeletons: each is its route's `pendingComponent`
 * and what the page shows until its first data arrives. Route-tree code:
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** A back button, a `text-2xl` title and a muted line; `actions` are buttons on the right. */
function BackTitleSkeleton({ subtitle = true, actions = 0 }: Readonly<{ subtitle?: boolean; actions?: number }>) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <Skeleton className="size-8 shrink-0" />
        <div className="space-y-1">
          <Skeleton className="h-8 w-56" />
          {subtitle && <Skeleton className="h-5 w-72 max-w-full" />}
        </div>
      </div>
      {actions > 0 && (
        <div className="flex items-center gap-2">
          {Array.from({ length: actions }, (_, i) => `action-${i}`).map((key) => (
            <Skeleton key={key} className="h-8 w-28" />
          ))}
        </div>
      )}
    </div>
  );
}

/** A labelled select, as the bank account pickers. */
function AccountPickerSkeleton({ className = 'max-w-md' }: Readonly<{ className?: string }>) {
  return (
    <div className={`space-y-1 ${className}`}>
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}

/** Bank accounts (`/weldbooks/banking`, and the old account URL): toolbar with its action buttons, then the account rows. */
export function BankAccountsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} actions={2} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** Bank transactions (`/weldbooks/banking/transactions`): toolbar, then the transaction rows. */
export function BankTransactionsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} actions={1} />
      <TableSkeleton columns={4} avatar={false} rowActions />
    </ScreenSkeleton>
  );
}

/** Bank rules (`/weldbooks/banking/rules`): toolbar, then the rule rows. */
export function BankRulesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} />
      <TableSkeleton columns={3} avatar={false} rowActions />
    </ScreenSkeleton>
  );
}

/** Bank feeds (`/weldbooks/banking/feeds`, and its OAuth callback): the heading with Connect bank, then the connection cards. */
export function BankFeedsSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-4xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-5 w-72 max-w-full" />
        </div>
        <Skeleton className="h-9 w-32" />
      </div>
      <div className="space-y-3">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    </ScreenSkeleton>
  );
}

/** Import a bank statement (`/weldbooks/banking/import`): the title, then the account, file and layout cards. */
export function BankImportSkeleton() {
  return (
    <ScreenSkeleton className="max-w-5xl space-y-6 p-6">
      <BackTitleSkeleton />
      <SectionCardSkeleton>
        <AccountPickerSkeleton className="max-w-xl" />
      </SectionCardSkeleton>
      <SectionCardSkeleton>
        <Skeleton className="h-28 w-full" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** To process (`/weldbooks/banking/process`): the header with the account picker, view tabs, then the queue beside the line detail. */
export function BankProcessSkeleton() {
  return (
    <ScreenSkeleton className="flex flex-col gap-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-9 w-64" />
      </div>
      <TabsSkeleton count={2} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(300px,400px)_minmax(0,1fr)]">
        <div className="space-y-3">
          <Skeleton className="h-9 w-full" />
          <ListSkeleton rows={7} avatar={false} lines={2} />
        </div>
        <SectionCardSkeleton description className="hidden lg:block">
          <Skeleton className="h-48 w-full" />
        </SectionCardSkeleton>
      </div>
    </ScreenSkeleton>
  );
}

/** Reconcile (`/weldbooks/banking/reconciliation`): the title with its buttons, the account picker, then the transaction list. */
export function BankReconciliationSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-6">
      <BackTitleSkeleton subtitle={false} actions={2} />
      <Skeleton className="h-9 w-full sm:w-96" />
      <SectionCardSkeleton>
        <ListSkeleton rows={6} avatar={false} lines={2} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Statement reconciliation (`/weldbooks/banking/statements`): the title, the account picker, the start card, then the history. */
export function BankStatementsSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="max-w-6xl space-y-4 p-6">
        <BackTitleSkeleton />
        <AccountPickerSkeleton />
        <SectionCardSkeleton description>
          <Skeleton className="h-24 w-full" />
        </SectionCardSkeleton>
      </div>
      <TableSkeleton columns={4} avatar={false} rows={5} className="flex-none" />
    </ScreenSkeleton>
  );
}

/** A statement worksheet (`/weldbooks/banking/statements/$id`): back link, title, search and filter, then the inflow and outflow tables. */
export function BankStatementWorksheetSkeleton() {
  return (
    <ScreenSkeleton className="space-y-4 p-6">
      <Skeleton className="h-4 w-32" />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-5 w-56" />
        </div>
        <Skeleton className="h-8 w-32" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-9 w-44" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <SectionCardSkeleton>
          <TableSkeleton columns={2} rows={6} checkbox avatar={false} className="flex-none" />
        </SectionCardSkeleton>
        <SectionCardSkeleton className="hidden xl:block">
          <TableSkeleton columns={2} rows={6} checkbox avatar={false} className="flex-none" />
        </SectionCardSkeleton>
      </div>
    </ScreenSkeleton>
  );
}

/** A reconciliation report (`/weldbooks/banking/statements/$id/report`): back link and print button, then the report card. */
export function BankStatementReportSkeleton() {
  return (
    <ScreenSkeleton className="max-w-5xl space-y-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-8 w-20" />
      </div>
      <SectionCardSkeleton lines={10} />
    </ScreenSkeleton>
  );
}
