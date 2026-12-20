import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen, within } from '@testing-library/react';
import type { HomeWidgetDefinition } from '../types';
import type { ListWidgetSettings } from '../list-widget';

/*
 * The list widgets for the newer apps: each one's real `useRows`, against
 * mocked queries, with the card replaced by a plain list of its rows.
 */

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

interface MockRow {
  id: string;
  title: string;
  subtitle?: string;
  status?: { label: string; tone: string };
  meta?: string;
  href?: string;
}

vi.mock('@/components/home/app-cards', () => ({
  RecordListCard: ({ rows, isLoading, emptyKind }: { rows: MockRow[]; isLoading: boolean; emptyKind: string }) => {
    if (isLoading) return <p>loading {emptyKind}</p>;
    if (rows.length === 0) return <p>empty {emptyKind}</p>;
    return (
      <ul>
        {rows.map((r) => (
          <li key={r.id}>
            {[r.title, r.subtitle, r.status?.label, r.status?.tone, r.meta, r.href].filter(Boolean).join(' | ')}
          </li>
        ))}
      </ul>
    );
  },
}));

const loaded = <T,>(data: T) => ({ data, isLoading: false });
const PAST = '2000-01-01';
const FUTURE = '2999-01-01';
const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

const m = vi.hoisted(() => ({
  can: true,
  canAny: true,
  docs: undefined as unknown,
  sheets: undefined as unknown,
  boards: undefined as unknown,
  decks: undefined as unknown,
  ads: undefined as unknown,
  agents: undefined as unknown,
  invoices: undefined as unknown,
  bills: {} as Record<string, unknown>,
  bound: undefined as unknown,
  calendar: undefined as unknown,
  leadLists: undefined as unknown,
  forms: undefined as unknown,
  leave: undefined as unknown,
  hrDashboard: undefined as unknown,
  hrDashboardOptions: undefined as unknown,
  pageTree: undefined as unknown,
  spaces: undefined as unknown,
  project: undefined as unknown,
  panel: undefined as unknown,
  reach: undefined as unknown,
  envelopes: {} as Record<string, unknown>,
  socialAccounts: undefined as unknown,
  socialPosts: {} as Record<string, unknown>,
  stock: undefined as unknown,
  pickLists: undefined as unknown,
}));

vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => m.can, useCanAny: () => m.canAny }));
vi.mock('@/app/welddocs/store/use-doc-store', () => ({ useDocList: () => m.docs }));
vi.mock('@/app/weldsheets/store/use-sheet-store', () => ({ useSheetList: () => m.sheets }));
vi.mock('@/app/weldboard/store/use-board-store', () => ({ useBoardList: () => m.boards }));
vi.mock('@/app/weldslides/store/use-slide-store', () => ({ useDeckList: () => m.decks }));
vi.mock('@/hooks/queries/use-weldads-queries', () => ({ useWeldAdsCampaigns: () => m.ads }));
vi.mock('@/hooks/queries/use-agent-queries', () => ({ useAgents: () => m.agents }));
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useInfiniteAccountingInvoices: () => m.invoices,
  useInfiniteAccountingBills: (filters: { status: string }) => m.bills[filters.status],
}));
vi.mock('@/hooks/queries/use-bound-queries', () => ({ useBoundCampaigns: () => m.bound }));
vi.mock('@/hooks/queries/use-calendar-queries', () => ({ useCalendarEventsRange: () => m.calendar }));
vi.mock('@/hooks/queries/use-welddata-queries', () => ({ useWelddataLists: () => m.leadLists }));
vi.mock('@/hooks/queries/use-weldforms-queries', () => ({ useForms: () => m.forms }));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrLeaveRequests: () => m.leave,
  useHrDashboard: (options: unknown) => {
    m.hrDashboardOptions = options;
    return m.hrDashboard;
  },
}));
vi.mock('@/hooks/queries/use-knowledge-queries', () => ({
  useKnowledgePageTree: () => m.pageTree,
  useKnowledgeSpaces: () => m.spaces,
}));
vi.mock('@/app/weldpanel/lib/use-current-project', () => ({ useCurrentProject: () => m.project }));
vi.mock('@/hooks/queries/use-weldpanel-queries', () => ({ useWeldPanelWeb: () => m.panel }));
vi.mock('@/hooks/queries/use-reach-campaign-queries', () => ({ useReachCampaigns: () => m.reach }));
vi.mock('@/hooks/queries/use-weldsign-queries', () => ({ useSignEnvelopes: (status: string) => m.envelopes[status] }));
vi.mock('@/hooks/queries/use-social-queries', () => ({
  useSocialAccounts: () => m.socialAccounts,
  useSocialPosts: (params: { status: string }) => m.socialPosts[params.status],
}));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useWeldstashStock: () => m.stock,
  useInfiniteWeldstashPickLists: () => m.pickLists,
}));

