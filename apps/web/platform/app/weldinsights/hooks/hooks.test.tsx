import type { ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { FileText } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import { I18nProvider } from '@weldsuite/i18n/provider';

const m = vi.hoisted(() => ({ pathname: '/weldinsights', can: true, reports: undefined as { id: string; title: string }[] | undefined, asked: vi.fn() }));

vi.mock('@/lib/router', () => ({ usePathname: () => m.pathname }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => m.can }));
vi.mock('@/hooks/queries/use-insights-queries', () => ({
  useInsightReports: (enabled: boolean) => {
    m.asked(enabled);
    return { data: m.reports };
  },
}));

import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useInsightErrorMessage } from './use-insight-error-message';
import { useInsightRowLabels } from './use-insight-row-labels';
import { useWeldinsightsSidebarItems } from './use-weldinsights-sidebar-items';

const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;

describe('the saved reports in the sidebar', () => {
  const MENU: MenuGroupProps[] = [
    {
      group: 'General',
      items: [
        { title: 'Reports', href: '/weldinsights', icon: FileText },
        { title: 'Overview', href: '/weldinsights/overview', icon: FileText },
      ],
    },
  ];
  const menu = (enabled = true) => renderHook(() => useWeldinsightsSidebarItems(enabled), { wrapper }).result.current.adjust(MENU);
  const active = (groups: MenuGroupProps[]) => groups.flatMap(({ items }) => items.filter(({ isActive }) => isActive).map(({ title }) => title));

  beforeEach(() => {
    vi.clearAllMocks();
    [m.pathname, m.can] = ['/weldinsights', true];
    m.reports = [{ id: 'rpt_1', title: 'Sales' }, { id: 'rpt_10', title: 'Leads' }];
  });

  it('gives every report an entry under the menu', () => {
    const [, saved] = menu();
    expect(saved!.group).toBe(en.weldinsights.reports.saved);
    expect(saved!.items.map(({ title, href }) => [title, href])).toEqual([['Sales', '/weldinsights/reports/rpt_1'], ['Leads', '/weldinsights/reports/rpt_10']]);
  });

  it('marks one entry: the list, or the open report, also in its builder', () => {
    expect(active(menu())).toEqual(['Reports']);
    m.pathname = '/weldinsights/reports/rpt_1/builder';
    expect(active(menu())).toEqual(['Sales']);
    m.pathname = '/weldinsights/reports/rpt_10';
    expect(active(menu())).toEqual(['Leads']);
  });

  it('adds nothing without reports', () => {
    m.reports = [];
    expect(menu()).toHaveLength(1);
  });

  it('leaves another app’s menu alone and loads nothing for it, or without the right to read', () => {
    expect(menu(false)).toBe(MENU);
    expect(m.asked).toHaveBeenLastCalledWith(false);
    m.can = false;
    menu();
    expect(m.asked).toHaveBeenLastCalledWith(false);
  });
});

describe('useInsightRowLabels', () => {
  const labels = (app: string) => renderHook(() => useInsightRowLabels(app), { wrapper }).result.current;

  it('names the raw keys of each app as its own Analytics page does', () => {
    const { rowLabels, adjustmentTypes } = en.analytics;
    expect(labels('weldads')).toEqual({ objective: en.weldads.module.objectives });
    expect(labels('weldcalendar')).toEqual({ event_type: rowLabels.eventType });
    expect(labels('weldcall')).toEqual({ direction: rowLabels.direction });
    expect(labels('weldchat')).toEqual({ channel: rowLabels.channel, channel_type: rowLabels.channelType });
    expect(labels('weldforms')).toEqual({ source: en.weldformsResults.results.insights.sources });
    expect(labels('weldhr')).toEqual({ employment_type: en.weldhr.status.employmentType });
    expect(labels('weldmeet')).toEqual({ meeting_type: rowLabels.meetingType });
    expect(labels('weldreach')).toEqual({ label: en.reachEngage.labels });
    expect(labels('weldstash')).toEqual({ type: adjustmentTypes });
  });

  it('names countries, and has nothing for an app whose rows already have names', () => {
    expect(labels('weldcommerce').country).toMatchObject({ NL: 'Netherlands' });
    expect(labels('weldcrm')).toEqual({});
  });
});

describe('useInsightErrorMessage', () => {
  const message = (error: unknown) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    return renderHook(() => useInsightErrorMessage(), { wrapper }).result.current(error, 'It failed');
  };

  it('names the plan, then who may, then only that it failed', () => {
    expect(message(new ApiError('x', 403, { error: { code: 'PLAN_REQUIRED' } }))).toBe(en.weldinsights.reports.planRequired);
    expect(message(new ApiError('Only the maker may', 403))).toBe('Only the maker may');
    expect(message(new ApiError('Broken', 500))).toBe('It failed');
    expect(message(new Error('offline'))).toBe('It failed');
  });
});
