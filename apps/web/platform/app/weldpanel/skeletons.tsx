import {
  ChartSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  FormSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TabsSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldPanel's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** A WeldPanel record list (alerts, cohorts, dashboards, groups, lexicon, reports, users, …): the list's toolbar, then its rows. */
export function PanelListSkeleton({ columns = 4, filters = 2 }: Readonly<{ columns?: number; filters?: number }>) {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={filters} />
      <TableSkeleton columns={columns} />
    </ScreenSkeleton>
  );
}

/** Recordings (`/weldpanel/recordings`): the session list with its filters, sort and summarise button. */
export function PanelRecordingsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={4} actions={1} />
      <TableSkeleton columns={5} />
    </ScreenSkeleton>
  );
}

/** Events (`/weldpanel/events`): the period, event and filter pickers, then the event list. */
export function PanelEventsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} actions={1} create={false} />
      <TableSkeleton columns={5} />
    </ScreenSkeleton>
  );
}

/** Bots (`/weldpanel/bots`): the period and reason pickers, then the visits. */
export function PanelBotsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={0} create={false} />
      <TableSkeleton columns={6} />
    </ScreenSkeleton>
  );
}

/** Data management (`/weldpanel/data`): the four kinds of definition as rows. */
export function PanelDataSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={0} create={false} />
      <TableSkeleton columns={2} rows={4} />
    </ScreenSkeleton>
  );
}

/** The side column of a report (`ReportLayout`): the 399px setup panel, from `lg` up. */
function ReportSidebarSkeleton() {
  return (
    <div className="hidden w-[399px] shrink-0 flex-col border-l lg:flex">
      <div className="flex h-[53px] shrink-0 items-center border-b px-4">
        <Skeleton className="h-4 w-24" />
      </div>
      <div className="space-y-4 p-4">
        <div className="space-y-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-9 w-full" />
        </div>
        <FormSkeleton fields={3} actions={false} />
      </div>
    </div>
  );
}

/**
 * An analysis page (`ReportLayout`: Insights, Funnels, Flows, Retention, Lifecycle, Stickiness, Signal,
 * Impact, Performance): the toolbar row, the report's chart and table in a padded column, and the setup panel.
 */
export function PanelReportSkeleton({ sidebar = true }: Readonly<{ sidebar?: boolean }>) {
  return (
    <ScreenSkeleton className="flex h-full overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col">
        <ToolbarSkeleton filters={2} search={false} create={false} actions={1} />
        <div className="flex-1 overflow-hidden">
          <div className="container mx-auto grid max-w-[1600px] gap-6 p-6">
            <SectionCardSkeleton description action contentClassName="pt-2">
              <ChartSkeleton variant="block" height={280} />
            </SectionCardSkeleton>
            <SectionCardSkeleton>
              <TableSkeleton columns={3} rows={4} avatar={false} />
            </SectionCardSkeleton>
          </div>
        </div>
      </div>
      {sidebar && <ReportSidebarSkeleton />}
    </ScreenSkeleton>
  );
}

/** Performance, per page (`/weldpanel/performance`): the report layout without the setup panel. */
export function PanelPerformanceSkeleton() {
  return <PanelReportSkeleton sidebar={false} />;
}

/** The Overview and Frustration (`DashboardShell`): the period bar, then the chart, the figures and a grid of top lists. */
export function PanelOverviewSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full flex-col">
      <ToolbarSkeleton filters={3} search={false} create={false} actions={1} />
      <div className="flex-1 overflow-hidden">
        <div className="@container">
          <div className="mx-auto w-full max-w-7xl space-y-14 px-3 pb-6 pt-3 md:px-4 @7xl:pt-16">
            <ChartSkeleton variant="block" height={260} />
            <KpiGridSkeleton count={4} />
            <div className="grid gap-x-12 gap-y-14 pt-10 md:grid-cols-2">
              {['pages', 'sources', 'locations', 'devices'].map((list) => (
                <div key={list} className="space-y-3">
                  <Skeleton className="h-5 w-32" />
                  <TableSkeleton columns={1} rows={6} header={false} avatar={false} dense />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** Live (`/weldpanel/live`): the visitor map, then the sections under it. */
export function PanelLiveSkeleton() {
  return (
    <ScreenSkeleton className="h-full space-y-6 overflow-hidden">
      <Skeleton className="h-80 w-full rounded-none" />
      <div className="space-y-3 px-4">
        <Skeleton className="h-5 w-32" />
        <TableSkeleton columns={3} rows={5} header={false} dense />
      </div>
    </ScreenSkeleton>
  );
}

/** A dashboard (`/weldpanel/dashboards/$dashboardId`): its header, then a grid of report tiles. */
export function PanelDashboardDetailSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back actions={3} badges={0} />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {['a', 'b', 'c', 'd'].map((tile) => (
            <SectionCardSkeleton key={tile}>
              <ChartSkeleton variant="block" height={180} />
            </SectionCardSkeleton>
          ))}
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A session replay or a page group's heatmap (`RecordingLayout`): the title bar, the stage and tabs, and the 400px details column. */
export function PanelRecordingDetailSkeleton() {
  return (
    <ScreenSkeleton className="flex h-full overflow-hidden">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-[53px] shrink-0 items-center gap-2 border-b px-3 py-2">
          <Skeleton className="size-[30px] shrink-0" />
          <Skeleton className="h-5 w-56" />
        </div>
        <div className="min-w-0 flex-1 space-y-4 overflow-hidden p-4">
          <Skeleton className="aspect-video max-h-[420px] w-full" />
          <TabsSkeleton count={4} />
          <Skeleton className="h-24 w-full" />
        </div>
      </div>
      <aside className="hidden w-[400px] shrink-0 flex-col gap-4 border-l p-4 md:flex">
        <Skeleton className="h-5 w-32" />
        <FormSkeleton fields={5} actions={false} />
      </aside>
    </ScreenSkeleton>
  );
}

/** The indent of a metric card at each depth of the tree. */
const TREE_INDENT = ['', 'pl-6', 'pl-12'] as const;

/** A metric tree (`/weldpanel/metric-trees/$treeId`): a centred column with its header and the tree of metric cards. */
export function PanelMetricTreeSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
      <DetailHeaderSkeleton back badges={0} actions={2} />
      <SectionCardSkeleton>
        <div className="space-y-2">
          {[0, 1, 1, 2, 2].map((depth, i) => (
            <div key={`${depth}-${i}`} className={TREE_INDENT[depth]}>
              <Skeleton className="h-16 w-full" />
            </div>
          ))}
        </div>
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** A project (`/weldpanel/projects/$projectId`): a centred column with its name, a tab strip and the active tab's form. */
export function PanelProjectSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-5 w-16 rounded-full" />
          <Skeleton className="h-5 w-16 rounded-full" />
        </div>
        <Skeleton className="h-4 w-40" />
      </div>
      <Skeleton className="h-9 w-80 max-w-full" />
      <SectionCardSkeleton description>
        <FormSkeleton fields={3} actions={false} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}
