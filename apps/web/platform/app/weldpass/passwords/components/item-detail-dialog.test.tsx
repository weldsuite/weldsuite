/**
 * The detail dialog's secrecy rules: nothing is revealed by opening it, a
 * reveal happens on an explicit action, and a revealed value goes away again.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  WeldPassItem,
  WeldPassRevealedItem,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';

const revealItem = vi.fn();
const deleteItem = vi.fn();
const restoreItem = vi.fn();
const deletePasskey = vi.fn();
let flagged: { id: string; issues: string[] }[] = [];

vi.mock('@weldsuite/i18n/client', () => ({
  // Keys echo back, with params appended so interpolation is visible.
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/hooks/queries/use-weldpass-passwords-queries', () => ({
  useWeldPassHealth: (enabled: boolean) => ({ data: enabled ? { items: flagged } : undefined }),
  useRevealWeldPassItem: () => ({ mutateAsync: revealItem, isPending: false }),
  useDeleteWeldPassPasskey: () => ({ mutateAsync: deletePasskey, isPending: false }),
  useDeleteWeldPassItem: () => ({ mutateAsync: deleteItem, isPending: false }),
  useWeldPassTotp: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRestoreWeldPassItem: () => ({ mutateAsync: restoreItem, isPending: false }),
  useWeldPassItemVersions: () => ({
    data: [
      { id: 'wpiv_3', version: 3, action: 'updated', createdAt: '2026-01-02T00:00:00.000Z' },
      { id: 'wpiv_2', version: 2, action: 'updated', createdAt: '2026-01-01T12:00:00.000Z' },
    ],
    isLoading: false,
    error: null,
  }),
}));

vi.mock('@/lib/i18n/date-locale', () => ({ useDateLocale: () => ({ intlLocale: 'en-GB' }), getIntlLocale: () => 'en-GB' }));

import { ItemDetailDialog } from './item-detail-dialog';

const item: WeldPassItem = {
  id: 'wpi_1',
  vaultId: 'wpv_1',
  type: 'login',
  title: 'GitHub',
  subtitle: 'dev@acme.com',
  url: 'https://github.com/login',
  host: 'github.com',
  hasTotp: false,
  passwordChangedAt: null,
  version: 3,
  createdBy: null,
  updatedBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const revealed: WeldPassRevealedItem = {
  ...item,
  fields: { username: 'dev@acme.com', password: 'hunter2-hunter2', totp: '', notes: 'backup code 42' },
};

function renderDialog(overrides: Partial<Parameters<typeof ItemDetailDialog>[0]> = {}) {
  const props = {
    item,
    vaultName: 'Team',
    canEdit: true,
    onClose: vi.fn(),
    onEdit: vi.fn(),
    onMove: vi.fn(),
    onRestored: vi.fn(),
    ...overrides,
  };
  render(<ItemDetailDialog {...props} />);
  return props;
}

describe('ItemDetailDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    revealItem.mockResolvedValue(revealed);
  });

  /** user-event installs its own clipboard, so the spy goes on after it. */
  function setupUser() {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    return { user, writeText };
  }

  it('shows the list fields and reveals nothing on open', () => {
    renderDialog();

    expect(screen.getByText('GitHub')).toBeInTheDocument();
    expect(screen.getByDisplayValue('dev@acme.com')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('hunter2-hunter2')).not.toBeInTheDocument();
    expect(revealItem).not.toHaveBeenCalled();
  });

  it('reveals on demand, once, and hides again without another request', async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.reveal' }));
    expect(await screen.findByDisplayValue('hunter2-hunter2')).toBeInTheDocument();
    expect(screen.getByDisplayValue('backup code 42')).toBeInTheDocument();
    expect(revealItem).toHaveBeenCalledTimes(1);
    expect(revealItem).toHaveBeenCalledWith({ vaultId: 'wpv_1', itemId: 'wpi_1' });

    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.hide' }));
    expect(screen.queryByDisplayValue('hunter2-hunter2')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('backup code 42')).not.toBeInTheDocument();
    expect(revealItem).toHaveBeenCalledTimes(1);
  });

  it('copies the username without revealing anything', async () => {
    const { user, writeText } = setupUser();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.copyUsername' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('dev@acme.com'));
    expect(revealItem).not.toHaveBeenCalled();
  });

  it('reveals to copy the password but leaves it masked on screen', async () => {
    const { user, writeText } = setupUser();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.copyPassword' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('hunter2-hunter2'));
    expect(revealItem).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue('hunter2-hunter2')).not.toBeInTheDocument();
  });

  it('copies from the already revealed value without another request', async () => {
    const { user, writeText } = setupUser();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.reveal' }));
    await screen.findByDisplayValue('hunter2-hunter2');
    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.copyPassword' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith('hunter2-hunter2'));
    expect(revealItem).toHaveBeenCalledTimes(1);
  });

  it('reveals before editing and hands the decrypted item to the form', async () => {
    const user = userEvent.setup();
    const { onEdit } = renderDialog();

    await user.click(screen.getByRole('button', { name: /weldpass\.passwords\.detail\.edit/ }));

    await waitFor(() => expect(onEdit).toHaveBeenCalledWith(revealed));
    expect(revealItem).toHaveBeenCalledTimes(1);
  });

  it('offers no write actions to a viewer', () => {
    renderDialog({ canEdit: false });

    for (const action of ['edit', 'move', 'delete']) {
      expect(
        screen.queryByRole('button', { name: new RegExp(`detail\\.${action}$`) }),
      ).not.toBeInTheDocument();
    }
    expect(
      screen.queryByRole('tab', { name: 'weldpass.passwords.detail.history' }),
    ).not.toBeInTheDocument();
  });

  it('restores an earlier version from the History tab and drops the revealed copy', async () => {
    restoreItem.mockResolvedValue({});
    const user = userEvent.setup();
    const { onRestored } = renderDialog();

    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.reveal' }));
    await screen.findByDisplayValue('hunter2-hunter2');

    await user.click(screen.getByRole('tab', { name: 'weldpass.passwords.detail.history' }));
    // Only the older version can be restored; the current one has no button.
    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.history.restore' }));

    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(restoreItem).toHaveBeenCalledWith({ vaultId: 'wpv_1', itemId: 'wpi_1', version: 2 });
    expect(screen.queryByDisplayValue('hunter2-hunter2')).not.toBeInTheDocument();
  });

  it('shows the API message when a reveal fails', async () => {
    revealItem.mockRejectedValueOnce(new Error('This needs the viewer role on the vault.'));
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.reveal' }));

    expect(await screen.findByText('This needs the viewer role on the vault.')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('hunter2-hunter2')).not.toBeInTheDocument();
  });

  describe('custom fields', () => {
    const wifi: WeldPassItem = { ...item, type: 'note', title: 'Office wifi', templateId: 'wifi' };
    const wifiRevealed: WeldPassRevealedItem = {
      ...wifi,
      fields: { content: '' },
      customFields: [
        { id: 'network_name', label: 'Network name', kind: 'text', value: 'Acme-5G' },
        { id: 'password', label: 'Password', kind: 'hidden', value: 'correct horse' },
        { id: 'renewed', label: 'Renewed', kind: 'date', value: '2026-03-01' },
        { id: 'portal', label: 'Portal', kind: 'url', value: 'portal.acme.test' },
        { id: 'notes', label: 'Spare', kind: 'text', value: '' },
      ],
    };

    beforeEach(() => {
      revealItem.mockResolvedValue(wifiRevealed);
    });

    it('says an item from a template has more after a reveal, and reveals nothing on open', () => {
      renderDialog({ item: wifi });
      expect(screen.getByText('weldpass.passwords.customFields.revealHint')).toBeInTheDocument();
      expect(screen.queryByDisplayValue('Acme-5G')).not.toBeInTheDocument();
      expect(revealItem).not.toHaveBeenCalled();
    });

    it('shows them after a reveal, a hidden one masked until it is shown', async () => {
      const user = userEvent.setup();
      renderDialog({ item: wifi });

      await user.click(screen.getAllByRole('button', { name: 'weldpass.passwords.detail.reveal' })[0]);
      expect(await screen.findByDisplayValue('Acme-5G')).toBeInTheDocument();
      expect(screen.queryByDisplayValue('correct horse')).not.toBeInTheDocument();
      expect(screen.getByDisplayValue('1 Mar 2026')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'weldpass.passwords.customFields.openLink' })).toHaveAttribute(
        'href',
        'https://portal.acme.test/',
      );

      const show = screen.getByRole('button', { name: 'weldpass.passwords.customFields.show' });
      expect(show).toHaveAttribute('aria-pressed', 'false');
      await user.click(show);
      expect(screen.getByDisplayValue('correct horse')).toBeInTheDocument();
      expect(revealItem).toHaveBeenCalledTimes(1);

      // Hiding the item drops them, and showing the hidden one starts over.
      await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.hide' }));
      expect(screen.queryByDisplayValue('Acme-5G')).not.toBeInTheDocument();
    });

    it('copies a hidden field without showing it, and offers no copy for an empty one', async () => {
      const { user, writeText } = setupUser();
      renderDialog({ item: wifi });

      await user.click(screen.getAllByRole('button', { name: 'weldpass.passwords.detail.reveal' })[0]);
      await screen.findByDisplayValue('Acme-5G');
      const copies = screen.getAllByRole('button', { name: 'weldpass.passwords.customFields.copy' });
      // Network name, Password, Renewed, Portal: the empty Spare has none.
      expect(copies).toHaveLength(4);
      await user.click(copies[1]);

      await waitFor(() => expect(writeText).toHaveBeenCalledWith('correct horse'));
      expect(screen.queryByDisplayValue('correct horse')).not.toBeInTheDocument();
    });
  });

  describe('passkeys', () => {
    const passkey = {
      id: 'wpk_1',
      vaultId: 'wpv_1',
      itemId: 'wpi_1',
      credentialId: 'abc',
      rpId: 'github.com',
      userName: 'dev@acme.com',
      userDisplayName: 'Dev',
      createdAt: '2026-01-01T00:00:00.000Z',
      lastUsedAt: null,
    };

    it('lists them after a reveal, and deletes one after confirming', async () => {
      const user = userEvent.setup();
      revealItem.mockResolvedValue({ ...revealed, hasPasskey: true, passkeys: [passkey] });
      deletePasskey.mockResolvedValue(undefined);
      renderDialog();

      expect(screen.queryByText('github.com')).not.toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.reveal' }));
      expect(await screen.findByText('github.com')).toBeInTheDocument();
      expect(screen.getByText(/passkeys.neverUsed/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'weldpass.passwords.passkeys.deleteFor' }));
      expect(deletePasskey).not.toHaveBeenCalled();
      const dialog = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
      await user.click(
        within(dialog).getByRole('button', { name: 'weldpass.passwords.passkeys.delete' }),
      );

      await waitFor(() =>
        expect(deletePasskey).toHaveBeenCalledWith({
          vaultId: 'wpv_1',
          itemId: 'wpi_1',
          passkeyId: 'wpk_1',
        }),
      );
      await waitFor(() => expect(screen.queryByText('github.com')).not.toBeInTheDocument());
    });

    it('shows no Delete to a viewer', async () => {
      const user = userEvent.setup();
      revealItem.mockResolvedValue({ ...revealed, passkeys: [passkey] });
      renderDialog({ canEdit: false });

      await user.click(screen.getByRole('button', { name: 'weldpass.passwords.detail.reveal' }));
      expect(await screen.findByText('github.com')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'weldpass.passwords.passkeys.deleteFor' }),
      ).not.toBeInTheDocument();
    });
  });
});

describe('a leaked password', () => {
  beforeEach(() => {
    flagged = [{ id: 'wpi_1', issues: ['leaked', 'weak'] }];
    revealItem.mockReset().mockResolvedValue(revealed);
  });
  afterEach(() => {
    flagged = [];
  });

  it('warns without revealing anything, and Change password opens the form', async () => {
    const { onEdit } = renderDialog();
    expect(screen.getByText(/detail\.leakedTitle/)).toBeInTheDocument();
    expect(revealItem).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /detail\.changePassword/ }));
    await waitFor(() => expect(onEdit).toHaveBeenCalledWith(revealed));
  });

  it('warns a viewer too, without the button', () => {
    renderDialog({ canEdit: false });
    expect(screen.getByText(/detail\.leakedTitle/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /detail\.changePassword/ })).toBeNull();
  });

  it('says nothing about a login with other issues', () => {
    flagged = [{ id: 'wpi_1', issues: ['weak'] }, { id: 'wpi_2', issues: ['leaked'] }];
    renderDialog();
    expect(screen.queryByText(/detail\.leakedTitle/)).toBeNull();
  });
});
