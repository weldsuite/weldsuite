import { ScreenSkeleton, SettingsSectionSkeleton, TableSkeleton, ToolbarSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { AppSettingsHeaderSkeleton, SettingsTabFormSkeleton, SettingsTabListSkeleton } from '../skeletons';

/** WeldDesk settings hub (`/settings/apps/welddesk`): title, then four labelled groups of link rows. */
export function DeskSettingsHubSkeleton() {
  const groups = [4, 1, 4, 1];
  return (
    <ScreenSkeleton className="space-y-6">
      <AppSettingsHeaderSkeleton />
      {groups.map((rows, g) => (
        <div key={g} className="space-y-2">
          <Skeleton className="h-4 w-24" />
          <div className="divide-y rounded-lg border">
            {Array.from({ length: rows }, (_, i) => (
              <div key={i} className="flex items-center gap-3 p-4">
                <Skeleton className="size-5 shrink-0" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-3.5 w-64 max-w-full" />
                </div>
                <Skeleton className="size-4 shrink-0" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </ScreenSkeleton>
  );
}

/** A WeldDesk settings list page (teams, ticket types, SLA policies, routing, …): title, then a list with its create button. */
export function DeskSettingsListSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6">
      <AppSettingsHeaderSkeleton />
      <SettingsTabListSkeleton rows={5} />
    </ScreenSkeleton>
  );
}

/** A WeldDesk settings form page (asset register, BI connector, phone, email, widget editor): title, then sections. */
export function DeskSettingsFormSkeleton() {
  return (
    <ScreenSkeleton className="space-y-6">
      <AppSettingsHeaderSkeleton />
      <SettingsTabFormSkeleton />
    </ScreenSkeleton>
  );
}

/** The chat widget list (`/settings/apps/welddesk/chat-widget`): the list toolbar (search, create), then the widget rows. */
export function DeskWidgetListSkeleton() {
  return (
    <ScreenSkeleton>
      <ToolbarSkeleton filters={0} />
      <TableSkeleton columns={2} avatar={false} rows={4} rowActions />
    </ScreenSkeleton>
  );
}

/** One chat widget (`/settings/apps/welddesk/chat-widget/$widgetId`): the bar with its name and buttons, then the settings column. */
export function DeskWidgetEditorSkeleton() {
  return (
    <ScreenSkeleton>
      <div className="flex shrink-0 items-center gap-3 border-b px-4 py-2">
        <Skeleton className="h-5 w-40" />
        <div className="ml-auto flex items-center gap-2">
          <Skeleton className="h-8 w-28" />
          <Skeleton className="h-8 w-16" />
        </div>
      </div>
      <div className="max-w-3xl space-y-8 p-6">
        <SettingsSectionSkeleton rows={3} />
        <SettingsSectionSkeleton rows={2} />
      </div>
    </ScreenSkeleton>
  );
}
