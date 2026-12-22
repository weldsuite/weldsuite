import { ScreenSkeleton, SettingsSectionSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { AppSettingsHeaderSkeleton, SettingsTabFormSkeleton, SettingsTabListSkeleton } from '../skeletons';
import { SettingsListPageSkeleton } from '../../skeletons';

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

/** Email (`/settings/apps/welddesk/email`): a settings list, title, toolbar, then the address table. */
export function DeskEmailSkeleton() {
  return <SettingsListPageSkeleton />;
}

/** Chat widget (`/settings/apps/welddesk/chat-widget`): a settings list, title, toolbar, then the widget table. */
export function DeskWidgetListSkeleton() {
  return <SettingsListPageSkeleton />;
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
