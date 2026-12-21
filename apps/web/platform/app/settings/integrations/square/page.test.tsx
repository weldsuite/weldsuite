import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import type { ConnectorCatalogEntry, ConnectorConnection } from '@/hooks/queries/use-connector-queries';

vi.mock('@/lib/i18n/provider', async () => {
  const locale = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: locale.en, language: 'en', format: interpolate }) };
});

const mocks = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  catalog: { data: undefined as { data: unknown[] } | undefined, isLoading: false },
  connect: { mutate: vi.fn(), isPending: false },
  disconnect: { mutate: vi.fn(), isPending: false },
  permissions: { canAny: vi.fn(() => true), isLoading: false },
}));

vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => mocks.permissions }));
vi.mock('@/components/settings', () => ({
  IntegrationDetailLayout: (props: { name: string; connected: boolean; category: string; children: ReactNode }) => (
    <section aria-label={props.name} data-connected={props.connected} data-category={props.category}>
      {props.children}
    </section>
  ),
}));
vi.mock('@/hooks/queries/use-connector-queries', () => ({
  useConnectorCatalog: () => mocks.catalog,
  useConnectConnector: () => mocks.connect,
  useDisconnectConnector: () => mocks.disconnect,
}));

import SquareSettingsPage from './page';

const ts = en.settings.integrations.square;
const tc = en.settings.integrations.connectors;

function connection(overrides: Partial<ConnectorConnection> = {}): ConnectorConnection {
  return {
    id: 'cc_1',
    provider: 'square',
    label: 'Square',
    displayName: 'Studio Fit',
    status: 'active',
    externalAccountId: 'MERCHANT1',
    connectedAt: '2026-12-20T10:00:00Z',
    ...overrides,
  } as ConnectorConnection;
}

function square(connections: ConnectorConnection[] = []): ConnectorCatalogEntry {
  return {
    provider: 'square',
    label: 'Square',
    description: '',
    category: 'payments',
    icon: 'credit-card',
    auth: { kind: 'api_key', fields: [] },
    syncs: [],
    connections,
    connectionCount: connections.length,
  };
}

beforeEach(() => {
  mocks.catalog.data = { data: [square()] };
  mocks.catalog.isLoading = false;
  mocks.permissions.canAny.mockReturnValue(true);
  mocks.connect.isPending = false;
  mocks.disconnect.isPending = false;
});

afterEach(() => vi.clearAllMocks());

describe('SquareSettingsPage', () => {
  it('says Square is not offered when the catalog lacks it', () => {
    mocks.catalog.data = { data: [] };
    render(<SquareSettingsPage />);
    expect(screen.getByText(en.settings.integrations.list.noneOfferedTitle)).toBeInTheDocument();
  });

  it('connects a Sandbox token without syncs', () => {
    render(<SquareSettingsPage />);
    expect(screen.getByRole('region', { name: ts.title })).toHaveAttribute('data-connected', 'false');
    expect(screen.getByText(ts.notConnected)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(ts.tokenLabel), { target: { value: '  EAAA-sandbox  ' } });
    fireEvent.click(screen.getByRole('radio', { name: ts.sandbox }));
    fireEvent.click(screen.getByRole('button', { name: ts.connect }));

    expect(mocks.connect.mutate).toHaveBeenCalledWith(
      { provider: 'square', credentials: { accessToken: 'EAAA-sandbox', environment: 'sandbox' }, enabledSyncs: [] },
      expect.any(Object),
    );
    const options = mocks.connect.mutate.mock.calls[0][1] as { onSuccess: () => void; onError: (err: unknown) => void };
    options.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith(ts.connected);
    options.onError(new Error('network'));
    expect(mocks.toast.error).toHaveBeenCalledWith(ts.connectFailed);
  });

  it('defaults to production', () => {
    render(<SquareSettingsPage />);
    fireEvent.change(screen.getByLabelText(ts.tokenLabel), { target: { value: 'EAAA-live' } });
    fireEvent.click(screen.getByRole('button', { name: ts.connect }));
    expect(mocks.connect.mutate.mock.calls[0][0]).toMatchObject({
      credentials: { accessToken: 'EAAA-live', environment: 'production' },
    });
  });

  it('shows the connected seller and hides the form until the token is replaced', () => {
    mocks.catalog.data = { data: [square([connection()])] };
    render(<SquareSettingsPage />);
    expect(screen.getByRole('region', { name: ts.title })).toHaveAttribute('data-connected', 'true');
    expect(screen.getByText('Studio Fit')).toBeInTheDocument();
    expect(screen.getByText('Seller ID MERCHANT1')).toBeInTheDocument();
    expect(screen.queryByLabelText(ts.tokenLabel)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: ts.replaceToken }));
    expect(screen.getByLabelText(ts.tokenLabel)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: ts.cancel }));
    expect(screen.queryByLabelText(ts.tokenLabel)).not.toBeInTheDocument();
  });

  it('marks the newest of several accounts as the one in use', () => {
    mocks.catalog.data = {
      data: [
        square([
          connection({ id: 'old', displayName: 'Old shop', connectedAt: '2026-01-01T00:00:00Z' }),
          connection({ id: 'new', displayName: 'New shop', connectedAt: '2026-12-01T00:00:00Z' }),
        ]),
      ],
    };
    render(<SquareSettingsPage />);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('New shop');
    expect(items[0]).toHaveTextContent(ts.inUse);
    expect(items[1]).not.toHaveTextContent(ts.inUse);
  });

  it('asks for a new token when Square refused the old one', () => {
    mocks.catalog.data = { data: [square([connection({ status: 'auth_error' })])] };
    render(<SquareSettingsPage />);
    expect(screen.getByText(ts.authError)).toBeInTheDocument();
  });

  it('asks for no token when only an older account was refused', () => {
    mocks.catalog.data = {
      data: [
        square([
          connection({ id: 'old', status: 'auth_error', connectedAt: '2026-01-01T00:00:00Z' }),
          connection({ id: 'new', status: 'active', connectedAt: '2026-12-01T00:00:00Z' }),
        ]),
      ],
    };
    render(<SquareSettingsPage />);
    expect(screen.queryByText(ts.authError)).not.toBeInTheDocument();
  });

  it('disconnects after confirmation', () => {
    mocks.catalog.data = { data: [square([connection()])] };
    render(<SquareSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: tc.disconnect }));
    expect(screen.getByText(ts.disconnectTitle)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: tc.disconnect });
    fireEvent.click(buttons[buttons.length - 1]);
    expect(mocks.disconnect.mutate).toHaveBeenCalledWith('cc_1', expect.any(Object));
    const options = mocks.disconnect.mutate.mock.calls[0][1] as { onSuccess: () => void; onError: () => void };
    options.onSuccess();
    expect(mocks.toast.success).toHaveBeenCalledWith(ts.disconnected);
    options.onError();
    expect(mocks.toast.error).toHaveBeenCalledWith(ts.disconnectFailed);
  });

  it('shows no form to someone who may not connect', () => {
    mocks.permissions.canAny.mockReturnValue(false);
    render(<SquareSettingsPage />);
    expect(screen.getByText(ts.noPermission)).toBeInTheDocument();
    expect(screen.queryByLabelText(ts.tokenLabel)).not.toBeInTheDocument();
  });
});
