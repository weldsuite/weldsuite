import {
  ChartSkeleton,
  DetailHeaderSkeleton,
  FieldGridSkeleton,
  GanttSkeleton,
  KanbanSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  NavListSkeleton,
  PageHeaderSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SettingsSectionSkeleton,
  SkeletonText,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { MatchedScreenSkeleton } from '@/components/route-pending-skeleton';
import { FlowChartCardSkeleton, FlowFlush } from '../../skeletons';

/*
 * The project's screens. The project layout draws the title and the tab bar and
 * the project page fills the area under them (edge to edge, 16px below the
 * tabs), so every skeleton here covers only that area. The sections with
 * sub-pages (Finance, Gantt, RAID, ...) are in `sections-skeletons.tsx`.
 * Route-tree code: skeleton imports only.
 */

/**
 * The project layout (`/weldflow/project/$projectId`): the title, the tab bar
 * and, under them, the skeleton of the screen being opened.
 */
export function FlowProjectLayoutSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton>
        <div className="shrink-0 px-3 pt-[6px] md:px-4">
          <div className="-mt-2 mb-3 flex items-center">
            <Skeleton className="h-7 w-48 md:h-8" />
          </div>
        </div>
        <TabsSkeleton count={7} className="px-3 md:px-4" />
        <div className="flex min-h-0 flex-1 flex-col pt-4">
          <MatchedScreenSkeleton />
        </div>
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** Task list, list view, sheets, documents, files and whiteboards of a project: a list toolbar and the rows. */
export function FlowProjectListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} />
      <TableSkeleton columns={5} checkbox avatar={false} />
    </ScreenSkeleton>
  );
}

/** Pipeline and a sprint's board (`.../pipeline`, `.../sprints/$sprintId`): the toolbar and the stage columns. */
export function FlowProjectBoardSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <KanbanSkeleton columns={4} cards={4} />
    </ScreenSkeleton>
  );
}

/** Backlog (`.../tasks/backlog`): the toolbar and the sprint and backlog sections. */
export function FlowProjectBacklogSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} leading={<Skeleton className="h-8 w-32" />} />
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden px-3 pt-4 md:px-4">
        <div className="overflow-hidden rounded-lg border">
          <Skeleton className="h-10 rounded-none" />
          <ListSkeleton rows={4} lines={1} className="flex-none" />
        </div>
        <div className="overflow-hidden rounded-lg border">
          <Skeleton className="h-10 rounded-none" />
          <ListSkeleton rows={4} lines={1} className="flex-none" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** Gantt baseline chart (`.../gantt`) and the project workload: the toolbar and the timeline. */
export function FlowProjectGanttSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <GanttSkeleton rows={10} />
    </ScreenSkeleton>
  );
}

/** Timesheet (`.../timesheet`): a 53px bar with the audience and week controls, then the time grid. */
export function FlowProjectTimesheetSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} actions={1} />
      <TableSkeleton columns={7} avatar={false} rows={8} />
    </ScreenSkeleton>
  );
}

/** Members (`.../members`): a filter row, then the member rows in a 3xl column. */
export function FlowProjectMembersSkeleton() {
  return (
    <ScreenSkeleton className="max-w-3xl">
      <div className="mb-4 flex items-center justify-end gap-2">
        <Skeleton className="h-8 w-24" />
        <div className="flex-1" />
        <Skeleton className="size-8" />
        <Skeleton className="h-8 w-28" />
      </div>
      <div className="overflow-hidden rounded-lg border">
        <TableSkeleton columns={2} rows={6} />
      </div>
    </ScreenSkeleton>
  );
}

/** One member (`.../members/$memberId`): a record header, then the member's details. */
export function FlowProjectMemberSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-3 md:p-4">
      <DetailHeaderSkeleton back leading="avatar" badges={1} actions={1} />
      <SectionCardSkeleton>
        <FieldGridSkeleton rows={6} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Project settings (`.../settings`): the section list on the left, the section's form on the right. */
export function FlowProjectSettingsSkeleton() {
  return (
    <ScreenSkeleton className="items-center">
      <div className="flex w-full max-w-[1150px]">
        <div className="hidden w-60 shrink-0 border-r border-border pb-6 pt-8 md:flex md:flex-col md:pl-8">
          <Skeleton className="mb-4 h-3 w-20" />
          <NavListSkeleton items={7} heading={false} className="p-0 pr-3" />
        </div>
        <div className="min-w-0 flex-1 space-y-6 px-4 pb-6 pt-8 md:px-8">
          <SettingsSectionSkeleton rows={3} />
          <SettingsSectionSkeleton rows={3} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** Messages (`.../messages`): the chat header card, then the message rows. */
export function FlowProjectMessagesSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 px-3 md:px-4">
      <div className="flex items-center justify-between rounded-xl border bg-card p-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-5" />
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-20" />
          </div>
        </div>
        <Skeleton className="hidden h-8 w-48 md:block" />
      </div>
      <div className="flex-1 overflow-hidden rounded-xl border bg-card">
        <ListSkeleton rows={6} lines={2} />
      </div>
    </ScreenSkeleton>
  );
}

