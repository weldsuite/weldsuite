import {
  ChartSkeleton,
  DashboardPageSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FieldGridSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SkeletonText,
  SplitViewSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@/lib/utils';

/*
 * WeldDesk's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

// ---------------------------------------------------------------------------
// Inbox
// ---------------------------------------------------------------------------

/** The conversation list column of the inbox (`DeskSplitLayout`): the 53px filter bar, then conversation rows. */
function DeskConversationListSkeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <div className={cn('flex h-full w-full flex-col overflow-hidden md:w-[340px] md:shrink-0 md:border-r 2xl:w-[420px]', className)}>
      <ToolbarSkeleton filters={2} actions={1} create={false} />
      <ListSkeleton rows={9} lines={3} />
    </div>
  );
}

/** An open conversation (`ConversationPane`): header bar, message bubbles, composer. */
export function DeskConversationPaneSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex h-[53px] shrink-0 items-center justify-between gap-2 border-b px-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-8 rounded-full" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden p-6">
        <div className="flex items-start gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <Skeleton className="h-16 w-72 max-w-[70%] rounded-xl" />
        </div>
        <div className="flex items-start justify-end gap-3">
          <Skeleton className="h-12 w-60 max-w-[70%] rounded-xl" />
        </div>
        <div className="flex items-start gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <Skeleton className="h-24 w-80 max-w-[70%] rounded-xl" />
        </div>
      </div>
      <div className="shrink-0 border-t p-4">
        <Skeleton className="h-24 w-full rounded-lg" />
      </div>
    </ScreenSkeleton>
  );
}

/** The inbox (`/welddesk/inbox` and its channel inboxes): the conversation list beside the empty pane. */
export function DeskInboxSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="flex flex-1 overflow-hidden">
        <DeskConversationListSkeleton />
        <div className="hidden flex-1 flex-col items-center justify-center gap-3 md:flex">
          <Skeleton className="size-[120px] rounded-2xl" />
          <Skeleton className="h-4 w-48" />
          <Skeleton className="h-3 w-64" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** An open conversation in the inbox (`/welddesk/inbox/$conversationId` and per channel): on mobile only the conversation. */
export function DeskInboxConversationSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="flex flex-1 overflow-hidden">
        <DeskConversationListSkeleton className="hidden md:flex" />
        <DeskConversationPaneSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Lists on EntityList
// ---------------------------------------------------------------------------

/** Articles (`/welddesk/help-center/articles`): the article tree list. */
export function DeskArticlesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} actions={1} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** Announcements (`/welddesk/help-center/announcements`) and saved replies (`/welddesk/saved-replies`): a toolbar and a table. */
export function DeskEntityListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** Custom reports (`/welddesk/reports/custom`): the report list. */
export function DeskCustomReportsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} />
      <TableSkeleton columns={3} avatar={false} />
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Approvals, problems
// ---------------------------------------------------------------------------

/** Approvals (`/welddesk/approvals`): WeldFlow's My reviews layout, the list column with its 53px toolbar beside the empty reading pane. */
export function DeskApprovalsSkeleton() {
  return (
    <ScreenSkeleton className="bg-white dark:bg-background">
      <SplitViewSkeleton />
    </ScreenSkeleton>
  );
}

/** Problems (`/welddesk/problems`): the list beside the empty reading pane. */
export function DeskProblemsSkeleton() {
  return (
    <ScreenSkeleton className="bg-white dark:bg-background">
      <SplitViewSkeleton />
    </ScreenSkeleton>
  );
}

/** A problem (`/welddesk/problems/$problemId`): the list beside the problem's reading pane. */
export function DeskProblemSkeleton() {
  return (
    <ScreenSkeleton className="bg-white dark:bg-background">
      <SplitViewSkeleton detail={<ProblemPaneBones />} />
    </ScreenSkeleton>
  );
}

/** The problem's reading pane while it loads, beside a list that is already drawn. */
export function DeskProblemPaneSkeleton() {
  return (
    <ScreenSkeleton inline className="flex h-full flex-col bg-white dark:bg-background">
      <ProblemPaneBones />
    </ScreenSkeleton>
  );
}

