import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import {
  ChartSkeleton,
  DashboardPageSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SplitViewSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldReach's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code, so skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** Overview (`/weldreach`): title row, eight tiles, then the activity chart beside the mailbox health. */
export function ReachOverviewSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={0}>
        <KpiGridSkeleton count={8} />
        <div className="grid gap-6 lg:grid-cols-3">
          <SectionCardSkeleton description className="lg:col-span-2">
            <ChartSkeleton height={220} />
          </SectionCardSkeleton>
          <SectionCardSkeleton description lines={5} />
        </div>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Campaigns (`/weldreach/campaigns`): the list's top bar, then the campaign table. */
export function ReachCampaignsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} />
      <TableSkeleton columns={5} avatar={false} />
    </ScreenSkeleton>
  );
}

/** A campaign's nav row (`SequenceWizardNav`-style): back, the tabs on the left, status and Launch on the right. */
function CampaignNavSkeleton() {
  return (
    <div className="flex h-[53px] shrink-0 items-center justify-between gap-2 border-b px-2 md:px-4">
      <div className="flex items-center gap-2">
        <Skeleton className="size-8" />
        <Skeleton className="h-7 w-24" />
        <Skeleton className="hidden h-7 w-24 md:block" />
        <Skeleton className="hidden h-7 w-24 md:block" />
        <Skeleton className="hidden h-7 w-32 md:block" />
        <Skeleton className="hidden h-7 w-20 md:block" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-16 rounded-full" />
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  );
}

/** One campaign (`/weldreach/campaigns/$campaignId`): the tab row, then the sequence canvas with its steps. */
export function ReachCampaignSkeleton() {
  return (
    <ScreenSkeleton>
      <CampaignNavSkeleton />
      <div className="flex min-h-0 flex-1 flex-col items-center gap-10 overflow-hidden bg-muted/30 pt-16">
        <Skeleton className="h-16 w-72 rounded-xl" />
        <Skeleton className="h-16 w-72 rounded-xl" />
        <Skeleton className="h-16 w-72 rounded-xl" />
      </div>
    </ScreenSkeleton>
  );
}

/** The inbox (`/weldreach/inbox`): the conversation list beside the empty conversation pane. */
export function ReachInboxSkeleton() {
  return (
    <ScreenSkeleton>
      <SplitViewSkeleton />
    </ScreenSkeleton>
  );
}

/** Mailboxes & domains (`/weldreach/mailboxes`): title row, then the domains and mailboxes tables in cards. */
export function ReachMailboxesSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={0}>
        <SectionCardSkeleton description>
          <TableSkeleton columns={3} rows={3} avatar={false} />
        </SectionCardSkeleton>
        <SectionCardSkeleton description>
          <TableSkeleton columns={4} rows={4} avatar={false} />
        </SectionCardSkeleton>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Prospects (`/weldreach/prospects`): the saved lists on the left (desktop), the top bar and table beside them. */
export function ReachProspectsSkeleton() {
  return (
    <ScreenSkeleton className="flex-row">
      <div className="hidden w-60 shrink-0 flex-col border-r md:flex">
        <div className="flex h-[53px] items-center justify-between border-b px-3">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="size-7" />
        </div>
        <div className="space-y-1 p-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <ToolbarSkeleton filters={2} actions={1} />
        <TableSkeleton columns={4} checkbox />
      </div>
    </ScreenSkeleton>
  );
}

/** The setup wizard (`/weldreach/setup`): title row, the step bar, then the step's form in a card. */
export function ReachSetupSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={0} contentClassName="max-w-4xl">
        <div className="flex items-center gap-3">
          <Skeleton className="h-7 w-32" />
          <Skeleton className="hidden h-px w-10 sm:block" />
          <Skeleton className="hidden h-7 w-24 sm:block" />
        </div>
        <div className="rounded-xl border bg-card">
          <div className="space-y-5 p-5 sm:p-6">
            <div className="space-y-1">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-4 w-96 max-w-full" />
            </div>
            <div className="space-y-4">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
            <div className="flex justify-end">
              <Skeleton className="h-9 w-28" />
            </div>
          </div>
        </div>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldreach/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function ReachAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
