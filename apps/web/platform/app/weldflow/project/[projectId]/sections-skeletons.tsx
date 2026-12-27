import type { ReactNode } from 'react';
import {
  ChartSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SkeletonText,
  TableSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { MatchedScreenSkeleton } from '@/components/route-pending-skeleton';

/*
 * The project tabs that hold sub-pages (Finance, Gantt, Governance, Scope, RAID)
 * and a sprint. Each tab's layout draws a 53px bar with the sub-page switch
 * (`ProjectSubNavLayout`); its `*LayoutSkeleton` draws that bar around the
 * opened sub-page's skeleton, and the sub-page skeletons cover only what is
 * under the bar. Route-tree code: skeleton imports only.
 */

/** The bar every sub-page tab shares: the segmented switch on the left, search and the create button on the right. */
function SubNavBar({ pills = 3, create = true }: Readonly<{ pills?: number; create?: boolean }>) {
  return (
    <ToolbarSkeleton
      filters={0}
      create={create}
      leading={
        <div className="flex">
          {Array.from({ length: pills }, (_, index) => `pill-${index}`).map((pill) => (
            <Skeleton key={pill} className="-ml-px h-8 w-20 rounded-none first:ml-0 first:rounded-l-md last:rounded-r-md" />
          ))}
        </div>
      }
    />
  );
}

/** A sub-page tab: the bar, then the opened sub-page; `padded` is the layout's own content padding. */
function SubNavSection({
  pills,
  padded = false,
  children,
}: Readonly<{ pills?: number; padded?: boolean; children?: ReactNode }>) {
  return (
    <ScreenSkeleton>
      <SubNavBar pills={pills} />
      <div className={padded ? 'flex min-h-0 flex-1 flex-col px-3 pt-4 md:px-4' : 'flex min-h-0 flex-1 flex-col'}>
        {children ?? <MatchedScreenSkeleton />}
      </div>
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Layouts (route `pendingComponent`s)
// ---------------------------------------------------------------------------

/** The Finance tab (`.../finance`): the sub-page bar around the opened Finance screen. */
export function FlowFinanceLayoutSkeleton() {
  return <SubNavSection pills={4} padded />;
}

/** The Gantt tab (`.../gantt`): the sub-page bar around the opened Gantt screen. */
export function FlowGanttLayoutSkeleton() {
  return <SubNavSection pills={3} />;
}

/** The Governance tab (`.../governance`): the sub-page bar around the opened Governance screen. */
export function FlowGovernanceLayoutSkeleton() {
  return <SubNavSection pills={4} />;
}

/** The Scope tab (`.../scope`): the sub-page bar around the opened Scope screen. */
export function FlowScopeLayoutSkeleton() {
  return <SubNavSection pills={2} padded />;
}

/** The RAID tab (`.../raid`): the register bar with the sub-page switch around the opened register. */
export function FlowRaidLayoutSkeleton() {
  return <SubNavSection pills={4} />;
}

/** One sprint (`.../sprints/$sprintId`): its header, then the Board / Report / Retro bar around the opened view. Also what the sprint layout shows while the sprint loads. */
export function FlowSprintLayoutSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex shrink-0 items-start gap-4 border-b border-border px-3 py-3 md:px-4">
        <Skeleton className="size-8 shrink-0" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-center gap-3">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-5 w-16 rounded-full" />
          </div>
          <Skeleton className="h-4 w-56 max-w-full" />
        </div>
        <Skeleton className="h-8 w-28 shrink-0" />
      </div>
      <SubNavSection pills={3} />
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Finance
// ---------------------------------------------------------------------------

/** Finance, Overview (`.../finance`): the S-curve, then the cost by deliverable. */
export function FlowFinanceOverviewSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <SectionCardSkeleton description>
        <ChartSkeleton variant="block" height={260} />
      </SectionCardSkeleton>
      <div className="overflow-hidden rounded-lg border">
        <TableSkeleton columns={3} rows={5} avatar={false} />
      </div>
    </ScreenSkeleton>
  );
}

/** Finance, Costs (`.../finance/costs`): the cost register, edge to edge under the bar. */
export function FlowFinanceCostsSkeleton() {
  return (
    <ScreenSkeleton>
      <TableSkeleton columns={4} avatar={false} />
    </ScreenSkeleton>
  );
}

/** Finance, Forecast (`.../finance/forecast`): the title, three figures, then the forecast and the history. */
export function FlowFinanceForecastSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <div className="space-y-1.5">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <KpiGridSkeleton count={3} className="lg:grid-cols-3" />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <SectionCardSkeleton lines={4} />
        <SectionCardSkeleton lines={4} />
      </div>
    </ScreenSkeleton>
  );
}

/** Finance, Invoicing (`.../finance/invoicing`): the title with its button, then the invoiced, draft and unbilled tiles. */
export function FlowFinanceInvoicingSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1.5">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-4 w-72 max-w-full" />
        </div>
        <Skeleton className="h-9 w-36" />
      </div>
      <KpiGridSkeleton count={4} />
      <Skeleton className="h-64 rounded-lg" />
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Gantt
// ---------------------------------------------------------------------------

/** Gantt, Dependencies (`.../gantt/dependencies`): four figures and the dependency chart. */
export function FlowGanttDependenciesSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <KpiGridSkeleton count={4} />
      <Skeleton className="h-80 rounded-lg" />
    </ScreenSkeleton>
  );
}

