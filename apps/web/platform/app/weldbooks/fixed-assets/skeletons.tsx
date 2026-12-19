import {
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBooks fixed asset screen skeletons: each is its route's `pendingComponent`
 * and what the page shows until its first data arrives. Route-tree code:
 * skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** A back button, a `text-2xl` title and a muted line. */
function BackTitleSkeleton() {
  return (
    <div className="flex items-center gap-3">
      <Skeleton className="size-9 shrink-0" />
      <div className="space-y-1">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-5 w-72 max-w-full" />
      </div>
    </div>
  );
}

/** Labelled inputs in a responsive two-column grid. */
function InputsSkeleton({ fields }: Readonly<{ fields: number }>) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {Array.from({ length: fields }, (_, i) => `field-${i}`).map((key) => (
        <div key={key} className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
    </div>
  );
}

/** Asset register (`/weldbooks/fixed-assets`, and the old asset URL): toolbar, then the asset rows. */
export function FixedAssetsListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={2} />
      <TableSkeleton columns={5} avatar={false} />
    </ScreenSkeleton>
  );
}

/** New and edit asset (`/weldbooks/fixed-assets/new`, `/weldbooks/fixed-assets/$id/edit`): title, then the asset form cards. */
export function FixedAssetFormSkeleton() {
  return (
    <ScreenSkeleton className="max-w-4xl space-y-6 p-4 sm:p-6">
      <BackTitleSkeleton />
      <SectionCardSkeleton description>
        <InputsSkeleton fields={6} />
      </SectionCardSkeleton>
      <SectionCardSkeleton description>
        <InputsSkeleton fields={4} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Run depreciation (`/weldbooks/fixed-assets/depreciation`): title, then the date card. */
export function FixedAssetDepreciationSkeleton() {
  return (
    <ScreenSkeleton className="max-w-4xl space-y-6 p-4 sm:p-6">
      <BackTitleSkeleton />
      <SectionCardSkeleton lines={2}>
        <div className="space-y-4">
          <Skeleton className="h-4 w-2/3" />
          <div className="flex flex-wrap items-end gap-3">
            <Skeleton className="h-9 w-48" />
            <Skeleton className="h-9 w-32" />
          </div>
        </div>
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Tax depreciation (`/weldbooks/fixed-assets/tax-depreciation`): title, the year, book and state pickers, then the Form 4562 report. */
export function FixedAssetTaxDepreciationSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-4 sm:p-6">
      <BackTitleSkeleton />
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-36 space-y-1.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-9 w-full" />
        </div>
        <div className="w-44 space-y-1.5">
          <Skeleton className="h-4 w-12" />
          <Skeleton className="h-9 w-full" />
        </div>
      </div>
      <SectionCardSkeleton description>
        <Skeleton className="h-48 w-full" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}
