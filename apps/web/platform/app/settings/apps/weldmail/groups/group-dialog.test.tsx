import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MailGroupRow } from '@weldsuite/app-api-client/domains/mail-groups';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  freeDomain: 'acme.weldmail.eu' as string | undefined,
  ownDomains: true,
  mailDomains: [] as Array<{ domainName: string; dnsStatus: string; isActive: boolean }>,
  hostDomains: [] as Array<{ status: string; fullDomain: string }>,
  create: vi.fn(),
  update: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useWeldMailDomain: () => ({ data: state.freeDomain ? { data: { domain: state.freeDomain, ownDomains: state.ownDomains } } : undefined }),
  useMailDomains: () => ({ data: { data: state.mailDomains } }),
}));
vi.mock('@/hooks/queries/use-host-queries', () => ({
  useDomains: () => ({ data: { domains: state.hostDomains } }),
}));
vi.mock('@/hooks/queries/use-mail-group-queries', () => ({
  useCreateMailGroup: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateMailGroup: () => ({ mutateAsync: state.update, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: state.toast }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { GroupDialog, type GroupMailboxOption } from './group-dialog';

const tg = en.settings.weldmail.groups;
const td = tg.dialog;

const MAILBOXES: GroupMailboxOption[] = [
  { id: 'macc_1', email: 'sales@acme.nl', name: 'Sales' },
  { id: 'macc_2', email: 'support@acme.nl', name: 'support@acme.nl' },
];

const INFO: MailGroupRow = {
  id: 'mgrp_1',
  name: 'Info',
  email: 'info@acme.nl',
  description: 'Front desk',
  memberAccountIds: ['macc_1'],
  allowSendAs: true,
  isActive: true,
  createdBy: null,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

function openDialog(group: MailGroupRow | null = null) {
  const onOpenChange = vi.fn();
  renderWithProviders(<GroupDialog open onOpenChange={onOpenChange} group={group} mailboxes={MAILBOXES} />);
  return onOpenChange;
}

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.freeDomain = 'acme.weldmail.eu';
  state.ownDomains = true;
  state.mailDomains = [
    { domainName: 'acme.nl', dnsStatus: 'verified', isActive: true },
    { domainName: 'pending.nl', dnsStatus: 'pending', isActive: true },
  ];
  state.hostDomains = [{ status: 'active', fullDomain: 'shop.nl' }];
  state.create.mockReset();
  state.create.mockResolvedValue({ data: { id: 'mgrp_2' } });
  state.update.mockReset();
  state.update.mockResolvedValue({ data: INFO });
  state.toast.success.mockReset();
});

describe('WeldMail group dialog', () => {
  it('offers private people the WeldMail domain only', async () => {
    state.ownDomains = false;
    const user = userEvent.setup();
    openDialog();
    await user.type(screen.getByLabelText(td.address), 'home');
    expect(screen.getByText('home@acme.weldmail.eu')).toBeInTheDocument();
    const picker = screen.queryByRole('combobox', { name: td.domain });
    if (picker) {
      await user.click(picker);
      const domains = await screen.findAllByRole('option');
      expect(domains.map((o) => o.textContent)).toEqual(['@acme.weldmail.eu']);
    }
  });

  it('creates a group on a domain the workspace may use, with its members', async () => {
    const user = userEvent.setup();
    const onOpenChange = openDialog();
    expect(screen.getByRole('heading', { name: td.createTitle })).toBeInTheDocument();

    await user.type(screen.getByLabelText(td.name), 'Info');
    // The address keeps only what an address may hold, in lower case.
    await user.type(screen.getByLabelText(td.address), 'Info!');
    expect(screen.getByLabelText(td.address)).toHaveValue('info');
    expect(screen.getByText('info@acme.weldmail.eu')).toBeInTheDocument();

    // The free domain first, then verified mail domains and WeldHost domains; not pending ones.
    await user.click(screen.getByRole('combobox', { name: td.domain }));
    const domains = await screen.findAllByRole('option');
    expect(domains.map((o) => o.textContent)).toEqual(['@acme.weldmail.eu', '@acme.nl', '@shop.nl']);
    await user.click(screen.getByRole('option', { name: '@acme.nl' }));

    await user.click(screen.getByRole('combobox', { name: td.members }));
    await user.click(await screen.findByRole('option', { name: /Sales/ }));
    await user.keyboard('{Escape}');

    await user.click(screen.getByRole('button', { name: td.create }));
    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({
        name: 'Info',
        email: 'info@acme.nl',
        description: null,
        memberAccountIds: ['macc_1'],
        allowSendAs: true,
        isActive: true,
      }),
    );
    expect(state.toast.success).toHaveBeenCalledWith(tg.messages.created);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('says what is missing instead of saving', async () => {
    const user = userEvent.setup();
    openDialog();
    await user.click(screen.getByRole('button', { name: td.create }));
    expect(await screen.findByText(tg.validation.nameRequired)).toBeInTheDocument();
    expect(screen.getByText(tg.validation.addressRequired)).toBeInTheDocument();
    expect(screen.getByText(tg.validation.membersRequired)).toBeInTheDocument();
    expect(state.create).not.toHaveBeenCalled();
  });

  it('edits a group and saves only through update', async () => {
    const user = userEvent.setup();
    const onOpenChange = openDialog(INFO);
    expect(screen.getByRole('heading', { name: td.editTitle })).toBeInTheDocument();
    expect(screen.getByLabelText(td.name)).toHaveValue('Info');
    expect(screen.getByLabelText(td.address)).toHaveValue('info');
    expect(screen.getByLabelText(td.descriptionLabel)).toHaveValue('Front desk');

    await user.click(screen.getByRole('switch', { name: td.isActive }));
    await user.click(screen.getByRole('button', { name: td.save }));
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({
        id: 'mgrp_1',
        name: 'Info',
        email: 'info@acme.nl',
        description: 'Front desk',
        memberAccountIds: ['macc_1'],
        allowSendAs: true,
        isActive: false,
      }),
    );
    expect(state.create).not.toHaveBeenCalled();
    expect(state.toast.success).toHaveBeenCalledWith(tg.messages.updated);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps the dialog open with the reason when the address is taken', async () => {
    state.update.mockRejectedValue({ status: 409 });
    const user = userEvent.setup();
    const onOpenChange = openDialog(INFO);
    await user.click(screen.getByRole('button', { name: td.save }));
    expect(await screen.findByText(tg.errors.addressTaken)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('warns when no domain is available for a new address', () => {
    state.freeDomain = undefined;
    state.mailDomains = [];
    state.hostDomains = [];
    openDialog();
    expect(screen.getByText(td.noDomains)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: td.domain })).toBeDisabled();
  });

  it('closes on cancel', async () => {
    const user = userEvent.setup();
    const onOpenChange = openDialog();
    await user.click(screen.getByRole('button', { name: td.cancel }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