import {
  weldboardRecentWidget,
  welddocsRecentWidget,
  weldsheetsRecentWidget,
  weldslidesRecentWidget,
} from './office-recent';
import { weldadsCampaignsWidget } from './weldads-campaigns';
import { weldagentAgentsWidget } from './weldagent-agents';
import { MAX_ROWS, byDue, useEveryPage, weldbooksBillsWidget, weldbooksOverdueWidget } from './weldbooks-money';
import { weldboundCampaignsWidget } from './weldbound-campaigns';
import { weldcalendarUpcomingWidget } from './weldcalendar-upcoming';
import { welddataListsWidget } from './welddata-lists';
import { weldformsResponsesWidget } from './weldforms-responses';
import { weldhrLeaveRequestsWidget, weldhrOffTodayWidget } from './weldhr-leave';
import { weldknowRecentWidget } from './weldknow-recent';
import { weldpanelTopPagesWidget } from './weldpanel-top-pages';
import { weldreachCampaignsWidget } from './weldreach-campaigns';
import { weldsignActionWidget, weldsignOutWidget } from './weldsign-envelopes';
import { weldsocialApprovalsWidget, weldsocialUpcomingWidget } from './weldsocial-posts';
import { weldstashLowStockWidget, weldstashPickListsWidget } from './weldstash-stock';

/** The rows a widget shows, as text, in order. */
function rowsOf(widget: HomeWidgetDefinition<ListWidgetSettings>, maxCount = 10): string[] {
  const { HomeRender } = widget;
  render(<HomeRender settings={{ maxCount }} />);
  return within(screen.getByRole('list'))
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '');
}

function pagedList(
  rows: unknown[],
  more: Partial<{ hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError: boolean }> = {},
) {
  return {
    data: { rows },
    isLoading: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    ...more,
  };
}

afterEach(() => {
  m.can = true;
  m.canAny = true;
});

describe('every list widget', () => {
  it('defaults to ten rows and offers 5, 10 or 20', () => {
    expect(weldadsCampaignsWidget.defaultSettings).toEqual({ maxCount: 10 });
    expect(weldadsCampaignsWidget.schema.safeParse({ maxCount: 20 }).success).toBe(true);
    expect(weldadsCampaignsWidget.schema.safeParse({ maxCount: 7 }).success).toBe(false);
  });

  it('shows a skeleton while loading and the empty state without rows', () => {
    m.docs = { data: undefined, isLoading: true };
    const { unmount } = render(<welddocsRecentWidget.HomeRender settings={{ maxCount: 5 }} />);
    expect(screen.getByText('loading docs')).toBeInTheDocument();
    unmount();
    m.docs = loaded([]);
    render(<welddocsRecentWidget.HomeRender settings={{ maxCount: 5 }} />);
    expect(screen.getByText('empty docs')).toBeInTheDocument();
  });
});

