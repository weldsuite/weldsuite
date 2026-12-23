import { ListSkeleton, ScreenSkeleton, TableSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { AppSettingsHeaderSkeleton } from '../skeletons';

/** Phone numbers settings (`/settings/apps/phone-numbers`): title, the filter and search row with its buy and port buttons, the numbers table. */
export function PhoneNumbersSettingsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-8">
      <AppSettingsHeaderSkeleton />
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-8 w-28" />
          <div className="flex items-center gap-2">
            <Skeleton className="size-8" />
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-28" />
          </div>
        </div>
        <div className="overflow-hidden rounded-md border">
          <TableSkeleton columns={5} rows={5} avatar={false} checkbox={false} rowActions />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/**
 * Buy a number (`/settings/apps/phone-numbers/new-number`): the page of the
 * checkout layout (title, the filters, the numbers they find) and the purchase
 * summary column beside it, with its button at the bottom.
 */
export function NewPhoneNumberSkeleton() {
  return (
    <ScreenSkeleton className="@container">
      <div className="flex min-h-0 flex-1 flex-col @4xl:flex-row">
        <div className="min-w-0 flex-1 bg-muted/30">
          <div className="container mx-auto max-w-[1600px] space-y-4 px-4 pt-5 md:px-6 md:pt-6">
            <div className="space-y-2">
              <Skeleton className="h-7 w-40 md:h-8" />
              <Skeleton className="h-5 w-80 max-w-full" />
            </div>
            <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
              {Array.from({ length: 2 }, (_, i) => (
                <div key={i} className="space-y-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-9 w-full" />
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-9 w-full" />
            </div>
            <ListSkeleton rows={6} avatar={false} lines={1} className="rounded-lg border bg-card" />
          </div>
        </div>
        <div className="hidden shrink-0 flex-col border-l @4xl:flex @4xl:w-[340px] @6xl:w-[400px]">
          <div className="flex h-[53px] items-center border-b px-4">
            <Skeleton className="h-5 w-32" />
          </div>
          <div className="flex-1" />
          <div className="border-t p-4">
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** Port a number (`/settings/apps/phone-numbers/port`): title and subtitle, then the wizard's form card. */
export function PortNumberSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-3xl space-y-6">
      <div className="space-y-1">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-5 w-72 max-w-full" />
      </div>
      <div className="space-y-5 rounded-lg border p-6">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
        <div className="flex justify-end">
          <Skeleton className="h-9 w-24" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A port order's status (`/settings/apps/phone-numbers/port/$id`): back button, then a card with the number, status and fields. */
export function PortStatusSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-3xl space-y-6 p-6">
      <Skeleton className="h-8 w-36" />
      <div className="space-y-4 rounded-lg border p-6">
        <div className="flex items-start justify-between">
          <div className="space-y-2">
            <Skeleton className="h-6 w-44" />
            <Skeleton className="h-4 w-32" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="size-8" />
            <Skeleton className="h-8 w-20" />
          </div>
        </div>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex items-center justify-between gap-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-40" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}
