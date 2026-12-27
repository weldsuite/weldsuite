import {
  CardGridSkeleton,
  DashboardPageSkeleton,
  KanbanSkeleton,
  ListSkeleton,
  PageHeaderSkeleton,
  ScreenSkeleton,
  SettingsSectionSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { AnalyticsOverviewSkeleton } from '@weldsuite/ui/components/analytics-overview';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { EntityGridSkeleton } from '@/components/entity-grid/components/grid-skeleton';

/*
 * WeldCRM's screen skeletons: each is its route's `pendingComponent` and what
 * the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** My tasks (`/weldcrm`): the task list's toolbar with the list/board toggle, then task rows. */
export function CrmTasksSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} actions={1} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** The Inbox's rows, while a view or a filter loads. */
export function CrmSignalRowsSkeleton() {
  return <ListSkeleton rows={6} lines={3} />;
}

/** The Inbox (`/weldcrm/inbox`): title, the views, then the signals. */
export function CrmInboxSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="space-y-3 px-4 pt-3">
        <PageHeaderSkeleton actions={0} />
        <TabsSkeleton count={3} />
      </div>
      <CrmSignalRowsSkeleton />
    </ScreenSkeleton>
  );
}

/** Companies, people and a record list: the record grid. */
export function CrmRecordGridSkeleton() {
  return <EntityGridSkeleton />;
}

/** Company lists (`/weldcrm/companies/lists`): title row, then a grid of list cards. */
export function CrmCompanyListsSkeleton() {
  return (
    <ScreenSkeleton className="mx-auto max-w-5xl space-y-6 p-6">
      <PageHeaderSkeleton />
      <CardGridSkeleton count={6} icon={false} lines={1} className="sm:grid-cols-1 md:grid-cols-2" />
    </ScreenSkeleton>
  );
}

/** Notes (`/weldcrm/notes`): the notes list. */
export function CrmNotesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} create={false} />
      <TableSkeleton columns={3} avatar={false} />
    </ScreenSkeleton>
  );
}

/** A deal pipeline (`/weldcrm/pipeline/$id`): its toolbar, then the stage columns. */
export function CrmPipelineSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={1} />
      <KanbanSkeleton columns={5} className="gap-4" />
    </ScreenSkeleton>
  );
}

/** Sequences (`/weldcrm/sequences`): the sequence list. */
export function CrmSequencesSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={2} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** The sequence wizard's step bar (`SequenceWizardNav`): the steps on the left, run buttons on the right. */
function SequenceWizardNavSkeleton() {
  return (
    <div className="flex h-[53px] shrink-0 items-center justify-between gap-2 border-b px-2 md:px-4">
      <div className="flex items-center gap-2">
        <Skeleton className="size-8" />
        <Skeleton className="h-7 w-24" />
        <Skeleton className="h-7 w-20" />
        <Skeleton className="h-7 w-20" />
      </div>
      <Skeleton className="h-8 w-24" />
    </div>
  );
}

/** A sequence's editor (`/weldcrm/sequences/$id`): the step bar, then the flow canvas with its steps. */
export function CrmSequenceEditorSkeleton() {
  return (
    <ScreenSkeleton>
      <SequenceWizardNavSkeleton />
      <div className="flex min-h-0 flex-1 flex-col items-center gap-10 overflow-hidden bg-muted/30 pt-16">
        <Skeleton className="h-16 w-72 rounded-xl" />
        <Skeleton className="h-16 w-72 rounded-xl" />
        <Skeleton className="h-16 w-72 rounded-xl" />
      </div>
    </ScreenSkeleton>
  );
}

/** A sequence's people (`/weldcrm/sequences/$id/people`): the step bar, then the enrolled people. */
export function CrmSequencePeopleSkeleton() {
  return (
    <ScreenSkeleton>
      <SequenceWizardNavSkeleton />
      <ToolbarSkeleton filters={1} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** A sequence's settings (`/weldcrm/sequences/$id/settings`): the step bar, then the settings sections. */
export function CrmSequenceSettingsSkeleton() {
  return (
    <ScreenSkeleton>
      <SequenceWizardNavSkeleton />
      <div className="mx-auto w-full max-w-3xl space-y-10 px-4 py-8">
        <SettingsSectionSkeleton rows={3} />
        <SettingsSectionSkeleton rows={2} />
      </div>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldcrm/analytics`): the title row with the range picker, then the overview's tiles, charts and breakdowns. */
export function CrmAnalyticsSkeleton() {
  return (
    <ScreenSkeleton>
      <DashboardPageSkeleton description={false} actions={2}>
        <AnalyticsOverviewSkeleton />
      </DashboardPageSkeleton>
    </ScreenSkeleton>
  );
}
