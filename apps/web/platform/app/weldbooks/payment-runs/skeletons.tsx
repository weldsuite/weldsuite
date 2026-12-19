import {
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@/lib/utils';

/*
 * WeldBooks vendor payment screen skeletons: each is its route's
 * `pendingComponent` and what the page shows until its first data arrives.
 * Route-tree code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The section tabs of `PaymentRunsFrame` (runs, check register, positive pay). */
function SectionNavSkeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <div className={cn('flex gap-1 border-b', className)} aria-hidden="true">
      {['runs', 'register', 'positive-pay'].map((key) => (
        <div key={key} className="px-3 py-2">
          <Skeleton className="h-5 w-20" />
        </div>
      ))}
    </div>
  );
}

/** `PaymentRunsFrame` in its `page` layout: title and subtitle, the section tabs, then the content. */
function PageFrameSkeleton({
  actions = 0,
  children,
  className,
}: Readonly<{ actions?: number; children?: React.ReactNode; className?: string }>) {
  return (
    <ScreenSkeleton className={cn('space-y-4 p-4 sm:p-6', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-5 w-72 max-w-full" />
        </div>
        {actions > 0 && <Skeleton className="h-8 w-28" />}
      </div>
      <SectionNavSkeleton />
      {children}
    </ScreenSkeleton>
  );
}

/** Payment runs (`/weldbooks/payment-runs`, and the old run URL): the section tabs, then the run list. */
export function PaymentRunsListSkeleton() {
  return (
    <ScreenSkeleton>
      <SectionNavSkeleton className="px-4 pt-2" />
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={5} avatar={false} />
    </ScreenSkeleton>
  );
}

/** Check register (`/weldbooks/payment-runs/check-register`): the section tabs, then the check list. */
export function PaymentRunsCheckRegisterSkeleton() {
  return (
    <ScreenSkeleton>
      <SectionNavSkeleton className="px-4 pt-2" />
      <ToolbarSkeleton filters={2} create={false} />
      <TableSkeleton columns={5} avatar={false} rowActions />
    </ScreenSkeleton>
  );
}

/** New payment run (`/weldbooks/payment-runs/new`): the frame, the wizard's step pills, then the setup card. */
export function PaymentRunWizardSkeleton() {
  return (
    <PageFrameSkeleton>
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-7 w-24 rounded-full" />
        <Skeleton className="h-7 w-20 rounded-full" />
        <Skeleton className="h-7 w-20 rounded-full" />
      </div>
      <SectionCardSkeleton description>
        <div className="grid gap-4 sm:grid-cols-2">
          {['account', 'method', 'date', 'memo'].map((key) => (
            <div key={key} className="space-y-2">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-9 w-full" />
            </div>
          ))}
        </div>
      </SectionCardSkeleton>
    </PageFrameSkeleton>
  );
}

/** Print checks (`/weldbooks/payment-runs/$id/checks`): the frame, then the checks to print. */
export function PaymentRunChecksSkeleton() {
  return (
    <PageFrameSkeleton actions={1}>
      <SectionCardSkeleton description>
        <Skeleton className="h-40 w-full" />
      </SectionCardSkeleton>
    </PageFrameSkeleton>
  );
}

/** Positive pay (`/weldbooks/payment-runs/positive-pay`): the frame, then the export form card. */
export function PaymentRunsPositivePaySkeleton() {
  return (
    <PageFrameSkeleton>
      <SectionCardSkeleton description>
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {['account', 'format'].map((key) => (
              <div key={key} className="space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
          <Skeleton className="h-9 w-32" />
        </div>
      </SectionCardSkeleton>
    </PageFrameSkeleton>
  );
}
