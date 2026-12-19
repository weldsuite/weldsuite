import type { ReactNode } from 'react';
import {
  ChartSkeleton,
  GanttSkeleton,
  PageHeaderSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SplitViewSkeleton,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { RoutePendingSkeleton } from '@/components/route-pending-skeleton';

/*
 * WeldFlow's screen skeletons for the screens outside a project: each is its
 * route's `pendingComponent` and what the page shows until its first data
 * arrives. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`). The project's own screens are in
 * `project/[projectId]/skeletons.tsx`.
 */

/**
 * The module content row pads its pages by 12px (16px from `md`); most WeldFlow
 * pages pull their toolbar back to the edge with this same negative margin, so
 * the skeleton does too. It sits outside `ScreenSkeleton`, whose root clips.
 */
export function FlowFlush({ children }: Readonly<{ children: ReactNode }>) {
  return <div className="-mx-3 -mt-3 flex min-h-0 flex-1 flex-col md:-mx-4 md:-mt-4">{children}</div>;
}

/**
 * The module's loading state (`/weldflow` while its code loads, and the layout
 * while it checks access): the module header, then the opened screen's
 * skeleton in the module's padded content row, so `FlowFlush` lands on the edge.
 */
export function FlowModuleSkeleton() {
  return <RoutePendingSkeleton contentClassName="px-3 pt-3 md:px-4 md:pt-4" />;
}

/** My tasks (`/weldflow`, `/weldflow/my-tasks`, `/weldflow/task/$taskId`): the task list's toolbar with the list/board toggle, then task rows. */
export function FlowMyTasksSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton>
        <ToolbarSkeleton filters={3} actions={1} />
        <TableSkeleton columns={5} checkbox avatar={false} />
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** All projects (`/weldflow/projects`): the project list. */
export function FlowProjectsSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton>
        <ToolbarSkeleton filters={3} />
        <TableSkeleton columns={5} />
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** Intake requests and My reviews (`/weldflow/intake`, `/weldflow/reviews`): a list beside the reading pane. */
export function FlowInboxSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton className="bg-white dark:bg-background">
        <SplitViewSkeleton />
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** The portfolio roadmap (`/weldflow/intake/roadmap`): a 53px bar with the page switch and the legend, then the quarter chart. */
export function FlowRoadmapSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton className="bg-white dark:bg-background">
        <div className="flex h-[53px] shrink-0 items-center justify-between gap-4 border-b border-border px-4">
          <Skeleton className="h-8 w-28" />
          <div className="hidden items-center gap-4 md:flex">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-5 w-24" />
          </div>
        </div>
        <Skeleton className="m-4 h-56 rounded-lg" />
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** Report lists (`/weldflow/analytics`, a project's Analytics tab): the report list. */
export function FlowAnalyticsListSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton>
        <ToolbarSkeleton filters={1} />
        <TableSkeleton columns={3} avatar={false} />
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** One report (`/weldflow/analytics/$id`): a 53px bar with back, title and buttons, then a two-column grid of charts. */
export function FlowAnalyticsReportSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton>
        <div className="flex h-[53px] shrink-0 items-center justify-between gap-4 border-b border-border px-3 md:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <Skeleton className="size-8 shrink-0" />
            <Skeleton className="h-4 w-40" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-28" />
          </div>
        </div>
        <div className="mx-auto w-full max-w-7xl px-3 py-6 md:px-4">
          <div className="grid gap-4 md:grid-cols-2">
            <FlowChartCardSkeleton />
            <FlowChartCardSkeleton variant="donut" />
          </div>
        </div>
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** A chart card: a title, then the plot. Shared by the report screens. */
export function FlowChartCardSkeleton({ variant = 'bars' }: Readonly<{ variant?: 'bars' | 'block' | 'donut' }>) {
  return (
    <SectionCardSkeleton>
      <ChartSkeleton variant={variant} height={300} />
    </SectionCardSkeleton>
  );
}

/** The report builder (`/weldflow/analytics/builder`): the chart preview, with the settings column on the right. */
export function FlowAnalyticsBuilderSkeleton() {
  return (
    <ScreenSkeleton className="flex-row overflow-hidden bg-gray-50/50 dark:bg-background/50">
      <div className="relative flex min-w-0 flex-1 items-center justify-center p-8">
        <Skeleton className="absolute left-6 top-6 h-9 w-36" />
        <Skeleton className="absolute right-6 top-6 h-8 w-20" />
        <div className="w-full max-w-3xl">
          <ChartSkeleton variant="bars" height={320} />
        </div>
      </div>
      <div className="hidden w-[360px] shrink-0 flex-col gap-5 border-l border-border/50 bg-white p-5 dark:bg-background md:flex">
        <Skeleton className="h-5 w-32" />
        {['a', 'b', 'c', 'd', 'e'].map((field) => (
          <div key={field} className="space-y-1.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-9 w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Workload (`/weldflow/workload`): a 53px bar with the Timeline/Capacity switch, then the timeline. */
export function FlowWorkloadSkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton>
        <ToolbarSkeleton filters={2} leading={<Skeleton className="h-8 w-40" />} create={false} />
        <GanttSkeleton rows={10} />
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** Capacity (`/weldflow/workload/capacity`): the toolbar with skill pills, then the heatmap. */
export function FlowCapacitySkeleton() {
  return (
    <FlowFlush>
      <ScreenSkeleton>
        <ToolbarSkeleton filters={3} leading={<Skeleton className="h-8 w-40" />} />
        <Skeleton className="m-4 h-72 rounded-lg" />
      </ScreenSkeleton>
    </FlowFlush>
  );
}

/** Files (`/weldflow/files`): a title row, then the "pick a project" panel. */
export function FlowFilesSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-[1600px] space-y-8 p-8">
      <PageHeaderSkeleton actions={0} />
      <div className="flex flex-col items-center gap-3 py-16">
        <Skeleton className="size-24 rounded-full" />
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-72 max-w-full" />
        <Skeleton className="mt-3 h-9 w-36" />
      </div>
    </ScreenSkeleton>
  );
}

/** All whiteboards (`/weldflow/whiteboard`): a title, then a bordered list of boards. */
export function FlowWhiteboardsSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-4xl p-4">
      <Skeleton className="mb-3 h-7 w-40" />
      <div className="overflow-hidden rounded-md border">
        <TableSkeleton columns={1} rows={6} header={false} avatar={false} />
      </div>
    </ScreenSkeleton>
  );
}
