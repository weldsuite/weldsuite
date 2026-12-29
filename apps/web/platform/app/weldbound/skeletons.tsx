import {
  CardGridSkeleton,
  ChartSkeleton,
  DashboardPageSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FieldGridSkeleton,
  FormSkeleton,
  KpiGridSkeleton,
  PageHeaderSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldBound's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The overview (`/weldbound`): title row, stat tiles, the last-30-days tiles and two cards. */
export function BoundOverviewSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={1}>
        <KpiGridSkeleton count={4} />
        <div className="space-y-3">
          <Skeleton className="h-6 w-40" />
          <KpiGridSkeleton count={6} className="sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" />
        </div>
        <div className="grid gap-6 lg:grid-cols-2">
          <SectionCardSkeleton description action lines={4} />
          <SectionCardSkeleton description action lines={4} />
        </div>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Campaigns (`/weldbound/campaigns`): toolbar, then the campaign table. */
export function BoundCampaignsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={5} avatar={false} />
    </ScreenSkeleton>
  );
}

/** The step buttons of the campaign wizard (`StepNav`). */
function WizardStepsSkeleton() {
  return (
    <div className="flex flex-wrap gap-2">
      <Skeleton className="h-9 w-28" />
      <Skeleton className="h-9 w-24" />
      <Skeleton className="h-9 w-24" />
      <Skeleton className="h-9 w-24" />
    </div>
  );
}

/**
 * The campaign wizard (`/weldbound/campaigns/new` and `/$campaignId`): the name, the step buttons and
 * the step's form in a scrolling body, then the back / save / next bar.
 */
export function BoundCampaignEditorSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-[1600px]">
      <div className="min-h-0 flex-1 space-y-5 overflow-hidden p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <WizardStepsSkeleton />
        <SectionCardSkeleton description>
          <FormSkeleton fields={4} actions={false} />
        </SectionCardSkeleton>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-3 sm:px-6">
        <Skeleton className="h-9 w-24" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-28" />
          <Skeleton className="h-9 w-20" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A campaign's report (`/weldbound/campaigns/$campaignId/report`): title row, eight tiles, the timeline and two tables. */
export function BoundCampaignReportSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="mx-auto w-full max-w-[1280px] space-y-8 overflow-hidden p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <Skeleton className="h-8 w-64" />
              <Skeleton className="h-5 w-16 rounded-full" />
            </div>
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
          <Skeleton className="h-9 w-28" />
        </div>
        <KpiGridSkeleton count={8} />
        <div className="space-y-3">
          <Skeleton className="h-6 w-32" />
          <ChartSkeleton variant="block" height={200} />
        </div>
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="space-y-3">
            <Skeleton className="h-6 w-32" />
            <TableSkeleton columns={2} rows={4} avatar={false} dense className="flex-none rounded-lg border" />
          </div>
          <div className="space-y-3">
            <Skeleton className="h-6 w-32" />
            <TableSkeleton columns={2} rows={4} avatar={false} dense className="flex-none rounded-lg border" />
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** Contacts (`/weldbound/contacts`): title row with its buttons, the search row, then the contact table. */
export function BoundContactsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={2}>
        <BoundContactsBodySkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The contacts page's body while its first page loads: search and two filters, then the table. */
export function BoundContactsBodySkeleton() {
  return (
    <ScreenSkeleton inline className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton className="h-9 w-full sm:w-72" />
        <Skeleton className="h-9 w-36" />
        <Skeleton className="h-9 w-36" />
      </div>
      <TableSkeleton columns={4} rows={8} className="flex-none rounded-md border" />
    </ScreenSkeleton>
  );
}

/** A contact (`/weldbound/contacts/$personId`): back and name, the CRM card, the subscriptions table and the history. */
export function BoundContactDetailSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back badges={0} actions={1} />
        <SectionCardSkeleton>
          <FieldGridSkeleton rows={3} columns={3} />
        </SectionCardSkeleton>
        <SectionCardSkeleton description action>
          <TableSkeleton columns={3} rows={3} avatar={false} dense className="flex-none" />
        </SectionCardSkeleton>
        <SectionCardSkeleton lines={4} />
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Imports (`/weldbound/imports`): title row with the new-import button, then the imports table. */
export function BoundImportsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={1}>
        <BoundImportsBodySkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The imports page's body while the list loads: a bordered table. */
export function BoundImportsBodySkeleton() {
  return (
    <ScreenSkeleton inline>
      <TableSkeleton columns={4} rows={5} avatar={false} className="flex-none rounded-md border" />
    </ScreenSkeleton>
  );
}

/** The import wizard (`/weldbound/imports/new`): title row with back, the file card, then the settings card. */
export function BoundImportNewSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={1}>
        <SectionCardSkeleton description>
          <Skeleton className="h-28 w-full border-dashed" />
        </SectionCardSkeleton>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** The cards of the templates page, while the templates load (the title row is already there). */
export function BoundTemplateCardsSkeleton() {
  return (
    <ScreenSkeleton inline>
      <CardGridSkeleton
        count={8}
        media
        icon={false}
        lines={1}
        className="sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4"
      />
    </ScreenSkeleton>
  );
}

/** Templates (`/weldbound/templates`): title row with search and the new button, then a grid of template cards. */
export function BoundTemplatesSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="mx-auto w-full max-w-[1600px] space-y-6 overflow-hidden p-6">
        <PageHeaderSkeleton actions={2} />
        <BoundTemplateCardsSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/**
 * The template editor (`/weldbound/templates/$templateId`): the bar with back, name and save, then
 * the block editor: a palette, the canvas and the inspector.
 */
export function BoundTemplateEditorSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-3">
        <Skeleton className="size-9" />
        <Skeleton className="h-9 w-64 max-w-full" />
        <Skeleton className="ml-auto h-9 w-20" />
      </div>
      <div className="grid min-h-0 flex-1 gap-4 overflow-hidden p-4 lg:grid-cols-[13rem_minmax(0,1fr)_21rem]">
        <div className="hidden space-y-2 lg:block">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
        <Skeleton className="h-full min-h-60 w-full" />
        <div className="hidden rounded-lg border p-4 lg:block">
          <FormSkeleton fields={4} actions={false} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}
