import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const api = vi.hoisted(() => ({ logs: [] as unknown[], sync: vi.fn() }));
vi.mock('@/hooks/queries/use-integration-queries', () => ({
  useIntegrationSyncLogs: () => ({ data: { data: api.logs } }),
  useTriggerSync: () => ({ mutateAsync: api.sync, isPending: false }),
}));

import { en } from '@weldsuite/i18n/locales/en';
import { CalendarSyncDetails } from './calendar-sync-details';

const copy = en.settings.integrations.googleCalendar;
type Connection = ComponentProps<typeof CalendarSyncDetails>['connection'];

const show = (connection: Partial<Connection> = {}) =>
  render(
    <CalendarSyncDetails
      connection={{ id: 'intc_1', status: 'active', lastSyncAt: null, lastError: null, ...connection } as Connection}
    />,
  );
const log = (fields: Record<string, unknown>) => ({
  itemsCreated: 0,
  itemsUpdated: 0,
  itemsFailed: 0,
  errorMessage: null,
  createdAt: '2020-03-04T10:00:00Z',
  ...fields,
});

beforeEach(() => {
  api.logs = [];
  vi.clearAllMocks();
});

describe('CalendarSyncDetails', () => {
  it('starts at zero before the first sync', () => {
    show();
    expect(screen.getAllByText('0')).toHaveLength(2);
    expect(screen.getByText(copy.never)).toBeInTheDocument();
    expect(screen.queryByText(copy.recentActivity)).toBeNull();
  });

  it('shows the figures and names the year of an older sync', () => {
    show({ eventsSynced: 41, calendarsSynced: 3, lastSyncAt: '2020-03-04T10:00:00Z' });
    expect(screen.getByText('41')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText(/2020/)).toBeInTheDocument();
  });

  it('syncs on request, and says when it could not start', async () => {
    api.sync.mockResolvedValueOnce({});
    show();
    const button = screen.getByRole('button', { name: copy.syncNow });
    fireEvent.click(button);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(copy.messages.syncStarted));
    expect(api.sync).toHaveBeenCalledWith('intc_1');

    api.sync.mockRejectedValueOnce(new Error('Already syncing'));
    fireEvent.click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Already syncing'));

    api.sync.mockRejectedValueOnce(null);
    fireEvent.click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.messages.syncFailed));
  });

  it('offers no second sync while one runs', () => {
    show({ status: 'syncing' });
    expect(screen.getByRole('button', { name: copy.syncingButton })).toBeDisabled();
  });

  it('lists what started each sync and how it ended', () => {
    api.logs = [
      log({ id: '1', status: 'completed', triggeredBy: 'manual', itemsCreated: 2, itemsUpdated: 5, itemsFailed: 1 }),
      log({ id: '2', status: 'completed', triggeredBy: 'scheduled', itemsCreated: 7 }),
      log({ id: '3', status: 'failed', triggeredBy: 'webhook', errorMessage: 'Token expired' }),
      log({ id: '4', status: 'running', triggeredBy: 'connect', createdAt: null }),
      log({ id: '5', status: 'pending', triggeredBy: 'manual', createdAt: new Date().toISOString() }),
    ];
    show({ lastSyncAt: '2020-03-04T10:00:00Z' });
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText(copy.manualSync)).toBeInTheDocument();
    expect(within(rows[0]).getByText(/2 created, 5 updated, 1 failed/)).toBeInTheDocument();
    expect(within(rows[1]).getByText(copy.scheduledSync)).toBeInTheDocument();
    expect(within(rows[1]).queryByText(/failed/)).toBeNull();
    expect(within(rows[2]).getByText(copy.webhookUpdate)).toBeInTheDocument();
    expect(within(rows[2]).getByText('Token expired')).toBeInTheDocument();
    expect(within(rows[3]).getByText(copy.sync)).toBeInTheDocument();
    expect(within(rows[3]).getByText(copy.never)).toBeInTheDocument();
    expect(rows).toHaveLength(5);
  });
});
