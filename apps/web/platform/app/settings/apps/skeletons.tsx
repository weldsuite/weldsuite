import {
  CardGridSkeleton,
  ScreenSkeleton,
  SettingsSectionSkeleton,
  TableSkeleton,
  TabsSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@/lib/utils';

/*
 * Skeletons of the per-app settings pages (`/settings/apps/<app>`). They cover only the settings
 * content column: the Settings layout draws the header and the side nav around them. Route-tree
 * code: skeleton imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The page title and its description line, which every app settings page starts with. */
export function AppSettingsHeaderSkeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <div className={cn('space-y-1', className)}>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-5 w-80 max-w-full" />
    </div>
  );
}

/** A tab body of grouped settings: sections of switch rows and selects. */
export function SettingsTabFormSkeleton({ sections = 2, className }: Readonly<{ sections?: number; className?: string }>) {
  return (
    <ScreenSkeleton className={cn('max-w-3xl space-y-10', className)}>
      {Array.from({ length: sections }, (_, i) => (
        <SettingsSectionSkeleton key={i} rows={3} />
      ))}
    </ScreenSkeleton>
  );
}

/** A tab body that is a description with its primary action, then a bordered list of rows. */
export function SettingsTabListSkeleton({
  rows = 4,
  header = true,
  className,
}: Readonly<{ rows?: number; header?: boolean; className?: string }>) {
  return (
    <ScreenSkeleton className={cn('space-y-6', className)}>
      {header && (
        <div className="flex items-start justify-between gap-3">
          <Skeleton className="h-4 w-80 max-w-full" />
          <Skeleton className="h-9 w-32 shrink-0" />
        </div>
      )}
      <div className="divide-y rounded-lg border">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 p-4">
            <Skeleton className="size-9 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-64 max-w-full" />
            </div>
            <Skeleton className="h-8 w-8 shrink-0" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** A tab body that is a toolbar row (filters, search, action) above a table in a settings column. */
export function SettingsTabTableSkeleton({ columns = 5, rows = 6, className }: Readonly<{ columns?: number; rows?: number; className?: string }>) {
  return (
    <ScreenSkeleton className={cn('space-y-3', className)}>
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-8 w-28" />
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <div className="overflow-hidden rounded-md border">
        <TableSkeleton columns={columns} rows={rows} avatar={false} checkbox={false} />
      </div>
    </ScreenSkeleton>
  );
}

/** A tab body that is a grid of cards (bank accounts, sales channels). */
export function SettingsTabCardsSkeleton({ count = 3, className }: Readonly<{ count?: number; className?: string }>) {
  return (
    <ScreenSkeleton>
      <CardGridSkeleton count={count} icon={false} lines={2} className={cn('lg:grid-cols-3', className)} />
    </ScreenSkeleton>
  );
}

/** A tab body that is meters and fact tiles (sending limits). */
export function SettingsTabMetersSkeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <ScreenSkeleton className={cn('max-w-3xl space-y-6', className)}>
      <div className="space-y-4 rounded-lg border p-4">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-24" />
            </div>
            <Skeleton className="h-1.5 w-full" />
          </div>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="space-y-2 rounded-lg border p-3">
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-7 w-16" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** The tab bar and a form body: what a tabbed settings page shows below its title while its tab data loads. */
export function SettingsTabsLoadingSkeleton({ tabs = 4 }: Readonly<{ tabs?: number }>) {
  return (
    <ScreenSkeleton className="space-y-6">
      <TabsSkeleton count={tabs} />
      <SettingsTabFormSkeleton />
    </ScreenSkeleton>
  );
}

/**
 * An app settings page with the title, then sections of settings (WeldFlow, WeldCalendar, WeldDrive,
 * WeldSlides, WeldForms, WeldStash, WeldReach, Home widgets: `/settings/apps/<app>`).
 */
export function AppSettingsSkeleton() {
  return (
    <ScreenSkeleton className="min-w-0 space-y-6">
      <AppSettingsHeaderSkeleton />
      <SettingsTabFormSkeleton />
    </ScreenSkeleton>
  );
}

/**
 * An app settings page with the title, a tab bar and a tab body: WeldCommerce, WeldBound, WeldHR,
 * WeldBooks, WeldSocial, WeldCRM, WeldMail, WeldMerge, WeldPanel, WeldPass. `body` picks the
 * default tab's shape.
 */
export function AppSettingsTabsSkeleton({
  tabs = 4,
  body = 'form',
}: Readonly<{ tabs?: number; body?: 'form' | 'list' | 'table' | 'cards' | 'meters' }>) {
  return (
    <ScreenSkeleton className="min-w-0 space-y-6">
      <AppSettingsHeaderSkeleton />
      <TabsSkeleton count={tabs} />
      {body === 'form' && <SettingsTabFormSkeleton />}
      {body === 'list' && <SettingsTabListSkeleton />}
      {body === 'table' && <SettingsTabTableSkeleton />}
      {body === 'cards' && <SettingsTabCardsSkeleton />}
      {body === 'meters' && <SettingsTabMetersSkeleton />}
    </ScreenSkeleton>
  );
}

/** WeldCommerce settings (`/settings/apps/weldcommerce`): title, four tabs, the General tab's settings. */
export function SettingsCommerceSkeleton() {
  return <AppSettingsTabsSkeleton tabs={4} body="form" />;
}

/** WeldBound settings (`/settings/apps/weldbound`): title, five tabs, the General tab's form. */
export function SettingsBoundSkeleton() {
  return <AppSettingsTabsSkeleton tabs={5} body="form" />;
}

/** WeldHR settings (`/settings/apps/weldhr`): title, five tabs, a list tab. */
export function SettingsHrSkeleton() {
  return <AppSettingsTabsSkeleton tabs={5} body="table" />;
}

/** WeldSocial and WeldPass settings: title, two tabs, a form tab. */
export function SettingsTwoTabsSkeleton() {
  return <AppSettingsTabsSkeleton tabs={2} body="form" />;
}

/** WeldCRM settings (`/settings/apps/weldcrm`): title, three tabs, the statuses list. */
export function SettingsCrmSkeleton() {
  return <AppSettingsTabsSkeleton tabs={3} body="list" />;
}

/** WeldMail settings (`/settings/apps/weldmail`): title, seven tabs, the accounts table. */
export function SettingsMailSkeleton() {
  return <AppSettingsTabsSkeleton tabs={7} body="table" />;
}

/** WeldMerge and WeldPanel settings: title, a few tabs, a list tab. */
export function SettingsMergeSkeleton() {
  return <AppSettingsTabsSkeleton tabs={5} body="list" />;
}
