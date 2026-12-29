import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InvoiceIdea, InvoiceSentence } from '@/lib/api/domains/weldbooks-assistant';

const env = vi.hoisted(() => ({
  search: {} as { invoice?: string },
  invoice: undefined as unknown,
  idea: null as unknown,
  asked: [] as unknown[],
  navigate: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => env.navigate, useSearch: () => env.search }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => true }));
vi.mock('@/lib/weldbooks/use-weldbooks-format', () => ({
  useWeldbooksFormat: () => ({ formatMoney: (amount: string) => `€${amount}`, formatDate: (date: string) => date, formatNumber: String }),
}));
vi.mock('@/hooks/queries/use-accounting-queries', () => ({ useAccountingInvoice: () => ({ data: env.invoice ? { data: env.invoice } : undefined, isError: false }) }));
vi.mock('@/hooks/queries/use-weldbooks-assistant-queries', () => ({
  isBooksAssistantAiAvailable: () => true,
  useInvoiceFromSentence: () => ({
    isPending: false,
    mutate: (input: InvoiceSentence, options: { onSuccess: (idea: InvoiceIdea) => void }) => {
      env.asked.push(input);
      options.onSuccess(env.idea as InvoiceIdea);
    },
  }),
}));
vi.mock('../components/invoice-preview', () => ({ InvoicePreview: () => <div data-testid="paper" /> }));
vi.mock('../components/send-invoice-dialog', () => ({ SendInvoiceDialog: () => <div role="dialog" /> }));

import { renderWithProviders } from '../../banking/components/test-utils';
import SayInvoicePage from './page';

const say = async (text: string) => {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox'), `${text}{Enter}`);
  return user;
};

describe('an invoice from one sentence', () => {
  beforeEach(() => {
    env.search = {};
    env.invoice = undefined;
    env.asked = [];
    env.navigate.mockReset();
  });

  it('asks which customer when the words name two, and goes on with the same words', async () => {
    env.idea = { ask: 'customer', choices: [{ contactId: 'a', name: 'Bakker Bouw' }, { contactId: 'b', name: 'Bakker Jansen' }] } satisfies InvoiceIdea;
    renderWithProviders(<SayInvoicePage />);
    const user = await say('invoice Bakker');
    expect(screen.getByText('Which customer do you mean?')).toBeInTheDocument();
    env.idea = { invoiceId: 'inv_1', why: [], noPrice: [] } satisfies InvoiceIdea;
    await user.click(screen.getByRole('button', { name: 'Bakker Jansen' }));
    expect(env.asked[1]).toEqual({ text: 'invoice Bakker', contactId: 'b', invoiceId: undefined });
    expect(env.navigate.mock.lastCall?.[0]).toMatchObject({ search: { invoice: 'inv_1' } });
  });

  it('shows the draft, changes it with the next sentence and sends only through the dialog', async () => {
    env.search = { invoice: 'inv_1' };
    env.invoice = { id: 'inv_1', status: 'draft', contactName: 'Bakker Bouw', total: '1200', currency: 'EUR', items: [] };
    env.idea = { invoiceId: 'inv_1', why: [], noPrice: ['Lamp'] } satisfies InvoiceIdea;
    renderWithProviders(<SayInvoicePage />);
    expect(screen.getByTestId('paper')).toBeInTheDocument();
    expect(screen.getByText('This is the invoice for Bakker Bouw. It is €1200.')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Send it' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await say('add a lamp');
    expect(env.asked[0]).toEqual({ text: 'add a lamp', contactId: undefined, invoiceId: 'inv_1' });
    expect(screen.getByText(/I do not know the price of: Lamp/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send it' })).toBeDisabled();
  });
});
