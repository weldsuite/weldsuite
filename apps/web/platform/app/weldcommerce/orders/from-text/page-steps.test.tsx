import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { OrderIdea, OrderIdeaLine, ShopItem } from '@weldsuite/app-api-client/schemas/commerce-assistant';

const client = vi.hoisted(() => ({
  get: vi.fn(),
  getRaw: vi.fn(),
  post: vi.fn(),
  postForm: vi.fn(),
  postBinary: vi.fn(),
  patch: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
}));
const env = vi.hoisted(() => ({ allowed: true, ai: true, push: vi.fn(), dirty: false, toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../../test/setup')).LinkStub, useRouter: () => ({ push: env.push }) }));
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }), useAppApiClient: () => ({ getClient: async () => client }) };
});
vi.mock('@/lib/edition', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/edition')>()), isFeatureAvailable: () => env.ai }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@/components/shared/unsaved-changes-guard', () => ({
  UnsavedChangesGuard: ({ dirty }: { dirty: boolean }) => {
    env.dirty = dirty;
    return null;
  },
}));
vi.mock('@/components/objects/_shared/record-selection-modal', () => ({
  RecordSelectionModal: ({ open, onSelectRecord }: { open: boolean; onSelectRecord: (record: { kind: string; id: string; displayName: string }) => void }) =>
    open ? (
      <button type="button" onClick={() => onSelectRecord({ kind: 'company', id: 'comp_9', displayName: 'Found BV' })}>
        Found BV
      </button>
    ) : null,
}));

import OrderFromTextPage from './page';

const bowl: ShopItem = { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null };
const cup: ShopItem = { productId: 'prod_2', variantId: 'var_2', name: 'Red cup', sku: null, imageUrl: null };
const line: OrderIdeaLine = { quote: '4 blue bowls', item: bowl, candidates: [], sure: true, because: 'name', quantity: 4, unitPrice: 5, free: 10 };
const idea: OrderIdea = {
  sourceText: 'Hi, please send 4 blue bowls and 2 cups before Friday. Kim',
  customer: { kind: 'company', id: 'comp_1', name: 'Acme', email: 'buy@acme.nl', paymentTermsDays: 14, open: 100, creditLimit: 500 },
  customerCandidates: [],
  sender: { name: 'Kim', email: 'kim@example.com' },
  lines: [line],
  wantedBy: null,
  onInvoice: false,
  reference: null,
  note: null,
  currency: 'EUR',
};

const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));

/** Opens the page and has `change` read from the pasted words. */
async function read(change: Partial<OrderIdea> = {}) {
  client.post.mockResolvedValueOnce({ data: { ...idea, ...change } });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OrderFromTextPage />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText('What they sent'), { target: { value: idea.sourceText } });
  await press('Read it');
  await screen.findByRole('region', { name: 'Draft' });
}
async function say(words: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Say what you want' }), { target: { value: words } });
  await press('Send');
}
/** What was sent to place the order. */
const placed = () => client.post.mock.calls.find(([path]) => path === '/orders')?.[1];

beforeEach(() => {
  env.allowed = true;
  env.ai = true;
  env.push.mockReset();
  env.toast.success.mockReset();
  env.toast.error.mockReset();
  client.post.mockReset().mockResolvedValue({ data: { id: 'ord_1', orderNumber: '1001' } });
});

