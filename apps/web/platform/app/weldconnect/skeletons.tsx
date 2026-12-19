import {
  ChartSkeleton,
  DetailHeaderSkeleton,
  KpiGridSkeleton,
  PageHeaderSkeleton,
  ScreenSkeleton,
  SectionCardSkeleton,
  SettingsSectionSkeleton,
  TableSkeleton,
  TabsSkeleton,
  ToolbarSkeleton,
} from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';

/*
 * WeldConnect's screen skeletons: each is its route's `pendingComponent` and
 * what the page shows until its first data arrives. Route-tree code: skeleton
 * imports only (see `components/route-pending-skeleton.tsx`).
 */

/** The centred, padded column most WeldConnect pages use (`container mx-auto max-w-[1600px]`). */
const PAGE_COLUMN = 'container mx-auto max-w-[1600px] space-y-4 p-4 md:space-y-8 md:p-8';

/** Dashboard (`/weldconnect`): title, the execution chart, four shortcut tiles, then recent activity. */
export function ConnectDashboardSkeleton() {
  return (
    <ScreenSkeleton className={PAGE_COLUMN}>
      <Skeleton className="h-9 w-48" />
      <SectionCardSkeleton action>
        <ChartSkeleton height={220} />
      </SectionCardSkeleton>
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
        {['a', 'b', 'c', 'd'].map((key) => (
          <div key={key} className="flex items-center gap-3 rounded-lg border bg-card p-3">
            <Skeleton className="size-7 shrink-0" />
            <Skeleton className="h-4 w-28" />
          </div>
        ))}
      </div>
      <SectionCardSkeleton>
        <TableSkeleton columns={3} rows={5} className="-mx-4" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Actions catalogue (`/weldconnect/actions`): title with stats, category tabs, then a grid of action cards. */
export function ConnectActionsSkeleton() {
  return (
    <ScreenSkeleton className={PAGE_COLUMN}>
      <PageHeaderSkeleton actions={2} />
      <TabsSkeleton count={5} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={`action-${i}`} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex items-center gap-3">
              <Skeleton className="size-9 shrink-0 rounded-lg" />
              <Skeleton className="h-4 w-28" />
            </div>
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** Analytics (`/weldconnect/analytics`): title, KPI tiles, two charts and the error log. */
export function ConnectAnalyticsSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6 pb-6">
      <Skeleton className="h-9 w-56" />
      <KpiGridSkeleton count={4} />
      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCardSkeleton className="lg:col-span-2">
          <ChartSkeleton height={240} />
        </SectionCardSkeleton>
        <SectionCardSkeleton>
          <ChartSkeleton variant="donut" height={240} />
        </SectionCardSkeleton>
      </div>
      <SectionCardSkeleton>
        <TableSkeleton columns={3} rows={4} className="-mx-4" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** Workflows, executions, templates, variables and webhooks (list pages run edge to edge): toolbar, then the rows. */
export function ConnectListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={3} />
      <TableSkeleton columns={4} />
    </ScreenSkeleton>
  );
}

/** Triggers (`/weldconnect/triggers`): title, four count tiles, tabs, then the trigger cards. */
export function ConnectTriggersSkeleton() {
  return (
    <ScreenSkeleton className="container mx-auto max-w-[1600px] space-y-6 p-8">
      <PageHeaderSkeleton actions={0} />
      <KpiGridSkeleton count={4} className="grid-cols-2 lg:grid-cols-4" />
      <TabsSkeleton count={4} />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={`trigger-${i}`} className="space-y-3 rounded-lg border bg-card p-4">
            <div className="flex items-center gap-3">
              <Skeleton className="size-9 shrink-0 rounded-lg" />
              <Skeleton className="h-4 w-32" />
            </div>
            <Skeleton className="h-3.5 w-full" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** A run (`/weldconnect/executions/$id`): back and action buttons, the run header, stat tiles, tabs and the step list. */
export function ConnectExecutionDetailSkeleton() {
  return (
    <ScreenSkeleton className="container mx-auto max-w-[1200px] space-y-6 pb-8 pt-8">
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-7 w-36" />
        <div className="flex items-center gap-2">
          <Skeleton className="size-8" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>
      <DetailHeaderSkeleton leading="icon" actions={0} />
      <KpiGridSkeleton count={4} />
      <TabsSkeleton count={3} />
      <div className="space-y-3">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={`step-${i}`} className="flex items-center gap-3 rounded-lg border bg-card p-4">
            <Skeleton className="size-6 shrink-0 rounded-full" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="ml-auto h-4 w-16" />
          </div>
        ))}
      </div>
    </ScreenSkeleton>
  );
}

/** A webhook (`/weldconnect/webhooks/$id`): back arrow with title and actions, a notice, call stats, then the event list. */
export function ConnectWebhookDetailSkeleton() {
  return (
    <ScreenSkeleton className="container mx-auto max-w-[1600px] space-y-8 p-8">
      <DetailHeaderSkeleton back leading="icon" badges={0} actions={2} />
      <Skeleton className="h-14 w-full" />
      <KpiGridSkeleton count={4} className="md:grid-cols-4" />
      <SectionCardSkeleton description>
        <TableSkeleton columns={3} rows={5} className="-mx-4" />
      </SectionCardSkeleton>
    </ScreenSkeleton>
  );
}

/** The editor's top bar (`WorkflowEditorShell` nav): the Editor / Executions / Settings tabs and the save button. */
function ConnectEditorNavSkeleton() {
  return (
    <div className="flex shrink-0 items-center justify-between border-b px-4 py-2">
      <div className="flex items-center gap-2">
        <Skeleton className="h-8 w-20" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-8 w-20" />
      </div>
      <Skeleton className="h-8 w-20" />
    </div>
  );
}

/** A workflow's editor (`/weldconnect/workflows/$id/edit`): the tab bar, then the canvas with its first steps. */
export function ConnectWorkflowEditorSkeleton() {
  return (
    <ScreenSkeleton>
      <ConnectEditorNavSkeleton />
      <div className="flex min-h-0 flex-1 flex-col items-center gap-10 overflow-hidden bg-muted/30 pt-16">
        <Skeleton className="h-16 w-72 rounded-xl" />
        <Skeleton className="h-16 w-72 rounded-xl" />
        <Skeleton className="h-16 w-72 rounded-xl" />
      </div>
    </ScreenSkeleton>
  );
}

/** The settings sections in a `max-w-2xl` column, below whatever bar the host draws (the CRM sequence settings tab reuses it). */
export function ConnectWorkflowSettingsBodySkeleton() {
  return (
    <ScreenSkeleton>
      <div className="mx-auto w-full max-w-2xl space-y-8 px-4 py-12">
        <SettingsSectionSkeleton rows={2} />
        <SettingsSectionSkeleton rows={3} />
      </div>
    </ScreenSkeleton>
  );
}

/** A workflow's settings (`/weldconnect/workflows/$id/settings`): the tab bar, then the settings sections. */
export function ConnectWorkflowSettingsSkeleton() {
  return (
    <ScreenSkeleton>
      <ConnectEditorNavSkeleton />
      <ConnectWorkflowSettingsBodySkeleton />
    </ScreenSkeleton>
  );
}

/** A template's editor (`/weldconnect/templates/$id/edit`): the title bar, an actions side panel and the canvas. */
export function ConnectTemplateEditorSkeleton() {
  return (
    <ScreenSkeleton className="h-screen">
      <div className="flex shrink-0 items-center justify-between border-b px-4 py-2">
        <div className="flex items-center gap-3">
          <Skeleton className="size-8" />
          <Skeleton className="h-5 w-40" />
        </div>
        <Skeleton className="h-8 w-20" />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-72 shrink-0 space-y-3 border-r p-4 md:block">
          {Array.from({ length: 8 }, (_, i) => (
            <Skeleton key={`item-${i}`} className="h-9 w-full" />
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-center gap-10 bg-muted/30 pt-16">
          <Skeleton className="h-16 w-72 rounded-xl" />
          <Skeleton className="h-16 w-72 rounded-xl" />
        </div>
      </div>
    </ScreenSkeleton>
  );
}
