import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { LegalEntity, LegalEntityBankAccount } from '@weldsuite/app-api-client/schemas/legal-entities';

const m = vi.hoisted(() => ({
  accounts: { data: undefined as unknown, isLoading: false, error: null as unknown, refetch: vi.fn() },
  remove: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@/hooks/queries/use-legal-entities-queries', () => ({
  useLegalEntityBankAccounts: () => m.accounts,
  useDeleteBankAccount: () => ({ mutateAsync: m.remove, isPending: false }),
}));
vi.mock('@/components/legal-entity/bank-account-form', () => ({
  BankAccountForm: ({
    open,
    account,
    onOpenChange,
  }: {
    open: boolean;
    account: LegalEntityBankAccount | null;
    onOpenChange: (open: boolean) => void;
  }) =>
    open ? (
      <div data-testid="bank-form">
        {account ? account.name : 'new'}
        <button type="button" onClick={() => onOpenChange(false)}>
          close-form
        </button>
      </div>
    ) : null,
  RevealAccountNumber: ({ account }: { account: LegalEntityBankAccount }) => <span>reveal-{account.id}</span>,
}));

import { BankAccountsTab } from './bank-accounts-tab';

const tb = en.settings.legalEntities.bankAccounts;
const ROW_MENU = 'Open row actions';

const entity = { id: 'ent_1', name: 'Acme BV', baseCurrency: 'EUR' } as unknown as LegalEntity;

function account(overrides: Partial<LegalEntityBankAccount> = {}): LegalEntityBankAccount {
  return {
    id: 'ba_1',
    name: 'Main',
    iban: 'NL00BANK0123456789',
    bankName: 'ING',
    bic: 'INGBNL2A',
    routingNumber: null,
    currency: 'EUR',
    isDefault: false,
    isActive: true,
    inWeldbooks: false,
    ...overrides,
  } as unknown as LegalEntityBankAccount;
}

beforeEach(() => {
  m.accounts = { data: [], isLoading: false, error: null, refetch: vi.fn() };
  m.remove.mockReset();
  m.remove.mockResolvedValue(undefined);
  m.toast.success.mockReset();
});

describe('BankAccountsTab', () => {
  it('shows a loader while loading', () => {
    m.accounts = { ...m.accounts, data: undefined, isLoading: true };
    render(<BankAccountsTab entity={entity} canEdit />);
    expect(screen.queryByText(tb.empty)).not.toBeInTheDocument();
  });

  it('offers a retry on error', () => {
    m.accounts = { ...m.accounts, data: undefined, error: new Error('x') };
    render(<BankAccountsTab entity={entity} canEdit />);
    expect(screen.getByText(tb.loadFailed)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /retry|try again/i }));
    expect(m.accounts.refetch).toHaveBeenCalled();
  });

  it('keeps the headers and one line when empty, with the add button', () => {
    render(<BankAccountsTab entity={entity} canEdit />);
    expect(screen.getByText(tb.empty)).toBeInTheDocument();
    expect(screen.getByText(tb.name)).toBeInTheDocument();
    expect(screen.getByText(tb.iban)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: tb.add }));
    expect(screen.getByTestId('bank-form')).toHaveTextContent('new');
  });

  it('has no add button or row menu for a read-only user', () => {
    m.accounts = { ...m.accounts, data: [account()] };
    render(<BankAccountsTab entity={entity} canEdit={false} />);
    expect(screen.queryByRole('button', { name: tb.add })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Main' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('bank-form')).not.toBeInTheDocument();
  });

  it('renders the badges and summary of each account', () => {
    m.accounts = {
      ...m.accounts,
      data: [account({ isDefault: true, inWeldbooks: true, isActive: false })],
    };
    render(<BankAccountsTab entity={entity} canEdit />);
    expect(screen.getByText(tb.defaultBadge)).toBeInTheDocument();
    expect(screen.getByText(tb.inWeldbooks)).toBeInTheDocument();
    expect(screen.getByText(tb.inactiveBadge)).toBeInTheDocument();
    expect(screen.getByText('NL00BANK0123456789')).toBeInTheDocument();
    expect(screen.getByText('reveal-ba_1')).toBeInTheDocument();
    expect(screen.getByText('ING · INGBNL2A · EUR')).toBeInTheDocument();
  });

  it('opens the form on row click', () => {
    m.accounts = { ...m.accounts, data: [account()] };
    render(<BankAccountsTab entity={entity} canEdit />);
    fireEvent.click(screen.getByRole('button', { name: 'Main' }));
    expect(screen.getByTestId('bank-form')).toHaveTextContent('Main');
  });

  it('opens the form from the Edit menu item', async () => {
    const user = userEvent.setup();
    m.accounts = { ...m.accounts, data: [account()] };
    render(<BankAccountsTab entity={entity} canEdit />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: tb.editTitle }));
    expect(screen.getByTestId('bank-form')).toHaveTextContent('Main');
  });

  it('deletes once confirmed', async () => {
    const user = userEvent.setup();
    m.accounts = { ...m.accounts, data: [account()] };
    render(<BankAccountsTab entity={entity} canEdit />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: en.settings.legalEntities.detail.delete }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.settings.legalEntities.detail.delete }));
    await waitFor(() => expect(m.remove).toHaveBeenCalledWith('ba_1'));
    await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tb.deleted));
  });

  it('shows the error in the dialog when the delete fails', async () => {
    const user = userEvent.setup();
    m.remove.mockRejectedValue(new Error('Boom'));
    m.accounts = { ...m.accounts, data: [account()] };
    render(<BankAccountsTab entity={entity} canEdit />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: en.settings.legalEntities.detail.delete }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.settings.legalEntities.detail.delete }));
    expect(await within(dialog).findByText('Boom')).toBeInTheDocument();
  });

  it('falls back to the generic message for a non-Error rejection', async () => {
    const user = userEvent.setup();
    m.remove.mockRejectedValue('nope');
    m.accounts = { ...m.accounts, data: [account()] };
    render(<BankAccountsTab entity={entity} canEdit />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: en.settings.legalEntities.detail.delete }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: en.settings.legalEntities.detail.delete }));
    expect(await within(dialog).findByText(tb.failed)).toBeInTheDocument();
  });

  it('closes the form again', () => {
    render(<BankAccountsTab entity={entity} canEdit />);
    fireEvent.click(screen.getByRole('button', { name: tb.add }));
    fireEvent.click(screen.getByRole('button', { name: 'close-form' }));
    expect(screen.queryByTestId('bank-form')).not.toBeInTheDocument();
  });

  it('closes the delete dialog on cancel without deleting', async () => {
    const user = userEvent.setup();
    m.accounts = { ...m.accounts, data: [account()] };
    render(<BankAccountsTab entity={entity} canEdit />);
    await user.click(screen.getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: en.settings.legalEntities.detail.delete }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(m.remove).not.toHaveBeenCalled();
  });
});
