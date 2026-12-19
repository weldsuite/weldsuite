import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@weldsuite/api-client';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock('sonner', () => ({ toast }));
const connect = vi.hoisted(() => ({ mutateAsync: vi.fn() }));
vi.mock('@/hooks/queries/use-integration-queries', () => ({
  useIntegrationConnections: () => ({ data: { data: [] }, isLoading: false }),
  useIntegrationSyncLogs: () => ({ data: undefined }),
  useConnectProvider: () => ({ mutateAsync: connect.mutateAsync, isPending: false }),
  useDisconnectIntegration: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTriggerSync: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/components/outside-eu/outside-eu-notice', () => ({
  OutsideEuNotice: ({ services }: { services: string[] }) => <p>outside the EU: {services.join(', ')}</p>,
}));
vi.mock('../workflow/workflow-connection-section', () => ({
  WorkflowConnectionSection: ({ type }: { type: string }) => <p>workflow actions for {type}</p>,
}));

import { en } from '@weldsuite/i18n/locales/en';
import { setRuntimeConfig } from '@/lib/runtime-config';
import GoogleCalendarSettingsPage from './page';

const copy = en.settings.integrations.googleCalendar;
const connectButton = () => screen.queryByRole('button', { name: copy.connectButton });

/** The EU install: the CRM sync and the other integrations stay off. */
function euInstall(unavailableFeatures: string[]) {
  setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'calendar'], unavailableFeatures });
}

afterEach(() => {
  setRuntimeConfig(null);
  connect.mutateAsync.mockReset();
  toast.error.mockReset();
});

describe('Settings → Integrations → Google Calendar', () => {
  it('offers the calendar sync where the install has its OAuth client, whatever integration-sync says', () => {
    euInstall(['integration-sync']);
    render(<GoogleCalendarSettingsPage />);
    expect(connectButton()).toBeInTheDocument();
    expect(screen.getByText(copy.connectDescription)).toBeInTheDocument();
    expect(screen.getByText('outside the EU: google_calendar')).toBeInTheDocument();
    expect(screen.getByText('workflow actions for google_calendar')).toBeInTheDocument();
  });

  it('keeps only the workflow connection while the install has no Google OAuth client', () => {
    euInstall(['integration-sync', 'google-calendar-sync']);
    render(<GoogleCalendarSettingsPage />);
    expect(connectButton()).toBeNull();
    expect(screen.getByText('workflow actions for google_calendar')).toBeInTheDocument();
  });

  it('asks the server for the authorize URL with its own return page', async () => {
    euInstall(['integration-sync']);
    connect.mutateAsync.mockResolvedValue({ data: { authorizeUrl: '', state: 's' } });
    render(<GoogleCalendarSettingsPage />);
    fireEvent.click(connectButton() as HTMLElement);
    await waitFor(() => expect(connect.mutateAsync).toHaveBeenCalled());
    expect(connect.mutateAsync).toHaveBeenCalledWith({
      provider: 'google_calendar',
      redirectUri: `${window.location.origin}/settings/integrations/google-calendar/callback`,
    });
    // No authorize URL came back: nothing to leave for.
    expect(toast.error).toHaveBeenCalledWith(copy.messages.connectFailed);
  });

  it("says why the server refused to start the connection", async () => {
    euInstall(['integration-sync']);
    const message =
      'Google is outside the EU and is switched off for this workspace. A workspace admin can switch it on under Services outside the EU in Settings.';
    connect.mutateAsync.mockRejectedValue(
      new ApiError(message, 403, { error: { code: 'OUTSIDE_EU_SERVICE_OFF', message } }),
    );
    render(<GoogleCalendarSettingsPage />);
    fireEvent.click(connectButton() as HTMLElement);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
  });

  it('falls back to the generic message on a bare server error', async () => {
    euInstall(['integration-sync']);
    connect.mutateAsync.mockRejectedValue(
      new ApiError('Internal server error', 500, { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } }),
    );
    render(<GoogleCalendarSettingsPage />);
    fireEvent.click(connectButton() as HTMLElement);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(copy.messages.connectFailed));
  });
});
