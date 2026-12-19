import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

  it('opens an empty dialog from the empty state and from the header', () => {
    render(<MailGroupsSettingsPage />);
    expect(screen.getByText(tg.noGroups)).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: tg.newGroup });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(screen.getByTestId('group-dialog')).toHaveTextContent('new');
  });

  it('leaves out create, edit and delete without the permissions', () => {
    state.can = false;
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    expect(screen.queryByRole('button', { name: tg.newGroup })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: common.actions.edit })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: common.actions.delete })).not.toBeInTheDocument();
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
    const [info, billing] = screen.getAllByTestId('group-row');

    expect(within(info).getByText('Info')).toBeInTheDocument();
    expect(within(info).getByText('info@acme.nl')).toBeInTheDocument();
    expect(within(info).getByText(tg.active)).toBeInTheDocument();
    const infoMembers = within(info).getByText(new RegExp(tg.membersCount.replace('{count}', '2')));
    expect(infoMembers).toHaveTextContent(tg.sendAsOn);
    expect(infoMembers).toHaveAttribute('title', 'sales@acme.nl, support@acme.nl');

    expect(within(billing).getByText(tg.inactive)).toBeInTheDocument();
    expect(within(billing).getByText(new RegExp(tg.membersCountOne))).toHaveTextContent(tg.sendAsOff);
  });

  it('opens the dialog on the group to edit', () => {
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: common.actions.edit }));
    expect(screen.getByTestId('group-dialog')).toHaveTextContent('info@acme.nl');
  });

  it('deletes a group once confirmed', async () => {
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: common.actions.delete }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('info@acme.nl');
    fireEvent.click(within(dialog).getByRole('button', { name: common.actions.delete }));

    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('mgrp_1'));
    await waitFor(() => expect(state.toast.success).toHaveBeenCalledWith(tg.messages.deleted));
  });

  it('says so when the delete fails', async () => {
    state.remove.mockRejectedValue(new Error('nope'));
    state.groups = { ...state.groups, data: { data: [group()] } };
    render(<MailGroupsSettingsPage />);
    fireEvent.click(screen.getByRole('button', { name: common.actions.delete }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: common.actions.delete }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(tg.messages.deleteFailed));
  });
});