describe('an order from an email, step by step', () => {
  it('is closed without permission, and without AI', () => {
    env.allowed = false;
    const { unmount } = render(<QueryClientProvider client={new QueryClient()}><OrderFromTextPage /></QueryClientProvider>);
    expect(screen.getByText('You do not have access to this.')).toBeInTheDocument();
    unmount();
    env.allowed = true;
    env.ai = false;
    render(<QueryClientProvider client={new QueryClient()}><OrderFromTextPage /></QueryClientProvider>);
    expect(screen.getByText('Reading words and documents is not switched on here.')).toBeInTheDocument();
    expect(screen.queryByLabelText('What they sent')).not.toBeInTheDocument();
  });

  it('says when it could not be read, and keeps the words', async () => {
    client.post.mockRejectedValueOnce('nope');
    render(<QueryClientProvider client={new QueryClient()}><OrderFromTextPage /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('What they sent'), { target: { value: 'Hi' } });
    await press('Read it');
    expect(await screen.findByRole('alert')).toHaveTextContent('I could not read this.');
    expect(screen.getByLabelText('What they sent')).toHaveValue('Hi');
  });

  it('shows what was read beside what they wrote', async () => {
    await read({ wantedBy: { date: '2027-01-15', quote: 'before Friday' }, onInvoice: true, reference: 'PO-7', note: 'Ring twice' });
    const source = screen.getByRole('region', { name: 'What they sent' });
    expect(within(source).getByText('4 blue bowls').tagName).toBe('MARK');
    expect(within(source).getByText('before Friday').tagName).toBe('MARK');
    expect(within(source).getByText('kim@example.com')).toBeInTheDocument();
    const draft = screen.getByRole('region', { name: 'Draft' });
    expect(within(draft).getByRole('heading', { name: 'Acme' })).toBeInTheDocument();
    expect(within(draft).getByText(/Pays within 14 days, .*100.* of .*500.* in use/)).toBeInTheDocument();
    for (const note of ['They ask for it before January 15.', 'They want to pay by invoice.', 'Their reference: PO-7', 'Ring twice', '10 in stock']) {
      expect(within(draft).getByText(note)).toBeInTheDocument();
    }
  });

  it('places the order and opens it, and nothing is unsaved any more', async () => {
    await read({ wantedBy: { date: '2027-01-15', quote: 'before Friday' } });
    expect(env.dirty).toBe(true);
    expect(placed()).toBeUndefined();
    await press('Place the order');
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldcommerce/orders?stack=order:ord_1'));
    expect(placed()).toMatchObject({
      companyId: 'comp_1',
      personId: null,
      internalNote: 'They ask for it before January 15.',
      status: 'confirmed',
      items: [{ productId: 'prod_1', quantity: 4, unitPrice: '5.00' }],
    });
    expect(env.dirty).toBe(false);
    expect(env.toast.success).toHaveBeenCalledWith('Order 1001 is placed.');
  });

  it('keeps the draft when the order is refused', async () => {
    await read();
    client.post.mockRejectedValueOnce(new Error('Acme is blocked.'));
    await press('Place the order');
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('Acme is blocked.'));
    expect(screen.getByRole('button', { name: 'Place the order' })).toBeInTheDocument();
    expect(env.dirty).toBe(true);
    expect(env.push).not.toHaveBeenCalled();
  });

  it('starts over with an empty field', async () => {
    await read();
    await press('Start over');
    expect(screen.getByLabelText('What they sent')).toHaveValue('');
  });
});

