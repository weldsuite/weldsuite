import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InvoicePeppol, PeppolMessage } from '@/lib/api/domains/weldbooks-peppol';
import { setRuntimeConfig } from '@/lib/runtime-config';

const env = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  api: { invoice: vi.fn(), sendInvoice: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatDateTime: (value: string) => `at ${value}` }),
}));
vi.mock('@/lib/api/domains/weldbooks-peppol', () => ({ peppolApi: env.api }));

import { renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';
import { InvoicePeppolCard } from './invoice-peppol-card';

const receiver = { id: '0106:87654321', registered: true, invoices: true, creditNotes: false, name: 'Klant BV' };

function answer(overrides: Partial<InvoicePeppol> = {}): { data: InvoicePeppol } {
  return {
    data: {
      configured: true,
      registration: { participantId: '0106:12345678', status: 'active' },
      receiver,
      lookupFailed: false,
      problems: [],
      canSend: true,
      messages: [],
      ...overrides,
    },
  };
}

function message(status: string, error: string | null = null): PeppolMessage {
  return {
    id: 'ppm_1',
    createdAt: '2026-12-30T09:00:00Z',
    direction: 'out',
    documentType: 'invoice',
    documentNumber: 'F-1',
    invoiceId: 'inv_1',
    billId: null,
    documentId: null,
    senderId: '0106:12345678',
    receiverId: receiver.id,
    status,
    error,
    completedAt: null,
  };
}

const show = (isCreditMemo = false) => renderWithProviders(<InvoicePeppolCard invoiceId="inv_1" isCreditMemo={isCreditMemo} />);

beforeEach(() => setRuntimeConfig({ backend: 'rust', modules: ['core', 'books'], unavailableFeatures: [] }));
afterEach(() => {
  setRuntimeConfig(null);
  vi.clearAllMocks();
});

describe('InvoicePeppolCard', () => {
  it('says nothing while the company is not registered', async () => {
    env.api.invoice.mockResolvedValue(answer({ registration: null, receiver: null, canSend: false }));
    show();
    await waitFor(() => expect(env.api.invoice).toHaveBeenCalled());
    expect(screen.queryByTestId('invoice-peppol-card')).toBeNull();
  });

  it('sends after asking, and then shows what became of it', async () => {
    env.api.invoice.mockResolvedValueOnce(answer());
    env.api.sendInvoice.mockResolvedValue({ data: { peppol: message('sent') } });
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Send over Peppol' }));
    expect(env.api.sendInvoice).not.toHaveBeenCalled();
    env.api.invoice.mockResolvedValue(answer({ receiver: null, canSend: false, messages: [message('sent')] }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Klant BV');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send over Peppol' }));
    expect(await screen.findByText('Delivered')).toBeInTheDocument();
    expect(env.api.sendInvoice).toHaveBeenCalledWith('inv_1');
    expect(screen.queryByText(/Fill in the customer/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Send/ })).toBeNull();
  });

  it('lists what is missing', async () => {
    env.api.invoice.mockResolvedValue(answer({ problems: ['seller_iban', 'buyer_address'], canSend: false }));
    show();
    expect(within(await screen.findByTestId('peppol-problems')).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      "Your company's IBAN",
      "The customer's full address",
    ]);
  });

  it('tells a customer who does not receive apart from a network that is away', async () => {
    env.api.invoice.mockResolvedValue(answer({ receiver: null, lookupFailed: true, canSend: false }));
    const first = show();
    expect(await screen.findByText(/can't be reached/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Look again' })).toBeInTheDocument();
    first.unmount();
    env.api.invoice.mockResolvedValue(answer({ canSend: false }));
    show(true);
    expect(await screen.findByText(/doesn't take this kind of document/)).toBeInTheDocument();
  });

  it('says why one failed and lets it go again', async () => {
    env.api.invoice.mockResolvedValue(answer({ messages: [message('failed', 'refused')] }));
    show();
    expect(await screen.findByText("The customer's provider did not accept it.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send again over Peppol' })).toBeInTheDocument();
  });
});
