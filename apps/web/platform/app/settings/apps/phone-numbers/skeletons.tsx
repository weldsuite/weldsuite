import { ScreenSkeleton, TableSkeleton, TabsSkeleton } from '@weldsuite/ui/components/screen-skeleton';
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

/** The back link, title and subtitle that head the phone number wizards (a `max-w-3xl` column). */
function WizardHeadSkeleton() {
  return (
    <div className="space-y-1">
      <Skeleton className="h-8 w-36" />
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-5 w-80 max-w-full" />
    </div>
  );
}

/** Buy a number (`/settings/apps/phone-numbers/new-number`): head, step indicator, the number step's form. */
export function NewPhoneNumberSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-3xl space-y-6">
      <WizardHeadSkeleton />
      <TabsSkeleton count={5} />
      <div className="space-y-5 rounded-lg border p-6">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
      <div className="flex justify-between">
        <Skeleton className="h-9 w-20" />
        <Skeleton className="h-9 w-24" />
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
