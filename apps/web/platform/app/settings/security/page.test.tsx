import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import {
  DELETE_ACCOUNT_CONFIRMATION,
  type AccountDeletionStatus,
} from '@weldsuite/app-api-client/schemas/account';

vi.mock('@/components/auth/identity-provider-screens', () => ({
  ManagedByIdentityProvider: () => <h2>Managed in WeldID</h2>,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const auth = vi.hoisted(() => ({ signOut: vi.fn() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth }));

const account = vi.hoisted(() => ({ getDeletionStatus: vi.fn(), deleteAccount: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ account }) }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import SecuritySettingsPage from './page';

const td = en.settings.security.deleteAccount;

function status(overrides: Partial<AccountDeletionStatus> = {}): { data: AccountDeletionStatus } {
  return { data: { canDelete: true, blockers: [], workspacesToDelete: [], ...overrides } };
}

describe('SecuritySettingsPage', () => {
  beforeAll(installPointerPolyfills);

  beforeEach(() => {
    vi.clearAllMocks();
    account.deleteAccount.mockResolvedValue({ data: { deleted: true } });
    auth.signOut.mockResolvedValue(undefined);
  });

  it('shows the identity provider notice and the Delete account section', () => {
    renderWithProviders(<SecuritySettingsPage />);

    expect(screen.getByRole('heading', { name: 'Managed in WeldID' })).toBeInTheDocument();
    expect(screen.getByText(td.sectionTitle)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: td.button })).toBeInTheDocument();
  });

  it('deletes the account once DELETE is typed, then signs out', async () => {
    account.getDeletionStatus.mockResolvedValue(
      status({ workspacesToDelete: [{ workspaceId: 'ws_1', name: 'Solo workspace' }] }),
    );
    const user = userEvent.setup();
    renderWithProviders(<SecuritySettingsPage />);

    await user.click(screen.getByRole('button', { name: td.button }));
    expect(await screen.findByText('Solo workspace')).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: td.confirmButton });
    expect(confirm).toBeDisabled();

    await user.type(screen.getByPlaceholderText(DELETE_ACCOUNT_CONFIRMATION), DELETE_ACCOUNT_CONFIRMATION);
    await user.click(confirm);

    await waitFor(() => expect(auth.signOut).toHaveBeenCalledWith({ redirectUrl: '/' }));
    expect(account.deleteAccount).toHaveBeenCalledWith({ confirmation: DELETE_ACCOUNT_CONFIRMATION });
  });

  it('explains why the account cannot be deleted while someone else depends on it', async () => {
    account.getDeletionStatus.mockResolvedValue(
      status({
        canDelete: false,
        blockers: [
          { workspaceId: 'ws_2', name: 'Shared workspace', reason: 'sole_admin_with_members', otherMemberCount: 3 },
        ],
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<SecuritySettingsPage />);

    await user.click(screen.getByRole('button', { name: td.button }));

    expect(await screen.findByText(td.blockedTitle)).toBeInTheDocument();
    expect(screen.getByText('Shared workspace')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: td.confirmButton })).toBeDisabled();
    expect(account.deleteAccount).not.toHaveBeenCalled();
  });
});
