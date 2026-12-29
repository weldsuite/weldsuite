import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { AnalyticsOverviewPageProps } from './analytics-overview-page';

const shell = vi.hoisted(() => ({ props: null as AnalyticsOverviewPageProps | null }));

vi.mock('@/components/analytics/analytics-overview-page', () => ({
  AnalyticsOverviewPage: (props: AnalyticsOverviewPageProps) => {
    shell.props = props;
    return null;
  },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

import CalendarPage from '@/app/weldcalendar/analytics/page';
import CallPage from '@/app/weldcall/analytics/page';
import ChatPage from '@/app/weldchat/analytics/page';
import DataPage from '@/app/welddata/analytics/page';
import KnowPage from '@/app/weldknow/analytics/page';
import MeetPage from '@/app/weldmeet/analytics/page';
import MergePage from '@/app/weldmerge/analytics/page';
import { INSIGHT_APPS } from '@/app/weldinsights/lib/insight-apps';

afterEach(() => {
  cleanup();
  shell.props = null;
});

/** What the page calls the row of a breakdown that arrives with its raw key. */
function row(dimension: string, key: string): string | undefined {
  const breakdown = {
    metric: 'x',
    dimension,
    rows: [{ key, label: key, value: { kind: 'count' as const, value: 2 }, previous: null }],
    other: null,
  };
  const context = { app: 'weldcall', metric: undefined, label: '', locale: 'en', overview: {} as never };
  const drawn = shell.props?.renderBreakdown?.(breakdown, context) as
    | { props: { breakdown: typeof breakdown } }
    | undefined;
  return drawn?.props.breakdown.rows[0]?.label;
}

const PAGES: [app: string, page: ComponentType, prefix: string, metrics: string][] = [
  ['weldcall', CallPage, 'call', 'calls talk_minutes answer_rate missed call_length wait_time'],
  ['weldmeet', MeetPage, 'meet', 'meetings minutes participants length recorded'],
  ['weldcalendar', CalendarPage, 'calendar', 'bookings appointments booked_minutes cancellation_rate events event_minutes'],
  ['weldmerge', MergePage, 'merge', 'merged time_to_merge open_pull_requests issues_completed issue_time open_issues'],
  ['weldknow', KnowPage, 'know', 'pages_created edits pages stale_pages'],
  ['weldchat', ChatPage, 'chat', 'messages replies files calls call_minutes'],
  ['welddata', DataPage, 'data', 'leads_saved converted conversion_rate enrichments credits'],
];

describe.each(PAGES)('%s Analytics', (app, Page, prefix, metrics) => {
  it('draws the shared overview from the routes WeldInsights asks too, with an icon for every tile', () => {
    render(<Page />);
    expect(shell.props?.app).toBe(app);
    expect(INSIGHT_APPS).toContainEqual({ app, apiPrefix: shell.props?.apiPrefix, analyticsHref: `/${app}/analytics` });
    expect(Object.keys(shell.props?.icons ?? {})).toEqual(metrics.split(' ').map((metric) => `${prefix}.${metric}`));
  });
});

describe('the numbers counted now', () => {
  it.each([
    ['WeldMerge', MergePage, ['merge.open_pull_requests', 'merge.open_issues']],
    ['WeldKnow', KnowPage, ['know.pages', 'know.stale_pages']],
  ])('%s says so, whatever the range', (_app, Page, metrics) => {
    render(<Page />);
    expect(shell.props?.kpiHints).toEqual(
      Object.fromEntries(metrics.map((metric) => [metric, 'Right now, whatever the range'])),
    );
  });
});

describe('the rows that arrive with a raw key', () => {
  it.each([
    [CallPage, 'direction', 'inbound', 'Inbound'],
    [MeetPage, 'meeting_type', 'audio', 'Audio only'],
    [CalendarPage, 'event_type', 'reminder', 'Reminder'],
    [ChatPage, 'channel', 'dm', 'Direct messages'],
    [ChatPage, 'channel', 'chn_general', 'chn_general'],
    [ChatPage, 'channel_type', 'entity', 'Record chats'],
  ])('get their name', (Page, dimension, key, name) => {
    render(<Page />);
    expect(row(dimension, key)).toBe(name);
    expect(row('unknown', key)).toBeUndefined();
  });
});
