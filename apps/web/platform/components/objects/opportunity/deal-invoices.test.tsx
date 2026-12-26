import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const env = vi.hoisted(() => ({
  can: {} as Record<string, boolean>,
  provider: true,
  offered: true,
  access: { isInstalled: true, isLoading: false },
  entities: [] as Array<{ id: string; name: string }>,
  toast: { success: vi.fn(), error: vi.fn() },
  salesApi: { getDealInvoices: vi.fn(), invoiceFromDeal: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissionsMaybe: () => (env.provider ? { can: (key: string) => env.can[key] ?? false } : null),
}));
vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => env.access }));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isAppOffered: () => env.offered,
}));
vi.mock('@/hooks/use-current-entity-currency', () => ({
  useCurrentAccountingEntityRow: () => ({ entity: env.entities[0] ?? null, entities: env.entities, isLoading: false }),
}));
vi.mock('@/lib/api/domains/weldbooks-sales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/domains/weldbooks-sales')>()),
  salesApi: env.salesApi,
}));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({
    formatMoney: (value: number | string | null | undefined) => `€${Number(value ?? 0).toFixed(2)}`,
    formatDate: (value: string | null | undefined) => value ?? '-',
  }),
}));

import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';
import type { DealInvoices } from '@/lib/api/domains/weldbooks-sales';
import { CreateDealInvoiceDialog, DealInvoicesTab, useDealInvoiceAccess } from './deal-invoices';
import { opportunityTabs } from './opportunity-tabs';

const QUOTE = {
  source: 'quote' as const,
  quoteId: 'q_1',
  quoteNumber: 'OFF-12',
  name: 'Website',
  subtotal: '700.00',
  currency: 'EUR',
  percentageLeft: 70,
};
const LINES = { source: 'lines' as const, lineCount: 2, subtotal: '250.00', currency: 'EUR' };
const INVOICE = {
  id: 'inv_1',
  invoiceNumber: 'F-9',
  type: 'invoice',
  status: 'paid',
  total: '605.00',
  balanceDue: '0.00',
  currency: 'EUR',
  issueDate: '2026-11-06',
  dueDate: null,
  entityId: 'ent_1',
  quoteId: null,
};

const deal = (overrides: Partial<DealInvoices> = {}): DealInvoices => ({
  contact: { id: 'c_1', name: 'Jansen Bouw', email: 'klant@example.test' },
  sources: [QUOTE, LINES],
  invoices: [],
  ...overrides,
});

function renderDialog({ canSend = true } = {}) {
  const onCreated = vi.fn();
  const onOpenChange = vi.fn();
  renderWithProviders(
    <CreateDealInvoiceDialog dealId="opp_1" canSend={canSend} open onOpenChange={onOpenChange} onCreated={onCreated} />,
  );
  return { onCreated, onOpenChange };
}

beforeEach(() => {
  polyfillRadixSelect();
  env.can = { 'invoices:read': true, 'invoices:create': true, 'invoices:update': true };
  env.provider = true;
  env.offered = true;
  env.access = { isInstalled: true, isLoading: false };
  env.entities = [{ id: 'ent_1', name: 'Acme B.V.' }];
  env.toast.success.mockReset();
  env.toast.error.mockReset();
  env.salesApi.getDealInvoices.mockReset().mockResolvedValue({ data: deal() });
  env.salesApi.invoiceFromDeal.mockReset().mockResolvedValue({
    data: { id: 'inv_new', invoiceNumber: null, contactEmail: 'klant@example.test', entityId: 'ent_1' },
  });
});

describe('useDealInvoiceAccess', () => {
  const access = () => renderHook(() => useDealInvoiceAccess()).result.current;

  it('follows the invoice permissions', () => {
    expect(access()).toEqual({ canRead: true, canCreate: true, canSend: true });
    env.can = { 'invoices:read': true };
    expect(access()).toEqual({ canRead: true, canCreate: false, canSend: false });
    env.can = { 'invoices:create': true, 'invoices:update': true };
    expect(access()).toEqual({ canRead: false, canCreate: false, canSend: false });
  });

  it('gives nothing without WeldBooks or without permissions', () => {
    const none = { canRead: false, canCreate: false, canSend: false };
    env.access = { isInstalled: false, isLoading: false };
    expect(access()).toEqual(none);
    env.access = { isInstalled: true, isLoading: false };
    env.offered = false;
    expect(access()).toEqual(none);
    env.offered = true;
    env.provider = false;
    expect(access()).toEqual(none);
  });

  it('decides whether the deal has an Invoices tab', () => {
    expect(opportunityTabs(true).map((tab) => tab.id)).toContain('invoices');
    expect(opportunityTabs(false).map((tab) => tab.id)).not.toContain('invoices');
  });
});

