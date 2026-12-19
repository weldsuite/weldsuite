import {
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBooks payroll screen skeletons: each is its route's `pendingComponent`
 * and what the page shows until its first data arrives. Route-tree code:
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** A back button, a `text-2xl` title and a muted line. */
function BackTitleSkeleton() {
  return (
    <div className="flex items-center gap-3">
      <Skeleton className="size-8 shrink-0" />
      <div className="space-y-1">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-5 w-72 max-w-full" />
      </div>
    </div>
  );
}

/** Payroll imports (`/weldbooks/payroll`, and the old run URL): toolbar, then the imports. */
export function PayrollListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <TableSkeleton columns={4} avatar={false} rowActions />
    </ScreenSkeleton>
  );
}

/** Payroll connections (`/weldbooks/payroll/connections`): the title, a note, then a connection card and the connect form. */
export function PayrollConnectionsSkeleton() {
  return (
    <ScreenSkeleton className="max-w-4xl space-y-6 p-4 sm:p-6">
      <BackTitleSkeleton />
      <Skeleton className="h-4 w-2/3" />
      <SectionCardSkeleton action>
        <ListSkeleton rows={3} avatar={false} lines={1} meta={false} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Payroll import wizard (`/weldbooks/payroll/import`): the title, the step pills, then the upload card. */
export function PayrollImportSkeleton() {
  return (
    <ScreenSkeleton className="max-w-5xl space-y-6 p-4 sm:p-6">
      <BackTitleSkeleton />
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-7 w-24 rounded-full" />
        <Skeleton className="h-7 w-24 rounded-full" />
        <Skeleton className="h-7 w-28 rounded-full" />
        <Skeleton className="h-7 w-20 rounded-full" />
      </div>
      <SectionCardSkeleton description>
        <Skeleton className="h-32 w-full" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}
