import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';
import type { LiveBlockType, LiveTable } from '@weldsuite/app-api-client/schemas/live-blocks';

const state = vi.hoisted(() => ({
  permissions: new Set<string>(),
  handlers: new Map<string, Set<() => void>>(),
}));

const api = vi.hoisted(() => ({
  liveBlocks: { crmList: vi.fn(), sheetTable: vi.fn() },
  weldpanel: { reports: { get: vi.fn(), list: vi.fn() }, projects: { list: vi.fn() } },
  sheets: { list: vi.fn(), dataSources: vi.fn() },
  get: vi.fn(),
}));

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => api,
  useAppApiClient: () => ({ getClient: async () => ({ get: api.get }) }),
}));

const realtime = vi.hoisted(() => ({
  on: vi.fn(),
  onResyncRequired: () => () => {},
}));
vi.mock('@weldsuite/realtime/react', () => ({ useWorkspaceClientMaybe: () => realtime }));

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => state.permissions.has(permission) }),
}));
vi.mock('@/hooks/use-is-app-installed', () => ({ useIsAppInstalled: () => true }));
vi.mock('@/app/weldpanel/components/report-view', () => ({
  ReportView: ({ report }: { report: { name: string } }) => <p>chart of {report.name}</p>,
}));

import { I18nProvider } from '@/lib/i18n/provider';
import { LiveDataBlock } from './live-data-block';

const t = en.liveBlocks;
const LIST = JSON.stringify({ kind: 'crm_list', listId: 'lst_1' });

function companies(overrides: Partial<LiveTable> = {}): LiveTable {
  return {
    title: 'Key accounts',
    objectType: 'companies',
    columns: [
      { key: 'name', label: null, type: 'text' },
      { key: 'phone', label: null, type: 'text' },
    ],
    rows: [{ id: 'cmp_1', cells: ['Acme', null] }],
    totalCount: 1,
    hasMore: false,
    ...overrides,
  };
}