describe('recent Docs, Sheets, Boards and Slides', () => {
  it('lists files newest first, cut to the row count', () => {
    m.docs = loaded([
      { id: 'd1', name: 'Plan', updatedAt: Date.parse('2026-01-01') },
      { id: 'd2', name: '', updatedAt: Date.parse('2026-03-01') },
      { id: 'd3', name: 'Old', updatedAt: Date.parse('2025-01-01') },
    ]);
    const rows = rowsOf(welddocsRecentWidget, 5);
    expect(rows[0]).toContain('Untitled');
    expect(rows[0]).toContain('/welddocs/d2');
    expect(rows.map((r) => r.split(' | ')[0])).toEqual(['Untitled', 'Plan', 'Old']);
  });

  it('opens a project whiteboard inside its WeldFlow project', () => {
    m.boards = loaded([
      { id: 'b1', name: 'Roadmap', updatedAt: 2, projectId: 'prj_1' },
      { id: 'b2', name: 'Loose', updatedAt: 1 },
    ]);
    const rows = rowsOf(weldboardRecentWidget);
    expect(rows[0]).toContain('/weldflow/project/prj_1/whiteboard/b1');
    expect(rows[1]).toContain('/weldboard/b2');
  });

  it('links sheets and decks to their editors', () => {
    m.sheets = loaded([{ id: 's1', name: 'Budget', updatedAt: 1 }]);
    expect(rowsOf(weldsheetsRecentWidget)[0]).toContain('/weldsheets/s1');
  });

  it('links decks to the slides editor', () => {
    m.decks = loaded([{ id: 'k1', name: 'Pitch', updatedAt: 1 }]);
    expect(rowsOf(weldslidesRecentWidget)[0]).toContain('/weldslides/k1');
  });
});

describe('WeldAds campaigns', () => {
  it('puts running campaigns first, with what they spent', () => {
    m.ads = loaded({
      data: [
        { id: 'a1', name: 'Winter', status: 'PAUSED', accountName: 'Acme', metrics: { spend: 0 }, currency: 'EUR' },
        { id: 'a2', name: '', status: 'ACTIVE', metrics: { spend: 12.5 }, currency: 'EUR' },
      ],
    });
    const [first, second] = rowsOf(weldadsCampaignsWidget);
    expect(first).toMatch(/^Untitled \| Active \| success \| .*12[.,]50/);
    expect(second).toBe('Winter | Acme | Paused | neutral | — | /weldads/campaigns');
  });
});

describe('WeldAgent agents', () => {
  it('shows each agent with its state, the one that ran last first', () => {
    m.agents = loaded([
      { id: 'ag1', name: 'Helper', status: 'active', systemPrompt: 'Help', lastRunAt: '2026-01-01T10:00:00Z', updatedAt: PAST },
      { id: 'ag2', name: 'New', status: 'draft', systemPrompt: '', lastRunAt: null, updatedAt: '2026-02-01T10:00:00Z' },
    ]);
    const rows = rowsOf(weldagentAgentsWidget);
    expect(rows[0]).toContain('New | Needs setup | warning');
    expect(rows[1]).toContain('Helper | Active | success');
    expect(rows[1]).toContain('/agents/ag1');
  });

  it('is not loading for someone who may not read agents', () => {
    m.can = false;
    m.agents = { data: undefined, isLoading: true };
    render(<weldagentAgentsWidget.HomeRender settings={{ maxCount: 5 }} />);
    expect(screen.getByText('empty agents')).toBeInTheDocument();
  });
});

