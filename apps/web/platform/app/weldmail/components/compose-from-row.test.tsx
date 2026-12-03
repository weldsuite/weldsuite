import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  accounts: [] as Array<{ id: string; email: string; name: string | null; displayName: string | null }>,
  groups: [] as Array<{
    id: string;
    name: string;
    email: string;
    memberAccountIds: string[];
    allowSendAs: boolean;
    isActive: boolean;
  }>,
  groupsEnabled: [] as boolean[],
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useMailAccounts: () => ({ data: { data: state.accounts } }),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('@/hooks/queries/use-mail-group-queries', () => ({
  useMailGroups: (enabled: boolean) => {
    state.groupsEnabled.push(enabled);
    return { data: enabled ? { data: state.groups } : undefined };
  },
}));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import { ComposeFromRow } from './compose-from-row';

const tc = en.mail.floatingCompose;

const SALES = { id: 'macc_1', email: 'sales@acme.nl', name: null, displayName: 'Sales' };
const SUPPORT = { id: 'macc_2', email: 'support@acme.nl', name: null, displayName: null };
const INFO = {
  id: 'mgrp_1',
  name: 'Info',
  email: 'info@acme.nl',
  memberAccountIds: ['macc_1'],
  allowSendAs: true,
  isActive: true,
};

function renderRow(props: Partial<Parameters<typeof ComposeFromRow>[0]> = {}) {
  return renderWithProviders(
    <ComposeFromRow accountId="macc_1" label={tc.from} labelClassName="label" testId="from" {...props} />,
  );
}

/** An option as a screen reader reads it: without the avatar, which is hidden from it. */
function spokenText(element: Element): string | null {
  const copy = element.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach((hidden) => hidden.remove());
  return copy.textContent;
}

function avatarOf(element: Element): Element | null {
  return element.querySelector('[data-slot="avatar-fallback"]');
}

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.accounts = [SALES, SUPPORT];
  state.groups = [INFO];
  state.groupsEnabled = [];
});

describe('compose From row', () => {
  it('shows the mailbox without a picker when there is nothing to choose', () => {
    state.accounts = [SALES];
    renderRow();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('Sales')).toBeInTheDocument();
    expect(screen.getByTitle('sales@acme.nl')).toBeInTheDocument();
    // Without onFromAddressChange the groups are not even loaded.
    expect(state.groupsEnabled.every((enabled) => !enabled)).toBe(true);
  });

  it('offers the groups the mailbox may send as, and picking one sets the From address', async () => {
    state.groups = [
      INFO,
      { ...INFO, id: 'mgrp_2', name: 'Off', email: 'off@acme.nl', allowSendAs: false },
      { ...INFO, id: 'mgrp_3', name: 'Other', email: 'other@acme.nl', memberAccountIds: ['macc_2'] },
    ];
    const onFromAddressChange = vi.fn();
    const user = userEvent.setup();
    renderRow({ onFromAddressChange });

    await user.click(screen.getByRole('combobox', { name: tc.from }));
    expect(await screen.findByText(tc.sendAsGroupHeading)).toBeInTheDocument();
    // Only the current mailbox, since it can't switch mailbox here.
    const options = screen.getAllByRole('option');
    expect(options.map(spokenText)).toEqual(['Sales' + 'sales@acme.nl', 'Info' + 'info@acme.nl']);
    // A group is a sender like a mailbox: the avatar its mail gets in the thread.
    expect(avatarOf(options[0])).toHaveStyle({ backgroundColor: getAvatarColor('Sales') });
    expect(avatarOf(options[1])).toHaveStyle({ backgroundColor: getAvatarColor('Info') });

    await user.click(screen.getByTestId('from-group-mgrp_1'));
    expect(onFromAddressChange).toHaveBeenCalledWith('info@acme.nl');
  });

  it('shows the group being sent as, and picking the mailbox again clears it', async () => {
    const onFromAddressChange = vi.fn();
    const onAccountChange = vi.fn();
    const user = userEvent.setup();
    renderRow({ fromAddress: 'INFO@acme.nl', onFromAddressChange, onAccountChange });

    const trigger = screen.getByRole('combobox', { name: tc.from });
    expect(trigger).toHaveTextContent('Info');
    expect(trigger).toHaveAttribute('title', 'info@acme.nl');
    expect(avatarOf(trigger)).toHaveStyle({ backgroundColor: getAvatarColor('Info') });

    await user.click(trigger);
    await user.click(await screen.findByRole('option', { name: /Sales/ }));
    expect(onFromAddressChange).toHaveBeenCalledWith(null);
    expect(onAccountChange).not.toHaveBeenCalled();
  });

  it('switches mailbox when another one is picked', async () => {
    const onAccountChange = vi.fn();
    const user = userEvent.setup();
    renderRow({ onAccountChange });

    const trigger = screen.getByRole('combobox', { name: tc.from });
    expect(trigger).toHaveTextContent('Sales');
    await user.click(trigger);
    expect(screen.queryByText(tc.sendAsGroupHeading)).not.toBeInTheDocument();
    await user.click(await screen.findByRole('option', { name: 'support@acme.nl' }));
    expect(onAccountChange).toHaveBeenCalledWith('macc_2');
  });

  it('asks for a mailbox when the current one is not in the list', () => {
    renderRow({ accountId: 'macc_gone', onAccountChange: vi.fn() });
    expect(screen.getByRole('combobox', { name: tc.from })).toHaveTextContent(tc.selectFromAccount);
  });
});
