import { ScreenSkeleton, TabsSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { AppSettingsHeaderSkeleton, SettingsTabCardsSkeleton } from '../skeletons';

/** WeldBooks settings (`/settings/apps/weldbooks`): title, three tabs, the dimensions panel (a 640px bordered box). */
export function SettingsBooksSkeleton() {
  return (
    <ScreenSkeleton className="min-w-0 space-y-6">
      <AppSettingsHeaderSkeleton />
      <TabsSkeleton count={3} />
      <div className="h-[640px] overflow-hidden rounded-lg border">
        <div className="space-y-3 p-4">
          <Skeleton className="h-8 w-40" />
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The payment run settings list tab (bank accounts as cards): section title, then the cards. */
export function PaymentRunSettingsListSkeleton() {
  return (
    <ScreenSkeleton className="min-w-0 space-y-4">
      <div className="space-y-1.5">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <SettingsTabCardsSkeleton />
    </ScreenSkeleton>
  );
}

/** One bank account's payment run settings (`/settings/apps/weldbooks/payment-runs/$bankAccountId`): title row with back button, readiness card, form sections. */
export function PaymentRunSettingsSkeleton() {
  return (
    <ScreenSkeleton className="min-w-0 space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-5 w-80 max-w-full" />
        </div>
        <Skeleton className="h-8 w-24 shrink-0" />
      </div>
      <Skeleton className="h-24 w-full" />
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="space-y-4 rounded-lg border p-4">
          <Skeleton className="h-5 w-40" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        </div>
      ))}
    </ScreenSkeleton>
  );
}
