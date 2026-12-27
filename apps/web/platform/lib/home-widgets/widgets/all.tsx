/**
 * All home widgets aggregator. Real-data widgets live in their own files
 * (hook + adapter + Render + SettingsForm). Demo widgets (no backing endpoint
 * yet) still go through the thin `wrap()` helper which renders the Card with
 * its hardcoded fixture + a "Demo" badge.
 *
 * As more endpoints get wired, entries move from the `wrap(...)` block at the
 * bottom into their own per-widget files imported at the top.
 */

import type { ReactElement } from 'react';
import { z } from 'zod';
import {
  BarChart3, MessageSquare, MessageCircle, Calendar,
} from 'lucide-react';
import {
  AnalyticsCard,
  ChatCard, ChatDMsCard,
  CalendarCard, CalendarScheduleCard, CalendarFourDayCard, CalendarDayCard,
} from '@/components/home/app-cards';
import { NoSettingsForm } from '../common';
import type { HomeWidgetDefinition, WidgetId, WidgetModule } from '../types';

// Real-data widgets — each owns its file.
import { weldmailInboxWidget } from './weldmail-inbox';
import { weldflowMyTasksWidget } from './weldflow-my-tasks';
import { weldflowProjectsWidget } from './weldflow-projects';
import { weldflowWorkloadWidget } from './weldflow-workload';
import { welddeskLiveChatWidget } from './welddesk-live-chat';
import { weldcrmMyTasksWidget } from './weldcrm-my-tasks';
import { weldcrmPipelineWidget } from './weldcrm-pipeline';
import { weldcrmSequencesWidget } from './weldcrm-sequences';
import { weldconnectExecutionsWidget } from './weldconnect-executions';
import { weldconnectWorkflowsWidget } from './weldconnect-workflows';
import { weldmeetUpcomingWidget } from './weldmeet-upcoming';
import { weldmeetHistoryWidget } from './weldmeet-history';
import { weldchatChannelsWidget } from './weldchat-channels';
import { weldcallHistoryWidget } from './weldcall-history';
import { welddriveRecentWidget } from './welddrive-recent';
import { weldhostDomainsWidget } from './weldhost-domains';
import { weldmergeInboxWidget } from './weldmerge-inbox';
// Plain record lists (`listWidget`), one or two per app.
import { weldcalendarUpcomingWidget } from './weldcalendar-upcoming';
import { weldknowRecentWidget } from './weldknow-recent';
import { welddocsRecentWidget, weldsheetsRecentWidget, weldslidesRecentWidget, weldboardRecentWidget } from './office-recent';
import { weldformsResponsesWidget } from './weldforms-responses';
import { weldsignActionWidget, weldsignOutWidget } from './weldsign-envelopes';
import { weldbooksOverdueWidget, weldbooksBillsWidget } from './weldbooks-money';
import { weldhrLeaveRequestsWidget, weldhrOffTodayWidget } from './weldhr-leave';
import { weldstashLowStockWidget, weldstashPickListsWidget } from './weldstash-stock';
import { welddataListsWidget } from './welddata-lists';
import { weldsocialUpcomingWidget, weldsocialApprovalsWidget } from './weldsocial-posts';
import { weldadsCampaignsWidget } from './weldads-campaigns';
import { weldboundCampaignsWidget } from './weldbound-campaigns';
import { weldreachCampaignsWidget } from './weldreach-campaigns';
import { weldpanelTopPagesWidget } from './weldpanel-top-pages';
import { weldagentAgentsWidget } from './weldagent-agents';
// Across apps.
import { weldsuiteDatesWidget } from './weldsuite-dates';

const emptySchema = z.object({});
type Empty = z.infer<typeof emptySchema>;

/** Thin wrapper used for widgets that still render their Card with the
 *  hardcoded fixture (no backing endpoint yet). */
function wrap(
  id: WidgetId,
  module: WidgetModule,
  icon: HomeWidgetDefinition['icon'],
  Render: () => ReactElement,
): HomeWidgetDefinition<Empty> {
  return {
    id, module, icon,
    schema: emptySchema, defaultSettings: {},
    HomeRender: Render, SettingsForm: NoSettingsForm,
  };
}

