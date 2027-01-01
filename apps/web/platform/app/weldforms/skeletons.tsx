import {
  CardGridSkeleton,
  DashboardPageSkeleton,
  FormSkeleton,
  ScreenSkeleton,
  SettingsSectionSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { MatchedScreenSkeleton } from '@/components/route-pending-skeleton';
import { cn } from '@/lib/utils';

/*
 * WeldForms' screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The forms list (`/weldforms`): toolbar with the folder menu and filters, then the form rows. */
export function WeldformsListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} />
      <TableSkeleton columns={4} avatar={false} />
    </ScreenSkeleton>
  );
}

/**
 * The form builder's chrome (`/weldforms/$formId`): the header with back, title, badge and actions,
 * the seven tabs, then the opened tab's own skeleton.
 */
export function WeldformsFormShellSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex min-h-[53px] shrink-0 flex-wrap items-center gap-1 border-b px-3 py-2 md:px-4">
        <Skeleton className="size-[30px] shrink-0" />
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-20" />
        </div>
      </div>
      <TabsSkeleton count={7} size="header" className="px-3 md:px-4" />
      <div className="min-h-0 flex-1 overflow-hidden">
        <MatchedScreenSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** The editor tab (`/weldforms/$formId/edit`): outline, live preview, and the properties panel. */
export function WeldformsEditSkeleton() {
  return (
    <ScreenSkeleton className="h-full flex-row">
      <div className="hidden w-80 shrink-0 space-y-2 border-r p-3 lg:block">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="min-w-0 flex-1">
        <Skeleton className="h-full w-full rounded-none" />
      </div>
      <div className="hidden w-80 shrink-0 border-l p-4 lg:block">
        <FormSkeleton fields={4} actions={false} />
      </div>
    </ScreenSkeleton>
  );
}