/** Goals (`.../goals`): the canvas, with the mission block in the middle and goal blocks around it. */
export function FlowProjectGoalsSkeleton() {
  return (
    <ScreenSkeleton className="items-center gap-10 p-8">
      <Skeleton className="h-40 w-80 max-w-full rounded-xl" />
      <div className="flex w-full max-w-4xl justify-center gap-6">
        <Skeleton className="h-32 w-60 rounded-xl" />
        <Skeleton className="hidden h-32 w-60 rounded-xl md:block" />
        <Skeleton className="hidden h-32 w-60 rounded-xl lg:block" />
      </div>
    </ScreenSkeleton>
  );
}

/** A project report (`.../analytics/$id`): a centred column with the title row and a grid of charts. */
export function FlowProjectReportSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-7xl gap-6 overflow-hidden px-3 py-6 md:px-4">
      <PageHeaderSkeleton description={false} actions={2} />
      <div className="grid gap-4 md:grid-cols-2">
        <FlowChartCardSkeleton />
        <FlowChartCardSkeleton variant="donut" />
      </div>
    </ScreenSkeleton>
  );
}

/** The report builder of a project (`.../analytics/builder`): the preview and the settings column. */
export function FlowProjectBuilderSkeleton() {
  return (
    <ScreenSkeleton className="flex-row">
      <div className="min-w-0 flex-1 p-8">
        <ChartSkeleton variant="bars" height={320} />
      </div>
      <div className="hidden w-[360px] shrink-0 flex-col gap-5 border-l border-border/50 p-5 md:flex">
        <Skeleton className="h-5 w-32" />
        {['a', 'b', 'c', 'd'].map((field) => (
          <div key={field} className="space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Sprint analytics' content (`.../analytics/sprints`), under its toolbar: KPI tiles and the velocity chart. */
export function FlowProjectSprintAnalyticsBodySkeleton() {
  return (
    <ScreenSkeleton className="gap-4 px-3 md:px-4">
      <KpiGridSkeleton count={4} />
      <SectionCardSkeleton>
        <ChartSkeleton variant="bars" height={200} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** The flow report's content (`.../analytics/flow`), under its toolbar: KPI tiles and the two charts. */
export function FlowProjectFlowReportBodySkeleton() {
  return (
    <ScreenSkeleton className="gap-4">
      <KpiGridSkeleton count={4} />
      <SectionCardSkeleton>
        <ChartSkeleton variant="block" height={256} />
      </SectionCardSkeleton>
      <SectionCardSkeleton>
        <ChartSkeleton variant="block" height={288} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** The flow report (`.../analytics/flow`): the toolbar, then its content. */
export function FlowProjectFlowReportSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} create={false} search={false} />
      <div className="px-3 pt-4 md:px-4">
        <FlowProjectFlowReportBodySkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** Sprint analytics (`.../analytics/sprints`): the toolbar, then its content. */
export function FlowProjectSprintAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} create={false} search={false} />
      <div className="pt-4">
        <FlowProjectSprintAnalyticsBodySkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** Releases (`.../tasks/releases`): the toolbar and the list. */
export function FlowProjectReleasesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={0} leading={<Skeleton className="h-8 w-52" />} />
      <TableSkeleton columns={5} avatar={false} rows={6} />
    </ScreenSkeleton>
  );
}

/** A release (`.../tasks/releases/$releaseId`): a record header with back, progress tiles and its items. */
export function FlowProjectReleaseSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-3 md:p-4">
      <DetailHeaderSkeleton back badges={1} actions={2} />
      <KpiGridSkeleton count={3} className="lg:grid-cols-3" />
      <SectionCardSkeleton lines={5} />
    </ScreenSkeleton>
  );
}

/** An epic (`.../epics/$epicId`): a record header with back, progress tiles and its linked items. */
export function FlowProjectEpicSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-3 md:p-4">
      <DetailHeaderSkeleton back leading="icon" badges={1} actions={1} />
      <KpiGridSkeleton count={3} className="lg:grid-cols-3" />
      <SectionCardSkeleton lines={4} />
    </ScreenSkeleton>
  );
}

/** A document (`.../documents/$fileId`): the title bar, then the page. */
export function FlowProjectDocumentSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center gap-3 border-b border-border px-3 md:px-4">
        <Skeleton className="size-8" />
        <Skeleton className="h-5 w-48" />
      </div>
      <div className="flex min-h-0 flex-1 justify-center overflow-hidden bg-muted/30 p-6">
        <div className="h-full w-full max-w-3xl space-y-4 rounded-sm bg-background p-10">
          <Skeleton className="h-7 w-2/3" />
          <SkeletonText lines={6} />
          <SkeletonText lines={4} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** A sheet of a project (`.../table/$fileId`): the formula bar and the grid. */
export function FlowProjectSheetSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={4} create={false} />
      <TableSkeleton columns={8} avatar={false} rows={14} dense />
    </ScreenSkeleton>
  );
}

/** A whiteboard of a project (`.../whiteboard/$whiteboardId`): the board bar and the empty canvas. */
export function FlowProjectCanvasSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex h-[53px] shrink-0 items-center gap-3 border-b border-border px-3 md:px-4">
        <Skeleton className="size-8" />
        <Skeleton className="h-5 w-40" />
      </div>
      <Skeleton className="m-4 flex-1 rounded-lg" />
    </ScreenSkeleton>
  );
}
