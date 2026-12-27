import type { z } from 'zod';
import type { ComponentType } from 'react';
import type { LucideIcon } from 'lucide-react';

export const WIDGET_MODULES = [
  /** Widgets that show several apps' records together (their `apps`). */
  'weldsuite',
  'analytics',
  'weldmail',
  'weldflow',
  'welddesk',
  'weldcrm',
  'weldconnect',
  'weldmeet',
  'weldchat',
  'weldcalendar',
  'weldcall',
  'welddrive',
  'weldhost',
  'weldmerge',
  'weldknow',
  'welddocs',
  'weldsheets',
  'weldslides',
  'weldboard',
  'weldforms',
  'weldsign',
  'weldbooks',
  'weldhr',
  'weldstash',
  'welddata',
  'weldsocial',
  'weldads',
  'weldbound',
  'weldreach',
  'weldpanel',
  'weldagent',
] as const;
export type WidgetModule = (typeof WIDGET_MODULES)[number];

export const WIDGET_IDS = [
  'weldsuite-dates',
  'analytics-activity',
  'weldmail-inbox',
  'weldflow-my-tasks',
  'weldflow-projects',
  'weldflow-workload',
  'welddesk-live-chat',
  'weldcrm-my-tasks',
  'weldcrm-pipeline',
  'weldcrm-sequences',
  'weldconnect-executions',
  'weldconnect-workflows',
  'weldmeet-upcoming',
  'weldmeet-history',
  'weldchat-activity',
  'weldchat-dms',
  'weldchat-channels',
  'weldcalendar-week',
  'weldcalendar-schedule',
  'weldcalendar-4day',
  'weldcalendar-day',
  'weldcalendar-upcoming',
  'weldcall-history',
  'welddrive-recent',
  'weldhost-domains',
  'weldmerge-inbox',
  'weldknow-recent',
  'welddocs-recent',
  'weldsheets-recent',
  'weldslides-recent',
  'weldboard-recent',
  'weldforms-responses',
  'weldsign-action',
  'weldsign-out',
  'weldbooks-overdue',
  'weldbooks-bills',
  'weldhr-leave-requests',
  'weldhr-off-today',
  'weldstash-low-stock',
  'weldstash-pick-lists',
  'welddata-lists',
  'weldsocial-upcoming',
  'weldsocial-approvals',
  'weldads-campaigns',
  'weldbound-campaigns',
  'weldreach-campaigns',
  'weldpanel-top-pages',
  'weldagent-agents',
] as const;
export type WidgetId = (typeof WIDGET_IDS)[number];

export interface HomeWidgetSlot {
  widgetId: WidgetId;
  settings: Record<string, unknown>;
}

interface HomeWidgetRenderProps<TSettings> {
  settings: TSettings;
}

interface HomeWidgetSettingsFormProps<TSettings> {
  value: TSettings;
  onChange: (next: TSettings) => void;
}

export interface HomeWidgetDefinition<TSettings = Record<string, unknown>> {
  id: WidgetId;
  module: WidgetModule;
  /** The apps a `weldsuite` widget reads: it is offered with any one of them. */
  apps?: readonly WidgetModule[];
  // Title and description are not stored here: the settings and home page read them from
  // `t.weldsuiteHome.widgets[id]`, so they follow the active language.
  icon: LucideIcon;
  // Schema is contravariant on input — defaults make the parsed output stricter than
  // the inferred input, so we relax the input slot to `any`.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- `unknown` breaks assignability for schemas with narrower Input generics; see comment above
  schema: z.ZodType<TSettings, any>;
  defaultSettings: TSettings;
  HomeRender: ComponentType<HomeWidgetRenderProps<TSettings>>;
  SettingsForm: ComponentType<HomeWidgetSettingsFormProps<TSettings>>;
  /** Comes-soon widgets are listed but cannot be selected. */
  disabled?: boolean;
}