describe('WeldBooks', () => {
  it('sorts by due date, rows without one last', () => {
    expect(byDue([{ dueDate: null }, { dueDate: '2026-02-01' }, { dueDate: '2026-01-01' }])).toEqual([
      { dueDate: '2026-01-01' },
      { dueDate: '2026-02-01' },
      { dueDate: null },
    ]);
  });

  it('shows the longest overdue invoice first', () => {
    m.invoices = pagedList([
      { id: 'i1', contactName: 'Acme', invoiceNumber: 'INV-1', dueDate: '2026-11-01', balanceDue: 100, currency: 'EUR' },
      { id: 'i2', contactName: '', dueDate: '2026-10-01', total: 50, currency: 'EUR' },
    ]);
    const rows = rowsOf(weldbooksOverdueWidget);
    expect(rows[0]).toContain('Untitled');
    expect(rows[0]).toContain('danger');
    expect(rows[1]).toContain('Acme | INV-1');
    expect(rows[1]).toContain('/weldbooks/invoices?stack=invoice:i1');
  });

  it('asks for each open status and lists the first bill due on top', () => {
    m.bills = {
      approved: pagedList([{ id: 'b1', contactName: 'Supplier', billNumber: 'B-1', dueDate: FUTURE, balanceDue: 10, currency: 'EUR' }]),
      partial: pagedList([]),
      overdue: pagedList([{ id: 'b2', contactName: 'Late Ltd', dueDate: PAST, total: 20, currency: 'EUR' }]),
    };
    const rows = rowsOf(weldbooksBillsWidget);
    expect(rows[0]).toContain('Late Ltd');
    expect(rows[0]).toContain('danger');
    expect(rows[1]).toContain('Supplier | B-1');
    expect(rows[1]).toContain('neutral');
    expect(rows[1]).toContain('/weldbooks/bills?stack=bill:b1');
  });

  it('keeps loading pages until the list ends, up to the row limit', () => {
    const more = pagedList([{ id: 'x' }], { hasNextPage: true });
    renderHook(() => useEveryPage(more));
    expect(more.fetchNextPage).toHaveBeenCalledTimes(1);

    const busy = pagedList([{ id: 'x' }], { hasNextPage: true, isFetchingNextPage: true });
    renderHook(() => useEveryPage(busy));
    expect(busy.fetchNextPage).not.toHaveBeenCalled();

    const full = pagedList(Array.from({ length: MAX_ROWS }, (_, i) => ({ id: String(i) })), { hasNextPage: true });
    renderHook(() => useEveryPage(full));
    expect(full.fetchNextPage).not.toHaveBeenCalled();
  });

  it('stops asking for pages once one fails', () => {
    const list = pagedList([{ id: 'x' }], { hasNextPage: true });
    const { rerender } = renderHook((state) => useEveryPage(state), { initialProps: list });
    expect(list.fetchNextPage).toHaveBeenCalledTimes(1);
    // The request runs, then fails: the list is no longer fetching, and has no more rows.
    rerender({ ...list, isFetchingNextPage: true });
    rerender({ ...list, isFetchingNextPage: false, isFetchNextPageError: true });
    expect(list.fetchNextPage).toHaveBeenCalledTimes(1);
  });
});

describe('WeldBound campaigns', () => {
  it('shows the open rate of a sent campaign and opens its report; a draft opens the editor', () => {
    m.bound = loaded({
      pages: [
        {
          data: [
            { id: 'c1', name: 'News', status: 'sent', deliveredCount: 200, openedCount: 50, subject: 'Hi', finishedAt: '2026-01-02T00:00:00Z', updatedAt: PAST },
            { id: 'c2', name: '', status: 'draft', deliveredCount: 0, openedCount: 0, subject: 'Hello', updatedAt: PAST },
          ],
        },
      ],
    });
    const [sent, draft] = rowsOf(weldboundCampaignsWidget);
    expect(sent).toContain('News | 25% opened | Sent | success');
    expect(sent).toContain('/weldbound/campaigns/c1/report');
    expect(draft).toContain('Untitled | Hello | Draft | neutral');
    expect(draft).toMatch(/\/weldbound\/campaigns\/c2$/);
  });
});

describe('WeldCalendar upcoming', () => {
  it('lists the coming events in order, without cancelled or finished ones', () => {
    m.calendar = loaded({
      data: [
        { id: 'e2', title: 'Review', startTime: later(3), endTime: later(3), location: 'Room 1' },
        { id: null, title: '', allDay: true, startTime: later(1) },
        { id: 'e3', title: 'Cancelled', status: 'cancelled', startTime: later(2), endTime: later(2) },
        { id: 'e4', title: 'Done', startTime: later(-2), endTime: later(-2) },
      ],
    });
    const rows = rowsOf(weldcalendarUpcomingWidget);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatch(/^Untitled \| .* \| \/weldcalendar\?date=\d{4}-\d{2}-\d{2}$/);
    expect(rows[1]).toContain('Review | Room 1');
    expect(rows[1]).toMatch(/eventId=e2$/);
  });
});

