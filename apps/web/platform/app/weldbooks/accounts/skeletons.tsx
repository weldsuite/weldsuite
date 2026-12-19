import {
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBooks chart-of-accounts screen skeletons: each is its route's
 * `pendingComponent` and what the page shows until its first data arrives.
 * Route-tree code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** A back button, a `text-2xl` title and a muted line, as the form pages open. */
function BackTitleSkeleton() {
  return (
    <div className="flex items-center gap-3">
      <Skeleton className="size-8 shrink-0" />
      <div className="space-y-1">
        <Skeleton className="h-8 w-48" />
      </div>
    </div>
  );
}

/** Labelled inputs in the two-column grid the account cards use. */
function FieldPairsSkeleton({ fields }: Readonly<{ fields: number }>) {
  return (
    <div className="grid grid-cols-2 gap-4">
      {Array.from({ length: fields }, (_, i) => `field-${i}`).map((key) => (
        <div key={key} className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
    </div>
  );
}

/** Chart of accounts (`/weldbooks/accounts`, and the old account detail URL): toolbar, then the account rows. */
export function AccountsListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={3} avatar={false} />
    </ScreenSkeleton>
  );
}

/** New and edit account (`/weldbooks/accounts/add`, `/weldbooks/accounts/$id/edit`): title, then the account cards. */
export function AccountFormSkeleton() {
  return (
    <ScreenSkeleton className="max-w-3xl space-y-6 p-6">
      <BackTitleSkeleton />
      <SectionCardSkeleton>
        <FieldPairsSkeleton fields={6} />
      </SectionCardSkeleton>
      <SectionCardSkeleton>
        <FieldPairsSkeleton fields={2} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Tax line mapping (`/weldbooks/accounts/tax-lines`): the title row, then the unmapped and mapped accounts. */
export function AccountTaxLinesSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-5 w-80 max-w-full" />
        </div>
        <Skeleton className="h-8 w-32" />
      </div>
      <SectionCardSkeleton>
        <ListSkeleton rows={4} avatar={false} lines={1} meta={false} />
      </SectionCardSkeleton>
      <SectionCardSkeleton>
        <ListSkeleton rows={6} avatar={false} lines={1} meta={false} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}