describe('who the order is for', () => {
  it('is chosen from the customers it may be', async () => {
    await read({ customer: null, customerCandidates: [{ kind: 'person', id: 'per_1', name: 'Kim de Vries', email: null }] });
    expect(screen.getByText('I am not sure. Choose the right one.')).toBeInTheDocument();
    await press('Kim de Vries');
    await press('Place the order');
    await waitFor(() => expect(placed()).toMatchObject({ companyId: null, personId: 'per_1', customerName: 'Kim de Vries' }));
  });

  it('can be a company that is looked up', async () => {
    await read({ customer: null });
    expect(screen.getByText('I do not know this sender. Find the customer, or place it under their name.')).toBeInTheDocument();
    await press('Find a company');
    await press('Found BV');
    expect(screen.getByRole('heading', { name: 'Found BV' })).toBeInTheDocument();
    await press('Place the order');
    await waitFor(() => expect(placed()).toMatchObject({ companyId: 'comp_9', customerName: 'Found BV', customerEmail: null }));
  });

  it('can be just the name under the email, or its address', async () => {
    await read({ customer: null, sender: { name: null, email: 'kim@example.com' } });
    await press('Use this name');
    await press('Place the order');
    await waitFor(() =>
      expect(placed()).toMatchObject({ companyId: null, personId: null, customerName: 'kim@example.com', customerEmail: 'kim@example.com' }),
    );
  });

  it('has no name to use when nobody signed', async () => {
    await read({ customer: null, sender: { name: null, email: null } });
    expect(screen.getByRole('button', { name: 'Find a company' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this name' })).not.toBeInTheDocument();
  });
});

describe('which product a line means', () => {
  it('takes another product without the price and stock of the first', async () => {
    await read({ lines: [{ ...line, sure: false, candidates: [bowl, cup] }] });
    expect(screen.getByText('"4 blue bowls" is Blue bowl. Right?')).toBeInTheDocument();
    expect(screen.getByText('The name matches.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Blue bowl' })).not.toBeInTheDocument();
    await press('Red cup');
    await press('Place the order');
    // The variant is ordered, at the catalogue's price.
    await waitFor(() => expect(placed()).toMatchObject({ items: [{ variantId: 'var_2', quantity: 4, unitPrice: null }] }));
  });

  it('leaves out a line nothing matches, and then has nothing to place', async () => {
    await read({ lines: [{ ...line, item: null, sure: false, because: null, unitPrice: null, free: null }] });
    expect(screen.getByText('I could not find "4 blue bowls"')).toBeInTheDocument();
    expect(screen.getByText('Nothing matches. Choose one of these, or leave it out.')).toBeInTheDocument();
    await press('Leave it out');
    expect(await screen.findByText('I found no products in this.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Place the order' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('follows a number typed in the draft, and a line taken out', async () => {
    await read({ lines: [line, { ...line, item: cup, quote: '2 cups', quantity: 2 }] });
    fireEvent.change(screen.getByLabelText('Number Blue bowl'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Number Blue bowl'), { target: { value: '0' } });
    expect(screen.getByLabelText('Number Blue bowl')).toHaveValue(6);
    await press('Remove Red cup');
    await press('Place the order');
    await waitFor(() => expect(placed().items).toEqual([{ productId: 'prod_1', quantity: 6, unitPrice: '5.00' }]));
  });
});

describe('changing the order in words', () => {
  it('sends the lines that are known and keeps the one still to decide', async () => {
    await read({ lines: [line, { ...line, quote: '2 cups', item: null, candidates: [cup], sure: false, unitPrice: null, free: null }] });
    client.post.mockResolvedValueOnce({
      data: { understood: true, reply: '10% off the bowls.', lines: [{ line: 0, item: bowl, quantity: 4, unitPrice: 4.5 }, { line: null, item: { ...cup, productId: 'prod_3', variantId: null, name: 'Plate' }, quantity: 1, unitPrice: 3 }] },
    });
    await say('10% off the bowls and add a plate');
    expect(await screen.findByText('10% off the bowls.')).toBeInTheDocument();
    expect(client.post).toHaveBeenLastCalledWith(
      '/commerce-assistant/order-ideas/change',
      expect.objectContaining({ text: '10% off the bowls and add a plate', lines: [{ productId: 'prod_1', variantId: null, name: 'Blue bowl', quantity: 4, unitPrice: 5 }] }),
    );
    expect(screen.getByLabelText('Number Plate')).toHaveValue(1);
    expect(screen.getByText('Which product is "2 cups"?')).toBeInTheDocument();
    await press('Red cup');
    await press('Place the order');
    await waitFor(() =>
      expect(placed().items).toEqual([
        { productId: 'prod_1', quantity: 4, unitPrice: '4.50' },
        { productId: 'prod_3', quantity: 1, unitPrice: '3.00' },
        { variantId: 'var_2', quantity: 4, unitPrice: null },
      ]),
    );
  });

  it('keeps two lines of the same product apart, and asks for no price it does not know', async () => {
    await read({ lines: [line, { ...line, quote: '2 more bowls', quantity: 2, unitPrice: null }] });
    client.post.mockResolvedValueOnce({
      data: { understood: true, reply: 'Changed.', lines: [{ line: 0, item: bowl, quantity: 6, unitPrice: 5 }, { line: 1, item: bowl, quantity: 2, unitPrice: 5 }] },
    });
    await say('six of the first');
    await screen.findByText('Changed.');
    expect(client.post.mock.lastCall?.[1].lines.map((sent: { unitPrice: number | null }) => sent.unitPrice)).toEqual([5, null]);
    await userEvent.click(screen.getAllByRole('button', { name: 'Remove Blue bowl' })[0]!);
    await press('Place the order');
    await waitFor(() => expect(placed().items).toEqual([{ productId: 'prod_1', quantity: 2, unitPrice: '5.00' }]));
  });

  it('forgets the last reply when the draft changes', async () => {
    await read();
    client.post.mockResolvedValueOnce({ data: { understood: false, reply: 'Which bowls?', lines: [] } });
    await say('hm');
    await screen.findByText('Which bowls?');
    fireEvent.change(screen.getByLabelText('Number Blue bowl'), { target: { value: '6' } });
    expect(screen.queryByText('Which bowls?')).not.toBeInTheDocument();
  });

  it('does not bring a draft back that was thrown away while the change was read', async () => {
    await read();
    let answer = (_: unknown) => {};
    client.post.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await say('two more');
    await press('Start over');
    await act(async () => answer({ data: { understood: true, reply: 'Two more.', lines: [{ line: 0, item: bowl, quantity: 6, unitPrice: 5 }] } }));
    expect(screen.getByLabelText('What they sent')).toBeInTheDocument();
  });

  it('changes nothing when the words were not understood or could not be read', async () => {
    await read();
    client.post.mockResolvedValueOnce({ data: { understood: false, reply: '', lines: [] } });
    await say('hm');
    expect(await screen.findByText('I did not understand that as one of the answers.')).toBeInTheDocument();
    expect(screen.getByLabelText('Number Blue bowl')).toHaveValue(4);
    client.post.mockRejectedValueOnce(new Error('No credits left.'));
    await say('two more');
    expect(await screen.findByText('No credits left.')).toBeInTheDocument();
    expect(screen.getByLabelText('Number Blue bowl')).toHaveValue(4);
  });
});
