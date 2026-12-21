import {
  CardGridSkeleton,
  DashboardPageSkeleton,
  FormSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SettingsSectionSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@/lib/utils';
import { MatchedScreenSkeleton } from '@/components/route-pending-skeleton';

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
      <TabsSkeleton count={7} className="px-3 pt-2 md:px-4" />
      <div className="min-h-0 flex-1 overflow-hidden">
        <MatchedScreenSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** The editor tab (`/weldforms/$formId/edit`): outline, live preview with its toolbar, and the properties panel. */
export function WeldformsEditSkeleton() {
  return (
    <ScreenSkeleton className="h-full flex-row">
      <div className="hidden w-72 shrink-0 space-y-2 border-r p-3 lg:block">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col bg-muted/30">
        <div className="flex items-center justify-between gap-2 border-b bg-background px-3 py-1.5">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="h-7 w-16" />
        </div>
        <div className="min-h-0 flex-1 p-3">
          <Skeleton className="h-full w-full" />
        </div>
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
      <div className="hidden min-w-0 flex-1 bg-muted/30 p-3 lg:block">
        <Skeleton className="h-full w-full" />
      </div>
    </ScreenSkeleton>
  );
}

/** The settings tab (`/weldforms/$formId/settings`): the section list on the left, the section's settings in a column. */
export function WeldformsSettingsSkeleton() {
  return (
    <ScreenSkeleton className="h-full items-center overflow-hidden">
      <div className="flex min-h-full w-full max-w-[1150px] self-start">
        <div className="hidden space-y-1 border-r pt-8 pb-6 md:block md:w-60 md:shrink-0 md:pl-8">
          <Skeleton className="mb-4 h-3 w-16" />
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-9 w-40" />
          <Skeleton className="h-9 w-40" />
        </div>
        <div className="min-w-0 flex-1 space-y-8 p-4 md:p-6 md:pt-9">
          <SettingsSectionSkeleton rows={3} />
          <SettingsSectionSkeleton rows={2} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The centred, scrolling column the share and results tabs sit in (`FormTabFrame`). */
function TabFrameSkeleton({ wide = false, children }: Readonly<{ wide?: boolean; children: React.ReactNode }>) {
  return (
    <ScreenSkeleton className="h-full overflow-hidden">
      <div className={cn('mx-auto w-full space-y-6 p-4 md:p-6', wide ? 'max-w-7xl' : 'max-w-5xl')}>{children}</div>
    </ScreenSkeleton>
  );
}

/** The share tab (`/weldforms/$formId/share`): a stack of cards (link, embed, QR, e-mail). */
export function WeldformsShareSkeleton() {
  return (
    <TabFrameSkeleton>
      <SectionCardSkeleton description lines={2} />
      <SectionCardSkeleton description lines={3} />
      <SectionCardSkeleton description lines={2} />
    </TabFrameSkeleton>
  );
}

/** The integrations tab (`/weldforms/$formId/integrations`): the category list on the left, a grid of app tiles. */
export function WeldformsIntegrationsSkeleton() {
  return (
    <ScreenSkeleton className="h-full items-center overflow-hidden">
      <div className="flex min-h-full w-full max-w-[1150px] self-start">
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

/** The summary tab's content under the results tabs: stat tiles, then the per-question cards. */
export function WeldformsResultsBodySkeleton() {
  return (
    <ScreenSkeleton inline className="space-y-6">
      <KpiGridSkeleton count={3} className="lg:grid-cols-3" />
      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCardSkeleton lines={4} />
        <SectionCardSkeleton lines={4} />
      </div>
    </ScreenSkeleton>
  );
}

/** The responses table of the results tab, while it loads. */
export function WeldformsResponsesBodySkeleton() {
  return (
    <ScreenSkeleton inline>
      <TableSkeleton columns={4} rows={8} avatar={false} className="flex-none rounded-md border" />
    </ScreenSkeleton>
  );
}

/** The results tab (`/weldforms/$formId/results`): the Summary / Responses / Insights switch, then the summary. */
export function WeldformsResultsSkeleton() {
  return (
    <TabFrameSkeleton wide>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-8 w-32" />
      </div>
      <WeldformsResultsBodySkeleton />
    </TabFrameSkeleton>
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