describe('CreateDealInvoiceDialog', () => {
  it('makes a draft from the first source, the accepted quote', async () => {
    const { onCreated, onOpenChange } = renderDialog();
    expect(await screen.findByRole('radio', { name: 'Quote OFF-12' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Quote OFF-12' })).toHaveAccessibleDescription('€700.00 before VAT · 70% left to invoice');
    expect(screen.getByText('Jansen Bouw')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByText(/already has an invoice/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Create draft' }));
    await waitFor(() =>
      expect(env.salesApi.invoiceFromDeal).toHaveBeenCalledWith('opp_1', { entityId: 'ent_1', source: 'quote', quoteId: 'q_1' }),
    );
    expect(onCreated).toHaveBeenCalledWith(
      { id: 'inv_new', invoiceNumber: null, contactEmail: 'klant@example.test', entityId: 'ent_1' },
      false,
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('makes one from the products, for the chosen entity, and asks to send it', async () => {
    env.entities = [
      { id: 'ent_1', name: 'Acme B.V.' },
      { id: 'ent_2', name: 'Acme Ltd' },
    ];
    const { onCreated } = renderDialog();
    await userEvent.click(await screen.findByRole('radio', { name: 'The products on the deal' }));
    await userEvent.click(screen.getByRole('combobox', { name: 'Invoice from' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Acme Ltd' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create and send' }));
    await waitFor(() => expect(env.salesApi.invoiceFromDeal).toHaveBeenCalledWith('opp_1', { entityId: 'ent_2', source: 'lines' }));
    expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ id: 'inv_new' }), true);
  });

  it('leaves sending out for a member who may only make drafts', async () => {
    renderDialog({ canSend: false });
    await screen.findByRole('button', { name: 'Create draft' });
    expect(screen.queryByRole('button', { name: 'Create and send' })).not.toBeInTheDocument();
  });

  it('warns when the deal is invoiced already', async () => {
    env.salesApi.getDealInvoices.mockResolvedValue({ data: deal({ invoices: [INVOICE] }) });
    renderDialog();
    expect(await screen.findByText(/already has an invoice/)).toBeInTheDocument();
  });

  it('does not warn for a cancelled invoice', async () => {
    env.salesApi.getDealInvoices.mockResolvedValue({ data: deal({ invoices: [{ ...INVOICE, status: 'cancelled' }] }) });
    renderDialog();
    await screen.findByRole('button', { name: 'Create draft' });
    expect(screen.queryByText(/already has an invoice/)).not.toBeInTheDocument();
  });

  it.each([
    [{ contact: null }, /Link a company or person/],
    [{ sources: [] }, /no accepted quote, products or amount/],
  ])('says why a deal can not be invoiced', async (overrides, message) => {
    env.salesApi.getDealInvoices.mockResolvedValue({ data: deal(overrides) });
    renderDialog();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create draft' })).not.toBeInTheDocument();
  });

  it('stays open when the quote was invoiced in the meantime', async () => {
    env.salesApi.invoiceFromDeal.mockRejectedValue(Object.assign(new Error('raw'), { status: 409 }));
    const { onCreated, onOpenChange } = renderDialog();
    await userEvent.click(await screen.findByRole('button', { name: 'Create draft' }));
    await waitFor(() =>
      expect(env.toast.error).toHaveBeenCalledWith('The invoice could not be created', {
        description: 'The accepted quote is invoiced already.',
      }),
    );
    expect(onCreated).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('DealInvoicesTab', () => {
  it('lists the invoices and opens one', async () => {
    env.salesApi.getDealInvoices.mockResolvedValue({ data: deal({ invoices: [INVOICE] }) });
    const onOpenInvoice = vi.fn();
    renderWithProviders(<DealInvoicesTab dealId="opp_1" onOpenInvoice={onOpenInvoice} />);
    await userEvent.click(await screen.findByRole('button', { name: 'F-9' }));
    expect(onOpenInvoice).toHaveBeenCalledWith('inv_1');
    expect(screen.getByText('€605.00')).toBeInTheDocument();
    expect(screen.getByText('Paid')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create invoice' })).not.toBeInTheDocument();
  });

  it('offers to create the first one', async () => {
    const onCreate = vi.fn();
    renderWithProviders(<DealInvoicesTab dealId="opp_1" onOpenInvoice={vi.fn()} onCreate={onCreate} />);
    expect(await screen.findByText('No invoices yet')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create invoice' }));
    expect(onCreate).toHaveBeenCalled();
  });

  it('says so when they can not be loaded', async () => {
    env.salesApi.getDealInvoices.mockRejectedValue(new Error('down'));
    renderWithProviders(<DealInvoicesTab dealId="opp_1" onOpenInvoice={vi.fn()} />);
    expect(await screen.findByText('Could not load the invoices of this deal')).toBeInTheDocument();
  });
});