export const allWidgets: HomeWidgetDefinition[] = [
  // Wired to real data
  weldsuiteDatesWidget as unknown as HomeWidgetDefinition,
  weldmailInboxWidget as unknown as HomeWidgetDefinition,
  weldflowMyTasksWidget as unknown as HomeWidgetDefinition,
  weldflowProjectsWidget as unknown as HomeWidgetDefinition,
  weldflowWorkloadWidget as unknown as HomeWidgetDefinition,
  welddeskLiveChatWidget as unknown as HomeWidgetDefinition,
  weldcrmMyTasksWidget as unknown as HomeWidgetDefinition,
  weldcrmPipelineWidget as unknown as HomeWidgetDefinition,
  weldcrmSequencesWidget as unknown as HomeWidgetDefinition,
  weldconnectExecutionsWidget as unknown as HomeWidgetDefinition,
  weldconnectWorkflowsWidget as unknown as HomeWidgetDefinition,
  weldmeetUpcomingWidget as unknown as HomeWidgetDefinition,
  weldmeetHistoryWidget as unknown as HomeWidgetDefinition,
  weldchatChannelsWidget as unknown as HomeWidgetDefinition,
  weldcallHistoryWidget as unknown as HomeWidgetDefinition,
  welddriveRecentWidget as unknown as HomeWidgetDefinition,
  weldhostDomainsWidget as unknown as HomeWidgetDefinition,
  weldmergeInboxWidget as unknown as HomeWidgetDefinition,
  weldcalendarUpcomingWidget as unknown as HomeWidgetDefinition,
  weldknowRecentWidget as unknown as HomeWidgetDefinition,
  welddocsRecentWidget as unknown as HomeWidgetDefinition,
  weldsheetsRecentWidget as unknown as HomeWidgetDefinition,
  weldslidesRecentWidget as unknown as HomeWidgetDefinition,
  weldboardRecentWidget as unknown as HomeWidgetDefinition,
  weldformsResponsesWidget as unknown as HomeWidgetDefinition,
  weldsignActionWidget as unknown as HomeWidgetDefinition,
  weldsignOutWidget as unknown as HomeWidgetDefinition,
  weldbooksOverdueWidget as unknown as HomeWidgetDefinition,
  weldbooksBillsWidget as unknown as HomeWidgetDefinition,
  weldhrLeaveRequestsWidget as unknown as HomeWidgetDefinition,
  weldhrOffTodayWidget as unknown as HomeWidgetDefinition,
  weldstashLowStockWidget as unknown as HomeWidgetDefinition,
  weldstashPickListsWidget as unknown as HomeWidgetDefinition,
  welddataListsWidget as unknown as HomeWidgetDefinition,
  weldsocialUpcomingWidget as unknown as HomeWidgetDefinition,
  weldsocialApprovalsWidget as unknown as HomeWidgetDefinition,
  weldadsCampaignsWidget as unknown as HomeWidgetDefinition,
  weldboundCampaignsWidget as unknown as HomeWidgetDefinition,
  weldreachCampaignsWidget as unknown as HomeWidgetDefinition,
  weldpanelTopPagesWidget as unknown as HomeWidgetDefinition,
  weldagentAgentsWidget as unknown as HomeWidgetDefinition,

  // Demo widgets — still render their hardcoded fixture with a "Demo" badge.
  // Wiring these needs custom backend work (analytics aggregator, slack/discord
  // feed, chat-activity composer) or substantial date/grouping logic (calendar).
  // Coming soon: its fixture is a sample "visitors" chart, so it must not reach
  // Home until a cross-module activity endpoint backs it (TASK-976).
  { ...wrap('analytics-activity', 'analytics', BarChart3, () => <AnalyticsCard isDemo />), disabled: true } as unknown as HomeWidgetDefinition,
  wrap('weldchat-activity', 'weldchat', MessageSquare, () => <ChatCard isDemo />) as unknown as HomeWidgetDefinition,
  wrap('weldchat-dms', 'weldchat', MessageCircle, () => <ChatDMsCard isDemo />) as unknown as HomeWidgetDefinition,
  wrap('weldcalendar-week', 'weldcalendar', Calendar, () => <CalendarCard isDemo />) as unknown as HomeWidgetDefinition,
  wrap('weldcalendar-schedule', 'weldcalendar', Calendar, () => <CalendarScheduleCard isDemo />) as unknown as HomeWidgetDefinition,
  wrap('weldcalendar-4day', 'weldcalendar', Calendar, () => <CalendarFourDayCard isDemo />) as unknown as HomeWidgetDefinition,
  wrap('weldcalendar-day', 'weldcalendar', Calendar, () => <CalendarDayCard isDemo />) as unknown as HomeWidgetDefinition,
];
