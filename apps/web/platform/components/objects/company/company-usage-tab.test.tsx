import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import type { PanelCrmCompanyGroupDto } from '@weldsuite/app-api-client/schemas/weldpanel-crm-links';
import { CompanyUsageTab } from './company-usage-tab';

const state = vi.hoisted(() => ({
  query: { data: undefined as unknown, isError: false, refetch: vi.fn() },
  asked: [] as [string, number][],
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/hooks/queries/use-weldpanel-crm-links-queries', () => ({
  useWeldPanelCrmCompanyActivity: (companyId: string, days: number) => {
    state.asked.push([companyId, days]);
    return state.query;
  },
}));

const tu = en.crm.productUsage;

function group(overrides: Partial<PanelCrmCompanyGroupDto> = {}): PanelCrmCompanyGroupDto {
  return {
    projectId: 'wpp_1',
    projectName: 'App',
    typeName: 'Account',
    source: 'property',
    group: {
      groupType: 'company',
      groupKey: 'acme',
      name: 'Acme Inc',
      properties: {},
      firstSeen: '2026-11-01T10:00:00.000Z',
      lastSeen: '2026-11-27T10:00:00.000Z',
    },
    eventCount: 1200,
    memberCount: 7,
    members: [{ distinctId: 'u-ada', lastSeen: '2026-11-27T10:00:00.000Z', eventCount: 40 }],
    recentEvents: [
      { eventId: 'e1', name: '$pageview', ts: '2026-11-27T10:00:00.000Z', path: '/pricing', detail: null },
      { eventId: 'e2', name: 'Invoice sent', ts: '2026-11-26T10:00:00.000Z', path: null, detail: null },
    ],
    ...overrides,
  } as PanelCrmCompanyGroupDto;
}

describe('CompanyUsageTab', () => {
  beforeEach(() => {
    state.asked = [];
    state.query = { data: { days: 30, groups: [group()] }, isError: false, refetch: vi.fn() };
  });

  it("shows each group's activity and links into WeldPanel", () => {
    render(<CompanyUsageTab companyId="cmp_1" />);
    expect(state.asked.at(-1)).toEqual(['cmp_1', 30]);
    expect(screen.getByText('The WeldPanel groups that belong to this company, over the last 30 days.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Acme Inc' })).toBeTruthy();
    expect(screen.getByText(`Account · ${tu.source.property}`)).toBeTruthy();
    expect(screen.getByText(/1,200 events · 7 people/)).toBeTruthy();
    expect(screen.getByText('/pricing')).toBeTruthy();
    expect(screen.getByText('Invoice sent')).toBeTruthy();
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual([
      '/weldpanel/groups?type=company&stack=panel_group:wpp_1~company~acme:fullscreen',
      '/weldpanel/users?stack=panel_person:wpp_1~u-ada:fullscreen',
    ]);
  });

  it('names the project when the groups come from more than one', () => {
    state.query = {
      data: { days: 30, groups: [group(), group({ projectId: 'wpp_2', projectName: 'Docs', source: 'manual' })] },
      isError: false,
      refetch: vi.fn(),
    };
    render(<CompanyUsageTab companyId="cmp_1" />);
    expect(screen.getByText(`Account · Docs · ${tu.source.manual}`)).toBeTruthy();
  });

  it('says how to connect a group when the company has none', () => {
    state.query = { data: { days: 30, groups: [] }, isError: false, refetch: vi.fn() };
    render(<CompanyUsageTab companyId="cmp_1" />);
    expect(screen.getByText(tu.empty)).toBeTruthy();
    expect(screen.getByText(tu.emptyHint)).toBeTruthy();
  });

  it('offers a retry when it could not load', async () => {
    const refetch = vi.fn();
    state.query = { data: undefined, isError: true, refetch };
    render(<CompanyUsageTab companyId="cmp_1" />);
    expect(screen.getByRole('alert').textContent).toContain(tu.loadFailed);
    await userEvent.click(screen.getByRole('button'));
    expect(refetch).toHaveBeenCalled();
  });
});