/** Gantt, Phases and gates (`.../gantt/phases`): the lifecycle, then the next gate beside its approvers. */
export function FlowGanttPhasesSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <Skeleton className="h-36 rounded-lg" />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-96 rounded-lg" />
        <Skeleton className="h-56 rounded-lg" />
      </div>
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Governance
// ---------------------------------------------------------------------------

/** Governance, Status (`.../governance`): the report list on the left, the open report on the right. */
export function FlowGovernanceStatusSkeleton() {
  return (
    <ScreenSkeleton className="@container flex-row">
      <aside className="hidden w-[18rem] shrink-0 border-r border-border md:block">
        <ListSkeleton rows={6} lines={2} />
      </aside>
      <main className="min-w-0 flex-1 space-y-4 p-4">
        <Skeleton className="h-7 w-56" />
        <SkeletonText lines={5} />
        <Skeleton className="h-40 rounded-lg" />
      </main>
    </ScreenSkeleton>
  );
}

/** Governance, Decisions and Change requests (`.../governance/decisions`, `.../changes`): the list under the bar. */
export function FlowGovernanceListSkeleton() {
  return (
    <ScreenSkeleton>
      <TableSkeleton columns={4} rows={8} />
    </ScreenSkeleton>
  );
}

/** Governance, Stakeholders (`.../governance/stakeholders`): the power grid beside the register. */
export function FlowGovernanceStakeholdersSkeleton() {
  return (
    <ScreenSkeleton className="@container flex-row">
      <div className="hidden w-[31rem] shrink-0 border-r border-border p-4 @5xl:block">
        <Skeleton className="aspect-square w-full max-w-[31rem] rounded-lg" />
      </div>
      <div className="min-w-0 flex-1">
        <TableSkeleton columns={3} rows={8} />
      </div>
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

/** Scope (`.../scope`): the scope statement beside the baseline, then the deliverables. */
export function FlowScopeSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <div className="flex flex-wrap items-stretch gap-4">
        <SectionCardSkeleton action lines={4} className="min-w-0 flex-[999_1_32rem]" />
        <SectionCardSkeleton lines={3} className="min-w-0 flex-[1_1_18rem]" />
      </div>
      <div className="overflow-hidden rounded-lg border">
        <TableSkeleton columns={3} rows={4} avatar={false} />
      </div>
    </ScreenSkeleton>
  );
}

/** Scope, Business value (`.../scope/value`): the intro with its button, then the benefits. */
export function FlowScopeValueSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <div className="flex items-center justify-between gap-2.5">
        <Skeleton className="h-4 w-96 max-w-full" />
        <Skeleton className="h-9 w-32 shrink-0" />
      </div>
      <div className="overflow-hidden rounded-lg border">
        <TableSkeleton columns={3} rows={5} avatar={false} />
      </div>
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// RAID
// ---------------------------------------------------------------------------

/** RAID registers (assumptions, issues, dependencies): the register table with the page's own padding. */
export function FlowRaidRegisterSkeleton() {
  return (
    <ScreenSkeleton className="p-3 md:p-4">
      <div className="overflow-hidden rounded-lg border">
        <TableSkeleton columns={4} rows={5} avatar={false} />
      </div>
    </ScreenSkeleton>
  );
}

/** RAID, Risks (`.../raid`): the 5 x 5 matrix beside the risk register (the matrix stacks above it on a narrow page). */
export function FlowRaidRisksSkeleton() {
  return (
    <ScreenSkeleton className="@container flex-row">
      <div className="hidden w-[31rem] shrink-0 border-r border-border p-4 @5xl:block">
        <Skeleton className="aspect-square w-full rounded-lg" />
      </div>
      <div className="min-w-0 flex-1 p-3 md:p-4">
        <div className="overflow-hidden rounded-lg border">
          <TableSkeleton columns={4} rows={5} avatar={false} />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

// ---------------------------------------------------------------------------
// Close, sprint views
// ---------------------------------------------------------------------------

/** Close project (`.../close`): the progress banner, the checklist beside the benefits, then the lessons learned. */
export function FlowCloseSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-[90rem] gap-4 overflow-visible px-3 md:px-4">
      <Skeleton className="h-16 rounded-lg" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-96 rounded-xl" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-56 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </ScreenSkeleton>
  );
}

/** Sprint, Report (`.../sprints/$sprintId/report`): the note, the burndown, then the numbers and the items. */
export function FlowSprintReportSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <Skeleton className="h-4 w-80 max-w-full" />
      <SectionCardSkeleton description>
        <ChartSkeleton variant="block" height={220} />
      </SectionCardSkeleton>
      <KpiGridSkeleton count={4} />
    </ScreenSkeleton>
  );
}

/** Sprint, Retro (`.../sprints/$sprintId/retro`): the title, then the four retrospective columns. */
export function FlowSprintRetroSkeleton() {
  return (
    <ScreenSkeleton className="gap-4 overflow-visible">
      <div className="space-y-1.5">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {['went-well', 'to-improve', 'ideas', 'actions'].map((column) => (
          <Skeleton key={column} className="h-48 rounded-lg" />
        ))}
      </div>
    </ScreenSkeleton>
  );
}
