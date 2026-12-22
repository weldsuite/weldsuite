import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { MailSignatureRow } from '@weldsuite/app-api-client/domains/mail-signatures';

const state = vi.hoisted(() => ({
  signatures: { data: undefined as unknown, isLoading: false, isError: false },
  accounts: { data: undefined as unknown },
  update: vi.fn(),
  remove: vi.fn(),
  can: true,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useMailSignatures: () => state.signatures,
  useMailAccounts: () => state.accounts,
  useUpdateMailSignature: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteMailSignature: () => ({ mutateAsync: state.remove, isPending: false }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => state.can }) }));
vi.mock('sonner', () => ({ toast: state.toast }));
// The editor has its own tests; here only which signature it opens with matters.
vi.mock('./signature-editor-dialog', () => ({
  SignatureEditorDialog: ({ open, signature }: { open: boolean; signature: MailSignatureRow | null }) =>
    open ? <div data-testid="editor">{signature ? signature.name : 'new'}</div> : null,
}));
vi.mock('../../skeletons', () => ({ SettingsTabListSkeleton: () => <div data-testid="skeleton" /> }));

import MailSignaturesSettingsPage from './page';

const ts = en.settings.weldmail.signatures;
const common = en.common;
const ROW_MENU = 'Open row actions';

function signature(over: Partial<MailSignatureRow> & { id: string }): MailSignatureRow {
  return {
    name: `Sig ${over.id}`,
    content: '<p>Kind regards</p>',
    isDefault: false,
    accountIds: null,
    userIds: null,
    type: 'personal',
    includeInReplies: true,
    includeInForwards: true,
    position: 'below',
    tags: null,
    metadata: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    deletedAt: null,
    ...over,
  };
}

function setSignatures(rows: MailSignatureRow[]) {
  state.signatures = { data: { data: rows }, isLoading: false, isError: false };
}

beforeEach(() => {
  state.signatures = { data: { data: [] }, isLoading: false, isError: false };
  state.accounts = { data: { data: [{ id: 'macc_1', email: 'sales@acme.nl' }] } };
  state.update = vi.fn().mockResolvedValue({});
  state.remove = vi.fn().mockResolvedValue(undefined);
  state.can = true;
  state.toast.success.mockReset();
  state.toast.error.mockReset();
});

