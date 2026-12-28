import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import {
  CalendarSkeleton,
  DashboardPageSkeleton,
  DetailHeaderSkeleton,
  DetailPageSkeleton,
  KpiGridSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldHR's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. They follow `components/page-kit.tsx`:
 * a list is the whole page (its toolbar, then rows), a page in sections is
 * `HrTabsPage` (tabs with `pt-2 pl-4 pr-2`, then the section), a dashboard is
 * `DashboardPage`. Route-tree code: skeleton imports only (see
 * `components/route-pending-skeleton.tsx`).
 */

/** A WeldHR list (employees, announcements, declarations, payroll lists, My HR tasks): the list's toolbar, then its rows. */
export function HrListSkeleton({ columns = 4, filters = 2 }: Readonly<{ columns?: number; filters?: number }>) {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={filters} />
      <TableSkeleton columns={columns} />
    </ScreenSkeleton>
  );
}

/** The tab strip of `HrTabsPage`: lines up with the list's left edge. */
function HrTabStripSkeleton({ tabs }: Readonly<{ tabs: number }>) {
  return <TabsSkeleton count={tabs} className="pl-4 pr-2 pt-2" />;
}

/** A page in tabs whose first section is a full-bleed list (`HrTabsPage`). */
function HrTabbedListSkeleton({ tabs, columns = 5 }: Readonly<{ tabs: number; columns?: number }>) {
  return (
    <ScreenSkeleton className="flex h-full min-h-0 flex-col">
      <HrTabStripSkeleton tabs={tabs} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <ToolbarSkeleton filters={2} />
        <TableSkeleton columns={columns} />
      </div>
    </ScreenSkeleton>
  );
}

/** Absenteeism (`/weldhr/absenteeism`): ongoing and completed sick reports. */
export function HrAbsenteeismSkeleton() {
  return <HrTabbedListSkeleton tabs={2} />;
}

/** Attendance (`/weldhr/attendance`): records, schedule, open shifts, requests, import. */
export function HrAttendanceSkeleton() {
  return <HrTabbedListSkeleton tabs={5} />;
}

/** Leave (`/weldhr/leave`): requests, calendar, balances. */
export function HrLeaveSkeleton() {
  return <HrTabbedListSkeleton tabs={3} />;
}

/** My HR → Expenses (`/weldhr/me/expenses`): declarations and payouts. */
export function HrMeExpensesSkeleton() {
  return <HrTabbedListSkeleton tabs={2} />;
}

/** My HR → Performance (`/weldhr/me/reviews`): evaluations, coaching, KPIs, milestones. */
export function HrMeReviewsSkeleton() {
  return <HrTabbedListSkeleton tabs={4} columns={4} />;
}

/** My HR → Schedule (`/weldhr/me/schedule`): shifts, open shifts, hours. */
export function HrMeScheduleSkeleton() {
  return <HrTabbedListSkeleton tabs={3} columns={4} />;
}

/** My HR → Time off (`/weldhr/me/time-off`): leave, balances, sick reports. */
export function HrMeTimeOffSkeleton() {
  return <HrTabbedListSkeleton tabs={3} columns={4} />;
}

/** The body of a tab inside `TabBody` (`p-6`): a bordered card holding a table (leave balances). */
export function HrTabCardTableSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="overflow-hidden rounded-lg border">
        <TableSkeleton columns={4} rows={6} />
      </div>
    </ScreenSkeleton>
  );
}

/** The body of the leave calendar tab: the month grid. */
export function HrTabCalendarSkeleton() {
  return (
    <ScreenSkeleton>
      <CalendarSkeleton view="month" />
    </ScreenSkeleton>
  );
}

/** The shift roster of the attendance schedule tab: an employee column and one column per day. */
export function HrScheduleRosterSkeleton() {
  return (
    <ScreenSkeleton className="min-h-0 flex-1 overflow-hidden">
      <TableSkeleton columns={7} rows={8} />
    </ScreenSkeleton>
  );
}

/** WeldHR dashboard (`/weldhr`): four tiles, then upcoming starts and who is on leave. */
export function HrDashboardSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={0}>
        <KpiGridSkeleton count={4} />
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCardSkeleton lines={4} />
          <SectionCardSkeleton lines={4} />
        </div>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** My HR overview (`/weldhr/me`): the employee record in full screen, a header with avatar and clock button, icon tabs, then detail rows. */
export function HrMeOverviewSkeleton() {
  return (
    <ScreenSkeleton className="h-full min-h-0 overflow-hidden">
      <div className="flex min-h-[52px] items-center gap-2 px-3 pb-[13px] pt-3 md:px-4">
        <Skeleton className="size-[22px] shrink-0 rounded-full" />
        <Skeleton className="h-5 w-48" />
        <Skeleton className="ml-auto h-8 w-24" />
      </div>
      <TabsSkeleton count={3} className="px-3 md:px-4" />
      <div className="space-y-3 p-4">
        {['clock', 'tasks', 'reviews', 'leave', 'shifts', 'milestones'].map((row) => (
          <div key={row} className="flex items-center gap-3">
            <Skeleton className="size-4 shrink-0" />
            <Skeleton className="h-4 w-32" />
            <Skeleton className="ml-auto h-4 w-20" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** My HR → Payroll (`/weldhr/me/payroll`): a padded page of sections (payslips, statements, payment details). */
export function HrMePayrollSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <div className="space-y-4">
          <SectionCardSkeleton>
            <TableSkeleton columns={3} rows={4} avatar={false} />
          </SectionCardSkeleton>
          <SectionCardSkeleton lines={4} />
        </div>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Payroll home (`/weldhr/payroll`): four tiles, the setup checklist, upcoming periods and due filings, then the recent runs. */
export function HrPayrollHomeSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={0}>
        <KpiGridSkeleton count={4} />
        <SectionCardSkeleton lines={4} />
        <div className="grid gap-4 xl:grid-cols-2">
          <SectionCardSkeleton lines={3} />
          <SectionCardSkeleton lines={3} />
        </div>
        <SectionCardSkeleton>
          <TableSkeleton columns={3} rows={4} avatar={false} header={false} />
        </SectionCardSkeleton>
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}

/** A pay run (`/weldhr/payroll/runs/$runId`): its header with the actions, the totals, then the employees' pay. */
export function HrPayrollRunSkeleton() {
  return (
    <ScreenSkeleton>
      <DetailPageSkeleton>
        <DetailHeaderSkeleton actions={3} />
        <KpiGridSkeleton count={4} />
        <SectionCardSkeleton>
          <TableSkeleton columns={4} rows={6} />
        </SectionCardSkeleton>
      </DetailPageSkeleton>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldhr/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function HrAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
