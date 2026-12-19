import {
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  KpiGridSkeleton,
  ListSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  TabsSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldMerge's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** A page title (`text-lg`) with its muted description line. */
function MergeTitleSkeleton({ description = true }: Readonly<{ description?: boolean }>) {
  return (
    <div className="space-y-1.5">
      <Skeleton className="h-6 w-40" />
      {description && <Skeleton className="h-4 w-64 max-w-full" />}
    </div>
  );
}

/** The bar of selects and a search box under a list's title (`FilterSelect` / `SearchInput`). */
function MergeFilterRowSkeleton({ filters = 2 }: Readonly<{ filters?: number }>) {
  return (
    <div className="flex flex-wrap items-center gap-2 pb-2">
      <Skeleton className="h-9 w-full sm:w-56" />
      {Array.from({ length: filters }, (_, i) => (
        <Skeleton key={`filter-${i}`} className="hidden h-9 w-32 sm:block" />
      ))}
    </div>
  );
}

/** Inbox (`/weldmerge`): the title bar with its view select and mark-all button, then the notification rows. */
export function MergeInboxSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
        <MergeTitleSkeleton />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-[8.5rem]" />
          <Skeleton className="h-8 w-32" />
        </div>
      </div>
      <ListSkeleton rows={9} avatar lines={2} />
    </ScreenSkeleton>
  );
}

/** Cycle cards, as the cycles page shows them under its title bar (also while only its cycles load). */
export function MergeCycleCardsSkeleton() {
  return (
    <ScreenSkeleton className="grid gap-4 overflow-hidden md:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: 6 }, (_, i) => (
        <SectionCardSkeleton key={`cycle-${i}`} action lines={2} />
      ))}
    </ScreenSkeleton>
  );
}

/** Cycles (`/weldmerge/cycles`): the title bar with the team select and the new-cycle button, then the cycle cards. */
export function MergeCyclesSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <MergeTitleSkeleton />
          <Skeleton className="h-9 w-36" />
        </div>
        <Skeleton className="h-8 w-28" />
      </div>
      <div className="p-4">
        <MergeCycleCardsSkeleton />
      </div>
    </ScreenSkeleton>
  );
}

/** Issues (`/weldmerge/issues`): the title bar with the team select, view toggle and filters, then the issue rows. */
export function MergeIssuesSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="mr-2 h-6 w-20" />
          <Skeleton className="h-9 w-36" />
          <Skeleton className="h-8 w-20" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 w-48" />
          <Skeleton className="h-8 w-28" />
        </div>
      </div>
      <TableSkeleton columns={3} rows={10} dense />
    </ScreenSkeleton>
  );
}

/** Pull requests (`/weldmerge/pull-requests`): title, view tabs, the search and filters, then the pull request rows. */
export function MergePullRequestsSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="space-y-3 px-4 pt-3">
        <MergeTitleSkeleton />
        <TabsSkeleton count={4} />
        <MergeFilterRowSkeleton filters={2} />
      </div>
      <TableSkeleton columns={3} rows={10} />
    </ScreenSkeleton>
  );
}

/** Releases (`/weldmerge/releases`): title with the new-release button, status tabs, then the release rows. */
export function MergeReleasesSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="space-y-3 px-4 pt-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <MergeTitleSkeleton />
          <Skeleton className="h-9 w-32" />
        </div>
        <TabsSkeleton count={3} />
      </div>
      <TableSkeleton columns={3} rows={8} />
    </ScreenSkeleton>
  );
}

/** A release or an issue (`/weldmerge/releases/$releaseId`, `/weldmerge/issues/$issueKey`): the record header, then a main column and a `22rem` side column. */
export function MergeRecordSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back leading="icon" actions={2} />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-6">
            <SectionCardSkeleton lines={4} />
            <SectionCardSkeleton lines={3} />
          </div>
          <div className="hidden space-y-6 lg:block">
            <SectionCardSkeleton lines={3} />
            <SectionCardSkeleton lines={2} />
          </div>
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Security overview (`/weldmerge/security`): title, five count tiles, then the repositories table and a side card. */
export function MergeSecurityOverviewSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-6">
        <MergeTitleSkeleton />
        <KpiGridSkeleton count={5} className="lg:grid-cols-5" />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <SectionCardSkeleton description contentClassName="px-0 pb-0">
            <TableSkeleton columns={4} rows={5} avatar={false} />
          </SectionCardSkeleton>
          <SectionCardSkeleton lines={4} className="hidden lg:block" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}

/** The rows under a list page's title and filters, for the page's own first load (issues, pull requests, findings, dependencies). */
export function MergeRowsSkeleton({ columns = 3, dense = false, avatar = true }: Readonly<{ columns?: number; dense?: boolean; avatar?: boolean }>) {
  return (
    <ScreenSkeleton>
      <TableSkeleton columns={columns} rows={10} dense={dense} avatar={avatar} />
    </ScreenSkeleton>
  );
}

/** Findings (`/weldmerge/security/findings`): title, the search and four filters, then the finding rows. */
export function MergeFindingsSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="space-y-3 px-4 pt-3">
        <MergeTitleSkeleton />
        <MergeFilterRowSkeleton filters={4} />
      </div>
      <TableSkeleton columns={4} rows={10} dense avatar={false} />
    </ScreenSkeleton>
  );
}

/** A finding (`/weldmerge/security/findings/$findingId`): the record header, then a main column and a side column. */
export function MergeFindingSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton back leading="icon" badges={2} actions={1} />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-6">
            <SectionCardSkeleton lines={4} />
            <SectionCardSkeleton lines={5} />
          </div>
          <div className="min-w-0 space-y-6">
            <SectionCardSkeleton lines={4} />
          </div>
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A repository's dependencies (`/weldmerge/security/repositories/$repositoryId`): back header, search and filters, then the dependency rows. */
export function MergeDependenciesSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="space-y-3 px-4 pt-3">
        <DetailHeaderSkeleton back leading="none" badges={0} actions={1} />
        <MergeFilterRowSkeleton filters={2} />
      </div>
      <TableSkeleton columns={3} rows={10} dense avatar={false} />
    </ScreenSkeleton>
  );
}