function show(source: string, onSourceChange?: (source: string) => void, type: LiveBlockType = 'crmList') {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  return render(
    <I18nProvider>
      <QueryClientProvider client={client}>
        <LiveDataBlock type={type} source={source} onSourceChange={onSourceChange} />
      </QueryClientProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  state.permissions = new Set(['companies:read', 'sheets:read']);
  state.handlers.clear();
  realtime.on.mockImplementation((topic: string, handler: () => void) => {
    const set = state.handlers.get(topic) ?? new Set();
    state.handlers.set(topic, set.add(handler));
    return () => set.delete(handler);
  });
  api.get.mockResolvedValue({ data: [] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('LiveDataBlock', () => {
  it('shows the rows the reader may see, with links to the records and the list', async () => {
    api.liveBlocks.crmList.mockResolvedValue({ data: companies({ totalCount: 58, hasMore: true }) });
    show(LIST);

    const row = await screen.findByRole('link', { name: 'Acme' });
    expect(row.getAttribute('href')).toBe('/weldcrm/companies?stack=company:cmp_1:panel');
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Name', 'Phone']);
    expect(screen.getByText('Showing the first 1 of 58')).toBeTruthy();
    expect(screen.getByRole('link', { name: t.open }).getAttribute('href')).toBe('/weldcrm/lists/lst_1');
  });

  it('says "no access" to a reader without it, once, and names nothing', async () => {
    api.liveBlocks.crmList.mockRejectedValue(new ApiError('Forbidden', 403));
    show(LIST);

    expect(await screen.findByText(t.noAccessTitle)).toBeTruthy();
    expect(screen.getByRole('region', { name: t.types.crmList })).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    expect(api.liveBlocks.crmList).toHaveBeenCalledTimes(1);
  });

  it('drops the rows on screen when the reader has lost access', async () => {
    api.liveBlocks.crmList.mockResolvedValueOnce({ data: companies() });
    show(LIST);
    await screen.findByText('Acme');

    api.liveBlocks.crmList.mockRejectedValue(new ApiError('Forbidden', 403));
    fireEvent.click(screen.getByRole('button', { name: t.refresh }));
    expect(await screen.findByText(t.noAccessTitle)).toBeTruthy();
    expect(screen.queryByText('Acme')).toBeNull();
    expect(screen.queryByText('Key accounts')).toBeNull();
  });

  it('leaves its buttons out where it cannot be clicked', async () => {
    api.liveBlocks.crmList.mockResolvedValue({ data: companies() });
    const client = new QueryClient();
    render(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <LiveDataBlock type="crmList" source={LIST} onSourceChange={vi.fn()} fill hideActions />
        </QueryClientProvider>
      </I18nProvider>,
    );
    await screen.findByText('Acme');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link', { name: t.open })).toBeNull();
  });

  it('says a deleted source is not available', async () => {
    api.liveBlocks.crmList.mockRejectedValue(new ApiError('Not found', 404));
    show(LIST);
    expect(await screen.findByText(t.unavailable)).toBeTruthy();
  });

  it('offers to try again after a failure', async () => {
    api.liveBlocks.crmList.mockRejectedValue(new Error('offline'));
    show(LIST);
    const retry = await screen.findByRole('button', { name: t.retry });

    api.liveBlocks.crmList.mockResolvedValue({ data: companies() });
    fireEvent.click(retry);
    expect(await screen.findByText('Acme')).toBeTruthy();
  });

  it('fetches again, once, after a burst of events about its records', async () => {
    api.liveBlocks.crmList.mockResolvedValue({ data: companies() });
    show(LIST);
    await screen.findByText('Acme');
    await waitFor(() => expect(state.handlers.get('company')?.size).toBe(1));

    vi.useFakeTimers();
    api.liveBlocks.crmList.mockResolvedValue({ data: companies({ rows: [{ id: 'cmp_2', cells: ['Globex', null] }] }) });
    for (let i = 0; i < 3; i++) state.handlers.get('company')!.forEach((handler) => handler());
    await act(() => vi.advanceTimersByTimeAsync(5100));
    vi.useRealTimers();

    expect(await screen.findByText('Globex')).toBeTruthy();
    expect(api.liveBlocks.crmList).toHaveBeenCalledTimes(2);
  });

  it('draws a saved insight as its chart', async () => {
    api.weldpanel.reports.get.mockResolvedValue({ data: { id: 'rep_1', projectId: 'prj_1', kind: 'funnel', name: 'Signups' } });
    show(JSON.stringify({ kind: 'panel_chart', reportId: 'rep_1' }), undefined, 'panelChart');
    expect(await screen.findByText('chart of Signups')).toBeTruthy();
    expect(screen.getByRole('link', { name: t.open }).getAttribute('href')).toContain('report=rep_1');
  });

  it("shows a custom object's fields, options by their label", async () => {
    api.get.mockImplementation(async (path: string) => {
      if (path.startsWith('/objects/')) {
        return {
          data: [{ id: 'rec_1', title: 'Van 12', fields: { state: 'ok', km: '1200', driver: 'user_1' } }],
          pagination: { totalCount: 1, hasMore: false },
        };
      }
      if (path === '/custom-objects') return { data: [{ slug: 'vans', labelSingular: 'Van', labelPlural: 'Vans' }] };
      return {
        data: [
          { id: 'f1', slug: 'state', name: 'State', fieldType: 'single_select', options: [{ value: 'ok', label: 'In use' }] },
          { id: 'f2', slug: 'km', name: 'Distance', fieldType: 'number' },
          { id: 'f3', slug: 'driver', name: 'Driver', fieldType: 'user_ref' },
        ],
      };
    });
    show(JSON.stringify({ kind: 'object_list', slug: 'vans' }), undefined, 'liveTable');

    expect((await screen.findByRole('link', { name: 'Van 12' })).getAttribute('href')).toBe('/objects/vans/rec_1');
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['Van', 'State', 'Distance']);
    expect(screen.getAllByRole('cell').map((td) => td.textContent)).toEqual(['Van 12', 'In use', '1,200']);
  });

  it('shows nothing to a reader while no source was picked, and asks for a newer version for an unknown one', () => {
    const { container } = show('');
    expect(container.textContent).toBe('');
    cleanup();
    show('{"kind":"from_the_future"}');
    expect(screen.getByText(t.unknown)).toBeTruthy();
  });
});

describe('LiveSourcePicker', () => {
  it('stores a reference only, and lists people lists only to who may read people', async () => {
    api.get.mockResolvedValue({
      data: [
        { id: 'lst_1', name: 'Key accounts', kind: 'company' },
        { id: 'lst_2', name: 'Newsletter', kind: 'person' },
      ],
    });
    const onSourceChange = vi.fn();
    show('', onSourceChange);

    fireEvent.click(await screen.findByText('Key accounts'));
    expect(onSourceChange).toHaveBeenCalledWith(LIST);
    expect(screen.queryByText('Newsletter')).toBeNull();
  });

  it("goes from a spreadsheet to its connected tables", async () => {
    api.sheets.list.mockResolvedValue({ data: [{ id: 'sht_1', name: 'Forecast' }] });
    api.sheets.dataSources.mockResolvedValue({
      data: [{ id: 'src_1', objectType: 'opportunities', definition: { headers: ['Name', 'Amount'] } }],
    });
    const onSourceChange = vi.fn();
    show('', onSourceChange, 'liveTable');

    fireEvent.click(await screen.findByText('Forecast'));
    fireEvent.click(await screen.findByText('Opportunities: Name, Amount'));
    expect(JSON.parse(onSourceChange.mock.calls[0]![0])).toEqual({ kind: 'sheet_table', sheetId: 'sht_1', sourceId: 'src_1' });
  });

  it('groups saved insights by project and says when there are none', async () => {
    api.weldpanel.projects.list.mockResolvedValue({ data: [{ id: 'prj_1', name: 'Website' }] });
    api.weldpanel.reports.list.mockResolvedValue({ data: [{ id: 'rep_1', name: 'Signups' }] });
    const onSourceChange = vi.fn();
    show('', onSourceChange, 'panelChart');
    fireEvent.click(await screen.findByText('Signups'));
    expect(JSON.parse(onSourceChange.mock.calls[0]![0])).toEqual({ kind: 'panel_chart', reportId: 'rep_1' });
    cleanup();

    api.weldpanel.reports.list.mockResolvedValue({ data: [] });
    show('', onSourceChange, 'panelChart');
    expect(await screen.findByText(t.picker.noCharts)).toBeTruthy();
  });

  it('can be reopened and cancelled without changing the source', async () => {
    api.liveBlocks.crmList.mockResolvedValue({ data: companies() });
    const onSourceChange = vi.fn();
    show(LIST, onSourceChange);
    await screen.findByText('Acme');
    fireEvent.click(screen.getByRole('button', { name: t.change }));
    fireEvent.click(await screen.findByRole('button', { name: t.picker.cancel }));
    expect(await screen.findByText('Acme')).toBeTruthy();
    expect(onSourceChange).not.toHaveBeenCalled();
  });
});
