import {
  ChartSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { cn } from '@/lib/utils';

/*
 * WeldBooks report screen skeletons: each is its route's `pendingComponent`;
 * `ReportBodySkeleton` is what a report shows under its title and toolbar
 * until the figures arrive. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** The `text-2xl` title of a report page and its one-line subtitle. */
function ReportTitleSkeleton({ subtitle = true }: Readonly<{ subtitle?: boolean }>) {
  return (
    <div className="space-y-1">
      <Skeleton className="h-8 w-56" />
      {subtitle && <Skeleton className="h-5 w-64 max-w-full" />}
    </div>
  );
}

/** `ReportToolbar`: labelled pickers (dates, basis, columns) and the export buttons on the right. */
function ReportToolbarSkeleton({ pickers = 4 }: Readonly<{ pickers?: number }>) {
  return (
    <div className="flex flex-wrap items-end gap-3" aria-hidden="true">
      {Array.from({ length: pickers }, (_, i) => `picker-${i}`).map((key) => (
        <div key={key} className="space-y-1.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-9 w-40" />
        </div>
      ))}
      <div className="ml-auto flex items-center gap-2">
        <Skeleton className="h-9 w-20" />
        <Skeleton className="h-9 w-20" />
      </div>
    </div>
  );
}

/** A statement table: the account column, amount columns, then section headings and lines. */
/** Line label widths, alternating so the rows read as different accounts. */
const LINE_WIDTHS = ['w-40', 'w-48'] as const;

function StatementTableSkeleton({ rows = 12 }: Readonly<{ rows?: number }>) {
  return (
    <div className="overflow-hidden rounded-md border">
      <div className="flex h-10 items-center gap-4 border-b px-4">
        <Skeleton className="h-3 w-24 flex-1" />
        <Skeleton className="h-3 w-20" />
      </div>
      {Array.from({ length: rows }, (_, i) => `row-${i}`).map((key, i) => {
        const heading = i % 5 === 0;
        return (
          <div
            key={key}
            className={cn('flex items-center gap-4 border-b px-4 last:border-b-0', heading ? 'h-8 bg-muted/40' : 'h-11')}
          >
            <Skeleton className={cn('h-4 flex-1 max-w-72', heading ? 'w-32' : LINE_WIDTHS[i % 2])} />
            {!heading && <Skeleton className="h-4 w-20" />}
          </div>
        );
      })}
    </div>
  );
}

/** The body of a report page while its figures load: the statement table (`ReportShell`'s loading state). */
export function ReportBodySkeleton() {
  return (
    <ScreenSkeleton>
      <StatementTableSkeleton />
    </ScreenSkeleton>
  );
}

/** The report index (`/weldbooks/reports`): title, then the grid of report cards. */
export function ReportsIndexSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-6">
      <Skeleton className="h-8 w-40" />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 7 }, (_, i) => `card-${i}`).map((key) => (
          <SectionCardSkeleton key={key} lines={2} />
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Profit and loss, balance sheet, trial balance, general ledger and the tax worksheet: title, toolbar, then the statement. */
export function ReportStatementSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-4 sm:p-6">
      <ReportTitleSkeleton />
      <ReportToolbarSkeleton />
      <StatementTableSkeleton />
    </ScreenSkeleton>
  );
}

/** Aged receivables and payables (`/weldbooks/reports/aged-*`): title, toolbar, the bucket cards, then the table. */
export function ReportAgedSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-4 sm:p-6">
      <ReportTitleSkeleton />
      <ReportToolbarSkeleton pickers={2} />
      <KpiGridSkeleton count={5} className="grid-cols-2 md:grid-cols-5 lg:grid-cols-5" />
      <StatementTableSkeleton rows={8} />
    </ScreenSkeleton>
  );
}

/** Cash flow (`/weldbooks/reports/cash-flow`): title, toolbar, the totals cards, then the chart and table. */
export function ReportCashFlowSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 p-4 sm:p-6">
      <ReportTitleSkeleton />
      <ReportToolbarSkeleton pickers={3} />
      <KpiGridSkeleton count={4} />
      <SectionCardSkeleton>
        <ChartSkeleton variant="bars" height={220} />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}
