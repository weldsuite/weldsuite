'use client';

/**
 * The layout of an app's analytics overview: the same in every app. A title
 * row with the controls (`AnalyticsRangePicker`) and the "as of" stamp, a
 * notice, a row of KPI tiles, the series (charts two by two on a
 * wide page, stacked on a narrow one, by the space the page gets) and the
 * breakdowns in a grid. Each part comes in as a slot, so the page decides what
 * fills them (`KpiRow`, `SectionCard` + chart, `SectionCard` + `RankedBars`).
 * `empty` replaces everything under the title row; `footer` stays under it either
 * way (a quiet link to somewhere else, such as the cross-app dashboard); `AnalyticsOverviewSkeleton`
 * is the loading state with the same shape.
 */

import type { ReactNode } from 'react';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@weldsuite/ui/lib/utils';

export interface AnalyticsOverviewProps {
  title: ReactNode;
  description?: ReactNode;
  /** The range picker, and anything else that steers the numbers. */
  controls?: ReactNode;
  /** The `AsOfStamp`. */
  asOf?: ReactNode;
  /** An `InfoBanner` over the numbers (the plan cut the range). */
  notice?: ReactNode;
  /** A `KpiRow`. */
  kpis?: ReactNode;
  /** The series cards (a `SectionCard` around a chart each). */
  series?: ReactNode;
  /** Breakdown cards (a `SectionCard` around `RankedBars` each). */
  breakdowns?: ReactNode;
  /** In place of everything under the title row: an `EmptyState`, an `ErrorState` or the skeleton. */
  empty?: ReactNode;
  /** Under the content, also when `empty` replaces it: a quiet link or note. */
  footer?: ReactNode;
  className?: string;
}

/** Children of the series row: side by side once the page is wide enough for two charts; an odd last one takes the row. */
const SERIES_GRID = 'grid gap-6 @3xl:grid-cols-2 [&>*:last-child:nth-child(odd)]:col-span-full';
/** Breakdowns: as many columns as fit, two at the least width that fits them. */
const BREAKDOWN_GRID = 'grid gap-6 @2xl:grid-cols-2 @6xl:grid-cols-3';

export function AnalyticsOverview({
  title,
  description,
  controls,
  asOf,
  notice,
  kpis,
  series,
  breakdowns,
  empty,
  footer,
  className,
}: Readonly<AnalyticsOverviewProps>) {
  const actions =
    controls || asOf ? (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {controls}
        {asOf}
      </div>
    ) : undefined;

  return (
    <DashboardPage title={title} description={description} actions={actions} className={className}>
      {empty ?? (
        <div className="@container space-y-6">
          {notice}
          {kpis}
          {series && <div className={SERIES_GRID}>{series}</div>}
          {breakdowns && <div className={BREAKDOWN_GRID}>{breakdowns}</div>}
        </div>
      )}
      {footer}
    </DashboardPage>
  );
}

export interface AnalyticsOverviewSkeletonProps {
  kpiCount?: number;
  seriesCount?: number;
  breakdownCount?: number;
  className?: string;
}

/**
 * The loading shape of the overview: tiles, charts, lists. A `ScreenSkeleton`
 * part: it announces loading once on its own, and stays quiet inside a
 * screen's skeleton that already does.
 */
export function AnalyticsOverviewSkeleton({
  kpiCount = 4,
  seriesCount = 2,
  breakdownCount = 3,
  className,
}: Readonly<AnalyticsOverviewSkeletonProps>) {
  return (
    <ScreenSkeleton inline className={cn('@container space-y-6', className)}>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: kpiCount }, (_, index) => (
          <Skeleton key={index} className="h-28 w-full rounded-xl" />
        ))}
      </div>
      <div className={SERIES_GRID}>
        {Array.from({ length: seriesCount }, (_, index) => (
          <Skeleton key={index} className="h-72 w-full rounded-xl" />
        ))}
      </div>
      <div className={BREAKDOWN_GRID}>
        {Array.from({ length: breakdownCount }, (_, index) => (
          <Skeleton key={index} className="h-56 w-full rounded-xl" />
        ))}
      </div>
    </ScreenSkeleton>
  );
}
