import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  connections: [] as unknown[],
  connect: vi.fn(async () => ({ data: {} })),
  update: vi.fn(),
}));

vi.mock('@/hooks/queries/use-integration-queries', () => ({
  useIntegrationConnections: () => ({ data: { data: mocks.connections }, isLoading: false }),
  useConnectProvider: () => ({ mutateAsync: mocks.connect, isPending: false }),
  useDisconnectIntegration: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTriggerSync: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useIntegrationSyncLogs: () => ({ data: { data: [] } }),
  useUpdateConnectionSettings: () => ({ mutate: mocks.update }),
}));
vi.mock('@/hooks/queries/use-outside-eu-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-outside-eu-queries')>()),
  useOutsideEuServices: () => ({ data: undefined }),
  useOutsideEuServiceFor: () => null,
  useOutsideEuSwitchedOff: () => false,
}));
vi.mock('@/hooks/use-personal-workspace', () => ({ usePersonalWorkspace: () => ({ isPersonal: false }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { I18nProvider } from '@weldsuite/i18n/provider';
import HubSpotSettingsPage from './page';

const show = () => render(<I18nProvider><HubSpotSettingsPage /></I18nProvider>);

afterEach(() => {
  cleanup();
  mocks.connections = [];
  vi.clearAllMocks();
});

describe('HubSpotSettingsPage', () => {
  it('starts the sign-in at HubSpot', () => {
    show();
    fireEvent.click(screen.getAllByRole('button', { name: 'Connect HubSpot' })[0]);
    expect(mocks.connect).toHaveBeenCalledWith({
      provider: 'hubspot',
      redirectUri: `${window.location.origin}/settings/integrations/hubspot/callback`,
    });
  });

  it('chooses what comes in, and offers no direction or field mappings', () => {
    mocks.connections = [{
      id: 'intc_1', provider: 'hubspot', name: 'HubSpot', status: 'active', direction: 'inbound',
      companiesSynced: 2, peopleSynced: 3, opportunitiesSynced: 4, lastSyncAt: null, lastError: null,
      connectedAt: '2026-12-30T10:00:00Z', syncSettings: { syncOpportunities: true },
    }];
    show();
    fireEvent.click(screen.getByRole('switch', { name: 'Deals' }));
    expect(mocks.update).toHaveBeenCalledWith({ connectionId: 'intc_1', syncSettings: { syncOpportunities: false } });
    expect(screen.queryByText('Field Mappings')).toBeNull();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
  });
});
