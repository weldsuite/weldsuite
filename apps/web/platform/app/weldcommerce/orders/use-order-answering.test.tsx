import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  AddressQuestion,
  ApprovalQuestion,
  OrderQuestion,
  OrderReading,
  PaymentQuestion,
  ProductQuestion,
  StockQuestion,
} from '@weldsuite/app-api-client/schemas/commerce-assistant';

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
const env = vi.hoisted(() => ({ allowed: true, ai: true, compose: null as { openCompose: ReturnType<typeof vi.fn> } | null }));

vi.mock('@/lib/i18n/provider', async () => (await import('../test/setup')).i18nMock());
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }) };
});
vi.mock('@/lib/edition', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/edition')>()), isFeatureAvailable: () => env.ai }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/contexts/compose-context', () => ({ useComposeSafe: () => env.compose }));

import { OrderIsland, useQuestionQueue } from './components/order-island';

const base = {
  orderId: 'ord_1',
  orderNumber: '1001',
  customerName: 'Kim',
  customerEmail: 'kim@example.com',
  total: 400,
  currency: 'EUR',
  since: '2026-12-01T10:00:00Z',
  mine: true,
};
const approval: ApprovalQuestion = {
  ...base,
  id: 'q_approval',
  kind: 'approval',
  companyId: 'comp_1',
  companyName: 'Acme',
  reason: 'company_threshold',
  limit: 300,
  open: 700,
  creditLimit: 1000,
  invoicesPaid: 4,
  paidEarlyDays: 2,
};
const address: AddressQuestion = {
  ...base,
  id: 'q_address',
  kind: 'address',
  address: { address1: 'Kerkstraat', address2: null, city: 'Utrecht', postalCode: null, country: 'nl' },
  problem: 'no_house_number',
};
const payment: PaymentQuestion = { ...base, id: 'q_payment', kind: 'payment_failed', failedAt: null, linkSentAt: null };
const unknown: ProductQuestion = {
  ...base,
  id: 'q_unknown',
  kind: 'unknown_product',
  orderItemId: 'item_1',
  itemName: 'BWL-9',
  itemSku: null,
  quantity: 2,
  suggestions: [{ productId: 'prod_1', variantId: 'var_1', name: 'Blue bowl', sku: null, imageUrl: null }],
};
const stock: StockQuestion = {
  ...base,
  id: 'q_stock',
  kind: 'no_stock',
  item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
  needed: 5,
  free: 2,
  expectedOn: null,
};

function Island({ questions }: Readonly<{ questions: OrderQuestion[] }>) {
  return <OrderIsland queue={useQuestionQueue(questions)} />;
}

function show(...questions: OrderQuestion[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Island questions={questions} />
    </QueryClientProvider>,
  );
}

const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const answerPath = (id: string) => `/commerce-assistant/questions/${id}/answer`;