describe('WeldMail signatures settings', () => {
  it('shows the skeleton while loading', () => {
    state.signatures = { data: undefined, isLoading: true, isError: false };
    render(<MailSignaturesSettingsPage />);
    expect(screen.getByTestId('skeleton')).toBeInTheDocument();
  });

  it('says so when loading fails, without a table', () => {
    state.signatures = { data: undefined, isLoading: false, isError: true };
    render(<MailSignaturesSettingsPage />);
    expect(screen.getByText(ts.messages.loadFailed)).toBeInTheDocument();
    expect(screen.queryByText(ts.noSignatures)).not.toBeInTheDocument();
  });

  it('keeps the table with headers and one line when empty, and opens a new signature', async () => {
    const user = userEvent.setup();
    render(<MailSignaturesSettingsPage />);
    expect(screen.getByText(ts.noSignatures)).toBeInTheDocument();
    expect(screen.getByText(ts.content)).toBeInTheDocument();
    await user.click(screen.getByTestId('signature-new-btn'));
    expect(screen.getByTestId('editor')).toHaveTextContent('new');
  });

  it('lists mine and shared signatures with badges, accounts and counts', () => {
    setSignatures([
      signature({ id: 'b', name: 'Beta', isDefault: true, tags: ['sales'], accountIds: ['macc_1'] }),
      signature({ id: 'a', name: 'Alpha', accountIds: ['macc_x'] }),
      signature({ id: 'c', name: 'Gamma', accountIds: ['macc_1', 'macc_2'] }),
      signature({ id: 'd', name: 'Team', type: 'department', userIds: ['u1', 'u2', 'u3'] }),
      signature({ id: 'e', name: 'Everyone', type: 'company' }),
    ]);
    render(<MailSignaturesSettingsPage />);
    expect(screen.getByText(ts.mine)).toBeInTheDocument();
    expect(screen.getByText(ts.shared)).toBeInTheDocument();
    const names = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? '');
    expect(names.filter((n) => n.startsWith(common.actions.edit + ' ')).slice(0, 3)).toEqual([
      `${common.actions.edit} Alpha`,
      `${common.actions.edit} Beta`,
      `${common.actions.edit} Gamma`,
    ]);
    expect(screen.getByText(ts.default)).toBeInTheDocument();
    expect(screen.getByText('sales')).toBeInTheDocument();
    expect(screen.getByText('sales@acme.nl')).toBeInTheDocument();
    expect(screen.getByText(ts.accountCount.replace('{count}', '1'))).toBeInTheDocument();
    expect(screen.getByText(ts.accountCount.replace('{count}', '2'))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(ts.peopleCount.replace('{count}', '3')))).toBeInTheDocument();
    expect(screen.getAllByText(ts.allAccounts).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Kind regards')).toHaveLength(5);
  });

  it('leaves the shared signatures read-only without the mail admin permission', () => {
    state.can = false;
    setSignatures([signature({ id: 'e', name: 'Everyone', type: 'company' }), signature({ id: 'a', name: 'Mine' })]);
    render(<MailSignaturesSettingsPage />);
    expect(screen.getByText(ts.sharedReadOnly)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: ROW_MENU })).toHaveLength(1);
  });

  it('opens the editor from the row click and the Edit item', async () => {
    const user = userEvent.setup();
    setSignatures([signature({ id: 'a', name: 'Work' })]);
    render(<MailSignaturesSettingsPage />);
    await user.click(screen.getByRole('button', { name: `${common.actions.edit} Work` }));
    expect(screen.getByTestId('editor')).toHaveTextContent('Work');

    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.actions.edit }));
    expect(screen.getByTestId('editor')).toHaveTextContent('Work');
  });

  it('makes a signature the default, hiding the item for the default one', async () => {
    const user = userEvent.setup();
    state.update = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('no'));
    setSignatures([signature({ id: 'a', name: 'Work' }), signature({ id: 'b', name: 'Zed', isDefault: true })]);
    render(<MailSignaturesSettingsPage />);
    await user.click(screen.getAllByRole('button', { name: ROW_MENU })[1]);
    expect(screen.queryByRole('menuitem', { name: ts.makeDefault })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');

    await user.click(screen.getAllByRole('button', { name: ROW_MENU })[0]);
    await user.click(await screen.findByRole('menuitem', { name: ts.makeDefault }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'a', isDefault: true }));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(ts.messages.updated));

    await user.click(screen.getAllByRole('button', { name: ROW_MENU })[0]);
    await user.click(await screen.findByRole('menuitem', { name: ts.makeDefault }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(ts.messages.saveFailed));
  });

  it('deletes after confirming, and says so when it fails', async () => {
    const user = userEvent.setup();
    state.remove = vi.fn().mockRejectedValueOnce(new Error('no')).mockResolvedValueOnce(undefined);
    setSignatures([signature({ id: 'a', name: 'Work' })]);
    render(<MailSignaturesSettingsPage />);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await user.click(screen.getByRole('button', { name: ROW_MENU }));
      await user.click(await screen.findByRole('menuitem', { name: common.actions.delete }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent(ts.deleteDescription.replace('{name}', 'Work'));
      fireEvent.click(within(dialog).getByRole('button', { name: common.actions.delete }));
      await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(attempt + 1));
      if (attempt === 0) {
        await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(ts.messages.deleteFailed));
        await user.click(within(dialog).getByRole('button', { name: common.actions.cancel }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      }
    }
    expect(state.remove).toHaveBeenLastCalledWith('a');
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(ts.messages.deleted));
  });
});