/** The reading pane: the title bar, who logged it, the four properties and the texts. */
function ProblemPaneBones() {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-[53px] items-center gap-2 border-b px-4">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-5 w-16" />
      </div>
      <div className="flex items-center gap-3 px-4 pt-5">
        <Skeleton className="size-7 rounded-full" />
        <div className="space-y-1.5">
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3 w-48" />
        </div>
      </div>
      <div className="space-y-6 pl-[calc(1rem+40px)] pr-4 pt-6">
        <div className="grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-4">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="space-y-1.5">
              <Skeleton className="h-3 w-14" />
              <Skeleton className="h-7 w-full max-w-[160px]" />
            </div>
          ))}
        </div>
        {[0, 1, 2].map((key) => (
          <div key={key} className="max-w-3xl space-y-2">
            <Skeleton className="h-3 w-24" />
            <SkeletonText lines={2} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Help center
// ---------------------------------------------------------------------------

/** An article (`/welddesk/help-center/articles/$id`): the 53px bar, then a 3xl reading column. */
export function DeskArticleSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full flex-col overflow-hidden bg-background">
      <div className="flex h-[53px] shrink-0 items-center justify-between border-b px-4">
        <Skeleton className="size-8" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="h-8 w-20" />
        </div>
      </div>
      <div className="mx-auto w-full max-w-3xl flex-1 space-y-8 overflow-hidden px-6 py-8">
        <div className="space-y-3">
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="h-4 w-full" />
          <div className="flex gap-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-20" />
          </div>
        </div>
        <div className="space-y-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-5/6" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The article editor (`/welddesk/help-center/articles/$id/edit`): the editor toolbar and page, beside the 320px settings panel. */
export function DeskArticleEditorSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full overflow-hidden bg-background">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-64" />
          <Skeleton className="ml-auto h-8 w-20" />
        </div>
        <div className="mx-auto w-full max-w-3xl space-y-4 px-6 py-10">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      </div>
      <div className="hidden w-80 shrink-0 space-y-4 border-l bg-muted/30 p-4 md:block">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-32" />
          <Skeleton className="h-5 w-16 rounded-sm" />
        </div>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-20" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** An announcement, new or edit (`/welddesk/help-center/announcements/$id` and `/new`): a 3xl form with two cards. */
export function DeskAnnouncementFormSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton className="mx-auto max-w-3xl">
        <DetailHeaderSkeleton back badges={1} subtitle={false} actions={2} />
        <SectionCardSkeleton description={false}>
          <div className="space-y-4">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        </SectionCardSkeleton>
        <SectionCardSkeleton description={false}>
          <FieldGridSkeleton rows={1} columns={3} />
        </SectionCardSkeleton>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

/** The overview and phone reports (`/welddesk/reports`, `/reports/phone`): title with the period picker, KPI tiles, charts. */
export function DeskReportSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton actions={2}>
        <ReportBodySkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A report's body: KPI tiles, then a row of charts. */
export function ReportBodySkeleton() {
  return (
    <ScreenSkeleton inline className="space-y-6">
      <KpiGridSkeleton count={4} />
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCardSkeleton description={false}>
          <ChartSkeleton variant="bars" />
        </SectionCardSkeleton>
        <SectionCardSkeleton description={false}>
          <ChartSkeleton variant="donut" />
        </SectionCardSkeleton>
      </div>
    </ScreenSkeleton>
  );
}

/** Report schedules (`/welddesk/reports/schedules`): the page title with the create button, then the schedule table. */
export function DeskReportSchedulesSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton>
        <TableSkeleton columns={4} avatar={false} />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A row of bare figures (`FigureRow`): a title, then the value; `large` for the wallboard's big numbers. */
function FigureRowSkeleton({ count, large = false }: Readonly<{ count: number; large?: boolean }>) {
  return (
    <div className={cn('grid gap-x-8 gap-y-6 sm:grid-cols-2', count === 5 ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
      {Array.from({ length: count }, (_, i) => `figure-${i}`).map((slot) => (
        <div key={slot} className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className={large ? 'h-12 w-24' : 'h-7 w-16'} />
        </div>
      ))}
    </div>
  );
}

/** The wallboard under its toolbar: the big queue figures, the SLA and today row, the lists beside each other, then the teams. */
export function WallboardBodySkeleton() {
  return (
    <ScreenSkeleton inline className="space-y-14">
      <div className="space-y-10">
        <FigureRowSkeleton count={4} large />
        <FigureRowSkeleton count={5} />
      </div>
      <div className="grid gap-x-12 gap-y-14 md:grid-cols-2">
        <div className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <TableSkeleton columns={1} rows={8} header={false} avatar={false} dense />
        </div>
        <div className="space-y-14">
          {['phone', 'agents'].map((list) => (
            <div key={list} className="space-y-3">
              <Skeleton className="h-5 w-32" />
              <TableSkeleton columns={1} rows={4} header={false} avatar={false} dense />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-3">
        <Skeleton className="h-5 w-32" />
        <TableSkeleton columns={5} rows={4} avatar={false} dense />
      </div>
    </ScreenSkeleton>
  );
}

/** The wallboard (`/welddesk/reports/wallboard`): the toolbar (team, live status, full screen), then the body in the dashboard column. */
export function DeskWallboardSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full flex-col overflow-hidden bg-background">
      <ToolbarSkeleton filters={0} search={false} create={false} actions={2} leading={<Skeleton className="h-8 w-28" />} />
      <div className="flex-1 overflow-hidden">
        <div className="@container">
          <div className="mx-auto w-full max-w-7xl px-3 pb-6 pt-3 md:px-4 @7xl:pt-16">
            <WallboardBodySkeleton />
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A custom report (`/welddesk/reports/custom/$id`): a p-8 page with the title row, then a grid of chart cards. */
export function DeskCustomReportSkeleton() {
  return (
    <ScreenSkeleton className="min-h-full bg-background">
      <div className="space-y-6 p-8">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-4 w-72" />
          </div>
          <div className="flex items-center gap-2">
            <Skeleton className="h-9 w-24" />
            <Skeleton className="h-9 w-24" />
          </div>
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <SectionCardSkeleton description={false}>
            <ChartSkeleton variant="bars" />
          </SectionCardSkeleton>
          <SectionCardSkeleton description={false}>
            <ChartSkeleton variant="donut" />
          </SectionCardSkeleton>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The chart builder (`/welddesk/reports/custom/builder`): a full-height canvas with a preview, beside the settings panel. */
export function DeskReportBuilderSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full overflow-hidden bg-muted/30">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-[53px] shrink-0 items-center gap-2 border-b bg-background px-4">
          <Skeleton className="h-9 w-32" />
        </div>
        <div className="flex flex-1 items-center justify-center p-8">
          <Skeleton className="h-80 w-full max-w-3xl rounded-lg" />
        </div>
      </div>
      <div className="hidden w-[360px] shrink-0 space-y-5 border-l bg-background p-4 md:block">
        <Skeleton className="h-5 w-32" />
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="space-y-2">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}
