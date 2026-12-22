import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  groups: { data: undefined as unknown, isLoading: false, isError: false, refetch: vi.fn() },
  settings: { data: undefined as unknown, isLoading: false },
  remove: vi.fn(),
  can: true,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-mail-group-queries', () => ({
  useMailGroups: () => state.groups,
  useDeleteMailGroup: () => ({ mutateAsync: state.remove, isPending: false }),
}));
vi.mock('@/hooks/queries/use-app-settings-queries', () => ({
  useMailAppSettings: () => state.settings,
}));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.can }));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@weldsuite/ui/components/page-loader', () => ({
  PageLoader: () => <div data-testid="page-loader" />,
}));
// The dialog has its own tests; here only which group it opens with matters.
vi.mock('./group-dialog', () => ({
  GroupDialog: ({ open, group }: { open: boolean; group: MailGroupRow | null }) =>
    open ? <div data-testid="group-dialog">{group ? group.email : 'new'}</div> : null,
}));

import MailGroupsSettingsPage from './page';

const ROW_MENU = 'Open row actions';

const tg = en.settings.weldmail.groups;
const common = en.common;

function group(overrides: Partial<MailGroupRow> = {}): MailGroupRow {
  return {
    id: 'mgrp_1',
    name: 'Info',
    email: 'info@acme.nl',
    description: null,
    memberAccountIds: ['macc_1', 'macc_2'],
    allowSendAs: true,
    isActive: true,
    createdBy: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

const MAILBOXES = [
  { id: 'macc_1', email: 'sales@acme.nl', displayName: 'Sales' },
  { id: 'macc_2', email: 'support@acme.nl', displayName: null },
];

beforeEach(() => {
  state.groups = { data: { data: [] }, isLoading: false, isError: false, refetch: vi.fn() };
  state.settings = { data: { accounts: MAILBOXES }, isLoading: false };
  state.remove.mockReset();
  state.remove.mockResolvedValue(undefined);
  state.can = true;
  state.toast.success.mockReset();
  state.toast.error.mockReset();
});

describe('WeldMail groups settings', () => {
  it('shows a loader while the groups load', () => {
    state.groups = { ...state.groups, data: undefined, isLoading: true };
    render(<MailGroupsSettingsPage />);
    expect(document.querySelector('[data-slot="screen-skeleton"]')).toBeInTheDocument();
  });

  it('offers a retry when the groups fail to load', () => {
    state.groups = { ...state.groups, data: undefined, isError: true };
    render(<MailGroupsSettingsPage />);
    expect(screen.getByText(tg.messages.loadFailed)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(state.groups.refetch).toHaveBeenCalled();
  });

  it('asks for a mailbox first when the workspace has none', () => {
    state.settings = { data: { accounts: [] }, isLoading: false };
    render(<MailGroupsSettingsPage />);
    expect(screen.getByText(tg.needsMailAccountsTitle)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: tg.newGroup })).not.toBeInTheDocument();
  });

  it('keeps the table with its headers and one line when there are no groups', () => {
    render(<MailGroupsSettingsPage />);
    expect(screen.getByText(tg.noGroups)).toBeInTheDocument();
    expect(screen.getByText(tg.dialog.name)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: tg.newGroup });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(screen.getByTestId('group-dialog')).toHaveTextContent('new');
  });

  it('leaves out create, edit and delete without the permissions', () => {
    state.can = false;
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    expect(screen.queryByRole('button', { name: tg.newGroup })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
  });

  it('lists each group with its address, state, members and send-as', () => {
    state.groups = {
      ...state.groups,
      data: {
        data: [
          group(),
          group({ id: 'mgrp_2', name: 'Billing', email: 'billing@acme.nl', memberAccountIds: ['macc_1'], allowSendAs: false, isActive: false }),
        ],
      },
    };
    render(<MailGroupsSettingsPage />);
    expect(screen.getByText('Info')).toBeInTheDocument();
    expect(screen.getByText('info@acme.nl')).toBeInTheDocument();
    expect(screen.getByText(tg.active)).toBeInTheDocument();
    const infoMembers = screen.getByText(new RegExp(tg.membersCount.replace('{count}', '2')));
    expect(infoMembers.parentElement).toHaveTextContent(tg.sendAsOn);
    expect(infoMembers.parentElement).toHaveAttribute('title', 'sales@acme.nl, support@acme.nl');

    expect(screen.getByText(tg.inactive)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(tg.membersCountOne)).parentElement).toHaveTextContent(tg.sendAsOff);
  });

  it('opens the dialog on the group to edit', async () => {
    const user = userEvent.setup();
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.actions.edit }));
    expect(screen.getByTestId('group-dialog')).toHaveTextContent('info@acme.nl');
  });

  it('deletes a group once confirmed', async () => {
    const user = userEvent.setup();
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.actions.delete }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('info@acme.nl');
    fireEvent.click(within(dialog).getByRole('button', { name: common.actions.delete }));

    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('mgrp_1'));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(tg.messages.deleted));
  });

  it('says so when the delete fails', async () => {
    const user = userEvent.setup();
    state.remove.mockRejectedValue(new Error('nope'));
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.actions.delete }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: common.actions.delete }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(tg.messages.deleteFailed));
  });
});