describe('WeldData lead lists', () => {
  it('shows how many leads each list holds, the one changed last first', () => {
    m.leadLists = loaded({
      data: [
        { id: 'l1', name: 'Leads', leadCount: 1, updatedAt: '2026-01-01T00:00:00Z' },
        { id: 'l2', name: '', leadCount: 3, updatedAt: '2026-02-01T00:00:00Z' },
      ],
    });
    const rows = rowsOf(welddataListsWidget);
    expect(rows[0]).toContain('Untitled | 3 leads');
    expect(rows[1]).toContain('Leads | 1 lead');
    expect(rows[1]).toContain('/welddata/lists/l1');
  });
});

describe('WeldForms responses', () => {
  it('shows the response count of each published form, answered last first', () => {
    m.forms = { forms: [
      { id: 'f1', title: 'Survey', status: 'published', responseCount: 1, lastResponseAt: '2026-01-01T00:00:00Z' },
      { id: 'f2', title: 'Signup', status: 'published', responseCount: 4, lastResponseAt: '2026-02-01T00:00:00Z' },
    ], isLoading: false };
    const rows = rowsOf(weldformsResponsesWidget);
    expect(rows[0]).toContain('Signup | 4 responses | Published | success');
    expect(rows[1]).toContain('Survey | 1 response');
    expect(rows[1]).toContain('/weldforms/f1/results');
  });
});

describe('WeldHR', () => {
  it('lists pending leave requests, the first to start on top', () => {
    m.leave = loaded([
      { id: 'r1', employeeName: 'Ann', leaveTypeName: 'Holiday', days: 1, startDate: '2026-12-22' },
      { id: 'r2', employeeName: 'Bob', days: 3, startDate: '2026-12-21' },
    ]);
    const rows = rowsOf(weldhrLeaveRequestsWidget);
    expect(rows[0]).toContain('Bob | 3 days');
    expect(rows[1]).toContain('Ann | Holiday | 1 day');
    expect(rows[1]).toContain('/weldhr/leave');
  });

  it('lists who is off today', () => {
    m.hrDashboard = loaded({ today: { onLeave: [{ employeeId: 'emp_1', employeeName: 'Ann', leaveTypeName: 'Sick', endDate: '2026-12-23' }] } });
    const rows = rowsOf(weldhrOffTodayWidget);
    expect(rows[0]).toContain('Ann | Sick');
    expect(rows[0]).toContain('/weldhr/employees/emp_1');
    expect(m.hrDashboardOptions).toEqual({ enabled: true });
  });

  it('does not ask for the dashboard without a permission it accepts', () => {
    m.canAny = false;
    m.hrDashboard = { data: undefined, isLoading: true };
    render(<weldhrOffTodayWidget.HomeRender settings={{ maxCount: 5 }} />);
    expect(m.hrDashboardOptions).toEqual({ enabled: false });
    expect(screen.getByText('empty off-today')).toBeInTheDocument();
  });
});

describe('WeldKnow recent pages', () => {
  it('lists the pages changed last in the spaces the person is in', () => {
    m.pageTree = loaded({
      data: [
        { id: 'p1', title: 'Guide', spaceId: 's1', updatedAt: '2026-01-01T00:00:00Z' },
        { id: 'p2', title: 'Not mine', spaceId: 's2', updatedAt: '2026-02-01T00:00:00Z' },
        { id: 'p3', title: '', spaceId: 's3', updatedAt: '2026-03-01T00:00:00Z' },
      ],
    });
    m.spaces = loaded({
      data: [
        { id: 's1', name: 'Mine', kind: 'personal' },
        { id: 's2', name: 'Open team', kind: 'team', isMember: false },
        { id: 's3', name: 'My team', kind: 'team', isMember: true },
      ],
    });
    const rows = rowsOf(weldknowRecentWidget);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('Untitled | My team');
    expect(rows[1]).toContain('Guide | Mine');
    expect(rows[1]).toContain('/weldknow/page/p1');
  });
});

