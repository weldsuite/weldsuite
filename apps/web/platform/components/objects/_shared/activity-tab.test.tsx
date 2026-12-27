import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render as renderBare, screen } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ActivityTab } from './activity-tab';

const state = vi.hoisted(() => ({
  access: true,
  activities: [] as unknown[],
  hasMore: false,
  usage: { data: undefined as unknown, isLoading: false },
  asked: [] as [string, boolean][],
}));

vi.mock('@/hooks/queries/use-activities-queries', () => ({
  useActivities: () => ({
    data: { data: state.activities, pagination: { totalCount: state.activities.length, hasMore: state.hasMore, cursor: null } },
    isLoading: false,
  }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceMembers: () => ({ data: { data: [{ userId: 'user_1', name: 'Grace' }] } }) }));
vi.mock('./use-product-usage-access', () => ({ useProductUsageAccess: () => state.access }));
vi.mock('@/hooks/queries/use-weldpanel-crm-links-queries', () => ({
  useWeldPanelCrmPersonUsage: (personId: string, enabled: boolean) => {
    state.asked.push([personId, enabled]);
    return enabled ? state.usage : { data: undefined, isLoading: false };
  },
}));
vi.mock('@/lib/router', () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }));

const render = (ui: ReactElement) => renderBare(<I18nProvider>{ui}</I18nProvider>);
const call = { id: 'act_1', type: 'call', subject: 'Intro', assignedToId: 'user_1', status: 'done', createdAt: '2025-11-25T10:00:00.000Z', updatedAt: '' };
const visit = (sessionId: string, startedAt: string, pageviews = 3) => ({
  sessionId, startedAt, durationSeconds: 330, pageviews, entryPage: '/pricing', hasRecording: true,
});

describe('ActivityTab', () => {
  beforeEach(() => {
    state.access = true;
    state.activities = [call];
    state.hasMore = false;
    state.usage = {
      data: { people: [{ projectId: 'wpp_1', visits: [visit('s2', '2025-11-26T10:00:00.000Z'), visit('s1', '2025-11-24T10:00:00.000Z', 0)] }] },
      isLoading: false,
    };
    state.asked = [];
  });

  it("puts a person's visits between their activities, newest first", () => {
    render(<ActivityTab entityId="per_1" entityKind="person" personName="Ada" />);
    const lines = screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Ada visited 3 pages');
    expect(lines[0]).toContain('5m 30s · from /pricing');
    expect(lines[1]).toContain('Grace');
    expect(lines[2]).toContain('Ada used the product');
    expect(screen.getAllByRole('link')[0].getAttribute('href')).toBe('/weldpanel/recordings/s2?project=wpp_1');
  });

  it('stops at the oldest activity when more can be loaded', () => {
    state.hasMore = true;
    render(<ActivityTab entityId="per_1" entityKind="person" personName="Ada" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows visits for a person without activities', () => {
    state.activities = [];
    render(<ActivityTab entityId="per_1" entityKind="person" personName="Ada" />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('asks for no visits of a company, or without access to WeldPanel', () => {
    render(<ActivityTab entityId="cmp_1" entityKind="company" />);
    state.access = false;
    render(<ActivityTab entityId="per_1" entityKind="person" personName="Ada" />);
    expect(state.asked.every(([, enabled]) => !enabled)).toBe(true);
    expect(screen.queryByText(/visited/)).toBeNull();
  });
});