/** Types into the field under the answers; what comes back is `reading`. */
async function say(words: string, reading: Partial<OrderReading>) {
  client.post.mockResolvedValueOnce({ data: { how: null, params: {}, reply: '', ...reading } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Say what you want' }), { target: { value: words } });
  await press('Send');
  await waitFor(() => expect(screen.queryByText('Working on it…')).not.toBeInTheDocument());
}

beforeEach(() => {
  env.allowed = true;
  env.ai = true;
  env.compose = null;
  client.post.mockReset().mockResolvedValue({ data: {} });
});

describe('answering a question about an order', () => {
  it('lets an order through, says so and goes on to the next question', async () => {
    show(approval, payment);
    expect(screen.getByText(/The order of Acme is .* over what they may order without you/)).toBeInTheDocument();
    expect(screen.getByText('1 of 2')).toBeInTheDocument();
    await press('Let it through');
    expect(client.post).toHaveBeenCalledExactlyOnceWith(answerPath('q_approval'), { how: 'approve' });
    expect(await screen.findByText('Order 1001 is let through.')).toBeInTheDocument();
    expect(screen.getByText('The payment of Kim failed. Send a new link?')).toBeInTheDocument();
  });

  it('goes to another question and back without answering', async () => {
    show(approval, payment);
    await press('Next');
    expect(screen.getByText('The payment of Kim failed. Send a new link?')).toBeInTheDocument();
    await press('Previous');
    expect(screen.getByRole('button', { name: 'Let it through' })).toBeInTheDocument();
    expect(client.post).not.toHaveBeenCalled();
  });

  it('refuses an order, or raises what they may order alone', async () => {
    show(approval, { ...approval, id: 'q_second' });
    await press('Do not let it through');
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_approval'), { how: 'reject' });
    await screen.findByText('Order 1001 is not let through.');
    await press(/From now on up to .*1,500.* without me/);
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_second'), { how: 'raise_limit', amount: 1500 });
  });

  it('does not offer a new limit when it was the limit of one buyer', () => {
    show({ ...approval, reason: 'buyer_limit' });
    expect(screen.getByRole('button', { name: 'Let it through' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /From now on up to/ })).not.toBeInTheDocument();
  });

  it('keeps the question and says why when the answer is refused', async () => {
    client.post.mockRejectedValueOnce(new Error('This order was already approved.'));
    show(approval);
    await press('Let it through');
    expect(await screen.findByRole('alert')).toHaveTextContent('This order was already approved.');
    expect(screen.getByRole('button', { name: 'Let it through' })).toBeInTheDocument();
  });

  it('has a sentence of its own for a failure without one', async () => {
    client.post.mockRejectedValueOnce('nope');
    show(stock);
    await press('Wait for it');
    expect(await screen.findByRole('alert')).toHaveTextContent('That did not work.');
  });

  it('only shows the question to someone who may not change orders', () => {
    env.allowed = false;
    show(payment);
    expect(screen.getByText('The payment of Kim failed. Send a new link?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send a new link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write to the customer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('has the answers but no words without AI', () => {
    env.ai = false;
    show(address);
    expect(screen.getByRole('button', { name: 'I have sorted it' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write to the customer' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('waits for a payment, or cancels the order only after a second yes', async () => {
    show(payment, { ...payment, id: 'q_second' });
    await press('Wait');
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_payment'), { how: 'wait' });
    await screen.findByText('Order 1001 waits.');

    await press('Cancel the order');
    const dialog = screen.getByRole('dialog', { name: 'Cancel order 1001?' });
    expect(client.post).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel the order' }));
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_second'), { how: 'cancel_order' });
    expect(await screen.findByText('Order 1001 is cancelled.')).toBeInTheDocument();
  });

  it('says which product a line is', async () => {
    show(unknown, { ...unknown, id: 'q_second' });
    await press('Blue bowl');
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_unknown'), { how: 'is_product', productId: 'prod_1', variantId: 'var_1' });
    await screen.findByText('I know the product now. Order 1001 goes on.');
    await press('I have sorted it');
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_second'), { how: 'handled' });
  });

  it('takes an order without enough stock off the list', async () => {
    show(stock);
    await press('I have sorted it');
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_stock'), { how: 'handled' });
    expect(await screen.findByText('Noted. Order 1001 is off your list.')).toBeInTheDocument();
  });
});

describe('the right address', () => {
  it('is checked before it is saved', async () => {
    show(address);
    await press('I know the address');
    expect(screen.getByLabelText('Street and number')).toHaveValue('Kerkstraat');
    fireEvent.change(screen.getByLabelText('Street and number'), { target: { value: ' ' } });
    fireEvent.change(screen.getByLabelText('Country (2 letters)'), { target: { value: 'Netherlands' } });
    await press('Save the address');
    expect(await screen.findAllByText('Fill in the street and number, the town and a 2 letter country.')).toHaveLength(2);
    expect(client.post).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Street and number'), { target: { value: ' Kerkstraat 12 ' } });
    fireEvent.change(screen.getByLabelText('Country (2 letters)'), { target: { value: 'nl' } });
    await press('Save the address');
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith(answerPath('q_address'), {
        how: 'correct',
        address: { address1: 'Kerkstraat 12', address2: null, city: 'Utrecht', postalCode: null, country: 'NL' },
      }),
    );
    expect(await screen.findByText('The address of order 1001 is saved.')).toBeInTheDocument();
  });

  it('starts empty for an order without one, and keeps the extra line', async () => {
    show({ ...address, address: { address1: null, address2: null, city: null, postalCode: null, country: null }, problem: 'no_street' });
    await press('I know the address');
    const typed = { 'Street and number': 'Dam 1', 'Extra line': 'Floor 2', 'Postal code': '1012 JS', Town: 'Amsterdam', 'Country (2 letters)': 'NL' };
    for (const [label, value] of Object.entries(typed)) {
      expect(screen.getByLabelText(label)).toHaveValue('');
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    await press('Save the address');
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith(answerPath('q_address'), {
        how: 'correct',
        address: { address1: 'Dam 1', address2: 'Floor 2', city: 'Amsterdam', postalCode: '1012 JS', country: 'NL' },
      }),
    );
  });

  it('can also be sorted out elsewhere', async () => {
    show(address);
    await press('I have sorted it');
    expect(client.post).toHaveBeenCalledWith(answerPath('q_address'), { how: 'handled' });
  });
});

describe('an answer in someone’s own words', () => {
  it('is read back first and done only after a yes', async () => {
    show(approval);
    await say('up to 2000 is fine', { how: 'raise_limit', params: { amount: 2000, comment: 'Good customer' }, reply: 'Up to 2,000 from now on?' });
    expect(client.post).toHaveBeenCalledExactlyOnceWith('/commerce-assistant/questions/q_approval/read', expect.objectContaining({ text: 'up to 2000 is fine' }));
    expect(screen.getByText('Up to 2,000 from now on?')).toBeInTheDocument();
    await press('Yes, do that');
    expect(client.post).toHaveBeenLastCalledWith(answerPath('q_approval'), { how: 'raise_limit', amount: 2000, comment: 'Good customer' });
  });

  it('brings the answers back after a no', async () => {
    show(unknown);
    await say('the blue one', { how: 'is_product', params: { productId: 'prod_1', variantId: 'var_1' }, reply: 'The blue bowl?' });
    await press('No');
    expect(screen.getByRole('button', { name: 'Blue bowl' })).toBeInTheDocument();
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('cannot be confirmed when it was not understood or misses something', async () => {
    show(approval);
    await say('hm', {});
    expect(screen.getByText('I did not understand that as one of the answers.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yes, do that' })).not.toBeInTheDocument();
    await say('raise it', { how: 'raise_limit', params: { amount: 0 }, reply: 'To how much?' });
    expect(screen.getByText('To how much?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yes, do that' })).not.toBeInTheDocument();
  });

  it('still asks before cancelling an order', async () => {
    show(payment);
    await say('forget it', { how: 'cancel_order', reply: 'Cancel it?' });
    await press('Yes, do that');
    expect(screen.getByRole('dialog', { name: 'Cancel order 1001?' })).toBeInTheDocument();
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('opens the address form when they say it is another address', async () => {
    show(address);
    await say('it moved', { how: 'correct', reply: 'Then fill in the address.' });
    expect(screen.queryByRole('button', { name: 'Yes, do that' })).not.toBeInTheDocument();
    await press('I know the address');
    expect(screen.getByLabelText('Street and number')).toBeInTheDocument();
  });

  it('says when it could not be read', async () => {
    client.post.mockRejectedValueOnce(new Error('No credits left.'));
    show(payment);
    fireEvent.change(screen.getByRole('textbox', { name: 'Say what you want' }), { target: { value: 'wait' } });
    await press('Send');
    expect(await screen.findByRole('alert')).toHaveTextContent('No credits left.');
  });
});

describe('a message to the customer', () => {
  it('is written, changed and opened in WeldMail, never sent from here', async () => {
    env.compose = { openCompose: vi.fn() };
    client.post.mockResolvedValueOnce({ data: { to: null, subject: 'Your order', body: 'Hello' } });
    show(payment);
    await press('Write to the customer');
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/questions/q_payment/message', expect.anything());
    fireEvent.change(await screen.findByLabelText('Subject'), { target: { value: 'Your order 1001' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello Kim' } });
    expect(screen.queryByRole('button', { name: 'Write to the customer' })).not.toBeInTheDocument();
    await press('Open in my mail');
    expect(env.compose.openCompose).toHaveBeenCalledWith({ to: 'kim@example.com', subject: 'Your order 1001', body: expect.stringContaining('Hello Kim') });
    expect(client.post).toHaveBeenCalledTimes(1);
  });

  it('says when it could not be written', async () => {
    client.post.mockRejectedValueOnce(new Error('timeout'));
    show(stock);
    await press('Write to the customer');
    expect(await screen.findByRole('alert')).toHaveTextContent('I could not write the message.');
  });

  it('is not offered for a customer without an email address', () => {
    show({ ...address, customerEmail: null });
    expect(screen.queryByRole('button', { name: 'Write to the customer' })).not.toBeInTheDocument();
  });
});