/** The logic tab (`/weldforms/$formId/logic`): the flow diagram, and the rules panel on the right. */
export function WeldformsLogicSkeleton() {
  return (
    <ScreenSkeleton className="h-full flex-row">
      <div className="hidden min-w-0 flex-1 flex-col items-center gap-8 pt-12 lg:flex">
        <Skeleton className="h-14 w-64 rounded-xl" />
        <Skeleton className="h-14 w-64 rounded-xl" />
        <Skeleton className="h-14 w-64 rounded-xl" />
      </div>
      <div className="w-full shrink-0 border-l lg:w-96">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
          <Skeleton className="h-5 w-40" />
        </div>
        <div className="space-y-4 p-4">
          <Skeleton className="h-4 w-64 max-w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The design tab (`/weldforms/$formId/design`): the theme controls on the left, the live preview beside them. */
export function WeldformsDesignSkeleton() {
  return (
    <ScreenSkeleton className="h-full flex-col lg:flex-row">
      <div className="w-full shrink-0 space-y-6 border-b p-4 lg:w-96 lg:border-b-0 lg:border-r">
        <FormSkeleton fields={3} actions={false} />
        <div className="grid grid-cols-4 gap-2">
          <Skeleton className="aspect-square" />
          <Skeleton className="aspect-square" />
          <Skeleton className="aspect-square" />
          <Skeleton className="aspect-square" />
        </div>
      </div>
      <div className="hidden min-w-0 flex-1 lg:block">
        <Skeleton className="h-full w-full rounded-none" />
      </div>
    </ScreenSkeleton>
  );
}

/** A tab split into sections (`SectionedTab`): the section list on the left, the open section beside it. */
function SectionedTabSkeleton({ sections, children }: Readonly<{ sections: number; children: React.ReactNode }>) {
  return (
    <ScreenSkeleton className="h-full items-center overflow-hidden">
      <div className="flex min-h-full w-full max-w-[1150px]">
        <div className="hidden space-y-1 border-r pt-8 pb-6 md:block md:w-60 md:shrink-0 md:pl-8">
          <Skeleton className="mb-4 h-3 w-16" />
          {Array.from({ length: sections }, (_, i) => (
            <Skeleton key={i} className="h-9 w-40" />
          ))}
        </div>
        <div className="min-w-0 flex-1 space-y-8 p-4 md:p-6 md:pt-9 md:pl-8">{children}</div>
      </div>
    </ScreenSkeleton>
  );
}

/** The settings tab (`/weldforms/$formId/settings`): the section list on the left, the section's settings in a column. */
export function WeldformsSettingsSkeleton() {
  return (
    <SectionedTabSkeleton sections={6}>
      <SettingsSectionSkeleton rows={3} />
      <SettingsSectionSkeleton rows={2} />
    </SectionedTabSkeleton>
  );
}

/** The share tab (`/weldforms/$formId/share`): the section list on the left, then the link and its QR code. */
export function WeldformsShareSkeleton() {
  return (
    <SectionedTabSkeleton sections={4}>
      <div className="space-y-2">
        <Skeleton className="h-6 w-44" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <div className="max-w-3xl space-y-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-9 w-full" />
      </div>
      <div className="flex max-w-3xl flex-col gap-6 border-t pt-8 sm:flex-row sm:items-center">
        <Skeleton className="size-[146px] shrink-0 rounded-lg" />
        <div className="space-y-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-64 max-w-full" />
          <div className="flex gap-2 pt-2">
            <Skeleton className="h-8 w-32" />
            <Skeleton className="h-8 w-32" />
          </div>
        </div>
      </div>
    </SectionedTabSkeleton>
  );
}

/** The integrations tab (`/weldforms/$formId/integrations`): the category list on the left, a grid of app tiles. */
export function WeldformsIntegrationsSkeleton() {
  return (
    <ScreenSkeleton className="h-full items-center overflow-hidden">
      <div className="flex min-h-full w-full max-w-[1150px]">
        <div className="hidden space-y-1 border-r py-6 md:block md:w-60 md:shrink-0 md:pl-8">
          <Skeleton className="mb-4 h-3 w-24" />
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-9 w-40" />
        </div>
        <div className="min-w-0 flex-1 space-y-4 p-4 md:p-6 md:pl-8">
          <Skeleton className="h-3 w-24" />
          <CardGridSkeleton count={4} lines={1} className="lg:grid-cols-2" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The numbers and charts of the results tab: the figures in a row, the wide chart, then the questions two by two. */
export function WeldformsResultsBodySkeleton() {
  return (
    <ScreenSkeleton inline className="space-y-8">
      <div className="flex flex-wrap gap-x-16 gap-y-4">
        {['w-12', 'w-12', 'w-20', 'w-28', 'w-24'].map((width, index) => (
          <div key={index} className="space-y-1">
            <Skeleton className={`h-5 ${width}`} />
            <Skeleton className="h-7 w-16" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <ResultChartSkeleton className="md:col-span-2" />
        <ResultChartSkeleton />
        <ResultChartSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** One chart straight on the page, as high as the real one. */
function ResultChartSkeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <div className={cn('flex h-[404px] flex-col gap-5 pb-6', className)}>
      <div className="space-y-1.5">
        <Skeleton className="h-5 w-48 max-w-full" />
        <Skeleton className="h-4 w-24" />
      </div>
      <Skeleton className="min-h-0 w-full flex-1" />
    </div>
  );
}

/** The responses under the charts of the results tab, while they load. */
export function WeldformsResponsesBodySkeleton() {
  return (
    <ScreenSkeleton inline>
      <TableSkeleton columns={4} rows={8} avatar={false} className="flex-none" />
    </ScreenSkeleton>
  );
}

/** The results tab (`/weldforms/$formId/results`): the numbers and the charts, straight on the page. */
export function WeldformsResultsSkeleton() {
  return (
    <ScreenSkeleton className="h-full overflow-hidden">
      <div className="mx-auto w-full max-w-7xl px-3 py-6 md:px-4">
        <WeldformsResultsBodySkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** A public form (`/weldforms/fill/$publicId`): the form card in a centred column. */
export function WeldformsFillSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto min-h-[70vh] max-w-3xl p-0 sm:p-4">
      <div className="space-y-6 rounded-lg border bg-background p-6 shadow-sm">
        <Skeleton className="h-8 w-64 max-w-full" />
        <FormSkeleton fields={3} />
      </div>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldforms/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function WeldformsAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