describe('WeldPanel top pages', () => {
  it('lists the most visited pages of the current project', () => {
    m.project = { project: { id: 'prj', name: 'Website' }, isLoading: false };
    m.panel = loaded({ result: { topPages: [{ value: '/pricing', visitors: 12 }] } });
    expect(rowsOf(weldpanelTopPagesWidget)[0]).toBe('/pricing | Website | 12 | /weldpanel');
  });
});

describe('WeldReach campaigns', () => {
  it('shows how many were sent and replied', () => {
    m.reach = { campaigns: [{ id: 'c1', name: 'Q1', stats: { sent: 10, replied: 2 }, updatedAt: PAST }], isLoading: false };
    const [row] = rowsOf(weldreachCampaignsWidget);
    expect(row).toContain('Q1 | 10 sent · 2 replied');
    expect(row).toContain('/weldreach/campaigns/c1');
  });
});

describe('WeldSign', () => {
  it('lists requests to sign, with who sent them', () => {
    m.envelopes = {
      action_required: { envelopes: [{ id: 'e1', title: 'NDA', senderName: 'Eve', expiresAt: FUTURE }], isLoading: false },
    };
    expect(rowsOf(weldsignActionWidget)[0]).toContain('NDA | From Eve');
  });

  it('lists requests out for signature, with how many have signed', () => {
    m.envelopes = {
      in_progress: { envelopes: [{ id: 'e2', title: '', recipients: { signed: 1, signers: 3 }, sentAt: PAST }], isLoading: false },
    };
    const [row] = rowsOf(weldsignOutWidget);
    expect(row).toContain('Untitled | 1 of 3 signed');
    expect(row).toContain('/weldsign/e2');
  });
});

describe('WeldSocial', () => {
  it('lists scheduled posts, the next one first, with the accounts they go to', () => {
    m.socialAccounts = loaded({ data: [{ id: 'acc1', name: 'LinkedIn' }] });
    m.socialPosts = {
      scheduled: loaded({
        data: [
          { id: 'p2', content: 'Later post', scheduledAt: '2026-12-25T10:00:00Z', targetAccountIds: ['acc1'] },
          { id: 'p1', title: 'Sooner', scheduledAt: '2026-12-21T10:00:00Z' },
        ],
      }),
    };
    const rows = rowsOf(weldsocialUpcomingWidget);
    expect(rows[0]).toMatch(/^Sooner \| /);
    expect(rows[1]).toMatch(/^Later post \| LinkedIn \| /);
    expect(rows[1]).toContain('/social/queue');
  });

  it('lists posts waiting for approval', () => {
    m.socialAccounts = loaded({ data: [] });
    m.socialPosts = { pending_approval: loaded({ data: [{ id: 'p3', title: '', content: '', createdAt: '2026-12-01T10:00:00Z' }] }) };
    const [row] = rowsOf(weldsocialApprovalsWidget);
    expect(row).toMatch(/^Untitled \| /);
    expect(row).toContain('/social/approvals');
  });
});

describe('WeldStash', () => {
  it('lists low stock with what is still available', () => {
    m.stock = loaded({ data: [{ productId: 'pr 1', productName: 'Bolt', productSku: 'B-1', warehouseName: 'Main', quantityAvailable: 3 }] });
    const [row] = rowsOf(weldstashLowStockWidget);
    expect(row).toBe('Bolt | B-1 · Main | 3 | /weldstash/products?stack=product:pr%201');
  });

  it('lists pending pick lists with how much is picked', () => {
    m.pickLists = loaded({ pages: [{ data: [{ id: 'pl1', pickListNumber: 'PL-1', status: 'pending', pickedItems: 1, totalItems: 4, createdAt: PAST }] }] });
    const [row] = rowsOf(weldstashPickListsWidget);
    expect(row).toContain('PL-1 | 1 of 4 picked | Pending | neutral');
    expect(row).toContain('/weldstash/pick-lists?stack=pick-list:pl1');
  });
});
