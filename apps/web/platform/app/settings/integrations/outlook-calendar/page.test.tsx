import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/hooks/queries/use-outside-eu-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-outside-eu-queries')>()),
  useOutsideEuServices: () => ({ data: undefined }),
  useOutsideEuServiceFor: () => null,
  useOutsideEuSwitchedOff: () => false,
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/use-personal-workspace', () => ({ usePersonalWorkspace: () => ({ isPersonal: false }) }));
vi.mock('@/components/outside-eu/outside-eu-notice', () => ({
  OutsideEuSwitchedOff: ({ code }: { code: string }) => <p>switched off outside the EU: {code}</p>,
}));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const api = vi.hoisted(() => ({
  connections: [] as unknown[],
  connect: vi.fn(),
  sync: vi.fn(),
}));
vi.mock('@/hooks/queries/use-integration-queries', () => ({
  useIntegrationConnections: () => ({ data: { data: api.connections }, isLoading: false }),
  useIntegrationSyncLogs: () => ({ data: undefined }),
  useConnectProvider: () => ({ mutateAsync: api.connect, isPending: false }),
  useDisconnectIntegration: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTriggerSync: () => ({ mutateAsync: api.sync, isPending: false }),
}));

import { en } from '@weldsuite/i18n/locales/en';
import OutlookCalendarSettingsPage from './page';

const copy = en.settings.integrations.outlookCalendar;

beforeEach(() => {
  api.connections = [];
  vi.clearAllMocks();
});

describe('Settings → Integrations → Outlook Calendar', () => {
  it('asks the server for the authorize URL with its own return page', async () => {
    api.connect.mockResolvedValue({ data: { authorizeUrl: '', state: 's' } });
    render(<OutlookCalendarSettingsPage />);
    expect(screen.getByText('switched off outside the EU: microsoft_calendar')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: copy.connectButton }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.messages.connectFailed));
    expect(api.connect).toHaveBeenCalledWith({
      provider: 'microsoft_calendar',
      redirectUri: `${window.location.origin}/settings/integrations/outlook-calendar/callback`,
    });
  });

  it('shows the last error of a connected calendar and syncs on request', async () => {
    api.connections = [
      { id: 'intc_google', provider: 'google_calendar', status: 'active' },
      { id: 'intc_ms', provider: 'microsoft_calendar', status: 'error', lastSyncAt: null, lastError: 'Token expired' },
    ];
    render(<OutlookCalendarSettingsPage />);
    expect(screen.getByText('Token expired')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.settings.integrations.googleCalendar.syncNow }));
    await waitFor(() => expect(api.sync).toHaveBeenCalledWith('intc_ms'));
  });
});
