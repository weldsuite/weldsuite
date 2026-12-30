import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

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
const env = vi.hoisted(() => ({
  denied: [] as string[],
  ai: true,
  batchId: undefined as string | undefined,
  push: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({
  Link: (await import('../../test/setup')).LinkStub,
  useRouter: () => ({ push: env.push }),
  useParams: () => ({ batchId: env.batchId }),
}));
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }) };
});
vi.mock('@/lib/edition', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/edition')>()), isFeatureAvailable: () => env.ai }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => !env.denied.includes(key) }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('sonner', () => ({ toast: env.toast }));
// The fields are tested on their own.
vi.mock('./product-editor', () => ({ ProductEditor: ({ product }: { product: { name: string } }) => <p>editing {product.name}</p> }));

import NewProductsFromListPage from './page';

const batch = {
  id: 'b1',
  source: 'list.pdf',
  at: '2026-12-01',
  known: [{ productId: 'prod_9', name: 'Old plate' }],
  repeated: 2,
  products: [
    { id: 'prod_1', name: 'Blue bowl', imageUrl: null },
    { id: 'prod_2', name: 'Red cup', imageUrl: null },
  ],
};

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NewProductsFromListPage />
    </QueryClientProvider>,
  );
}
const press = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  env.denied = [];
  env.ai = true;
  env.batchId = undefined;
  env.push.mockReset();
  env.toast.error.mockReset();
  client.get.mockReset().mockImplementation(async (path: string) => ({ data: path.endsWith('/b1') ? batch : [] }));
  client.post.mockReset().mockResolvedValue({ data: { id: 'b1', reply: '' } });
});

describe('giving a list', () => {
  it('reads the pasted list with its supplier and opens what came out', async () => {
    show();
    expect(screen.getByRole('button', { name: 'Fill them in' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('The list'), { target: { value: ' Blue bowl 9.00 ' } });
    fireEvent.change(screen.getByLabelText('Supplier (optional)'), { target: { value: ' Pots BV ' } });
    await press('Fill them in');
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/new-products', expect.objectContaining({ text: 'Blue bowl 9.00', supplierName: 'Pots BV' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldcommerce/products/new-from-list/b1'));
  });

  it('takes a CSV whatever type the computer gives it, and no other file', async () => {
    show();
    const upload = screen.getByLabelText('Choose a file');
    fireEvent.change(upload, { target: { files: [new File(['PK'], 'list.docx', { type: 'application/msword' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('This has to be a PDF or a photo.');
    fireEvent.change(upload, { target: { files: [new File(['a;b'], 'list.csv', { type: 'application/vnd.ms-excel' })] } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('list.csv')).toBeInTheDocument();
    await press('Fill them in');
    await waitFor(() =>
      expect(client.post).toHaveBeenCalledWith(
        '/commerce-assistant/new-products',
        expect.objectContaining({ file: { name: 'list.csv', mime: 'application/vnd.ms-excel', data: btoa('a;b') } }),
      ),
    );
    expect(client.post.mock.calls[0][1]).not.toHaveProperty('text');
    expect(client.post.mock.calls[0][1]).not.toHaveProperty('supplierName');
  });

  it('says why a list could not be read and keeps the words', async () => {
    client.post.mockRejectedValueOnce(new Error('There are no products in this.'));
    show();
    fireEvent.change(screen.getByLabelText('The list'), { target: { value: 'Hello' } });
    await press('Fill them in');
    expect(await screen.findByRole('alert')).toHaveTextContent('There are no products in this.');
    expect(screen.getByLabelText('The list')).toHaveValue('Hello');
    expect(env.push).not.toHaveBeenCalled();
  });

  it('links to the lists that still wait', async () => {
    client.get.mockResolvedValue({ data: [{ id: 'b7', source: 'spring.csv', at: '2026-12-01', count: 3 }] });
    show();
    expect(await screen.findByRole('link', { name: /spring\.csv, 3 products/ })).toHaveAttribute('href', '/weldcommerce/products/new-from-list/b7');
  });

  it('has no field without AI or without permission, and says why', () => {
    env.ai = false;
    show();
    expect(screen.getByText('Reading words and documents is not switched on here.')).toBeInTheDocument();
    expect(screen.queryByLabelText('The list')).not.toBeInTheDocument();
  });

  it('says so to someone who may not add products', () => {
    env.denied = ['products:create'];
    show();
    expect(screen.getByText('You do not have access to this.')).toBeInTheDocument();
    expect(screen.queryByLabelText('The list')).not.toBeInTheDocument();
  });
});

describe('going through the drafts', () => {
  beforeEach(() => {
    env.batchId = 'b1';
  });

  it('goes on to the next one after each answer, until the list is done', async () => {
    show();
    expect(await screen.findByText('editing Blue bowl')).toBeInTheDocument();
    expect(screen.getByText('1 line was already in your products, so I left it alone.')).toBeInTheDocument();
    expect(screen.getByText('2 lines were on the list twice, so I left them out.')).toBeInTheDocument();
    await press('Yes, next one');
    expect(client.post).toHaveBeenLastCalledWith('/commerce-assistant/new-products/b1/prod_1', { how: 'publish' });
    expect(await screen.findByText('editing Red cup')).toBeInTheDocument();
    // One left: there is no "all" any more.
    expect(screen.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
    await press('Keep as draft');
    expect(client.post).toHaveBeenLastCalledWith('/commerce-assistant/new-products/b1/prod_2', { how: 'keep' });
    expect(await screen.findByText('That was the whole list.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'To your products' })).toHaveAttribute('href', '/weldcommerce/products');
  });

  it('opens the product that is pressed in the list', async () => {
    show();
    await screen.findByText('editing Blue bowl');
    await press('Red cup');
    expect(screen.getByText('editing Red cup')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Red cup' })).toHaveAttribute('aria-current', 'true');
    await press('Previous');
    expect(screen.getByText('editing Blue bowl')).toBeInTheDocument();
  });

  it('deletes a draft only after a second yes', async () => {
    show();
    await screen.findByText('editing Blue bowl');
    await press('Delete the draft');
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Delete Blue bowl?' })).getByRole('button', { name: 'Cancel' }));
    expect(client.post).not.toHaveBeenCalled();
    await press('Delete the draft');
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Delete Blue bowl?' })).getByRole('button', { name: 'Delete the draft' }));
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/new-products/b1/prod_1', { how: 'drop' });
    expect(await screen.findByText('editing Red cup')).toBeInTheDocument();
  });

  it('puts all of them in the shop after a yes', async () => {
    show();
    await screen.findByText('editing Blue bowl');
    await press('Accept all 2');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Accept all 2' }));
    expect(await screen.findByText('That was the whole list.')).toBeInTheDocument();
    expect(client.post.mock.calls.map(([path, body]) => [path, body.how])).toEqual([
      ['/commerce-assistant/new-products/b1/prod_1', 'publish'],
      ['/commerce-assistant/new-products/b1/prod_2', 'publish'],
    ]);
  });

  it('stops at the first one that is refused, which stays', async () => {
    client.post.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(new Error('Red cup has no price.'));
    show();
    await screen.findByText('editing Blue bowl');
    await press('Accept all 2');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Accept all 2' }));
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('Red cup has no price.'));
    expect(screen.getByText('editing Red cup')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Blue bowl' })).not.toBeInTheDocument();
  });

  it('keeps the product when its answer is refused', async () => {
    client.post.mockRejectedValueOnce(new Error('It has no price.'));
    show();
    await screen.findByText('editing Blue bowl');
    await press('Yes, next one');
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('It has no price.'));
    expect(screen.getByText('editing Blue bowl')).toBeInTheDocument();
  });

  it('changes a product by what someone says, and reads it again', async () => {
    client.post.mockResolvedValueOnce({ data: { reply: 'The price is 22.50 now.' } });
    show();
    await screen.findByText('editing Blue bowl');
    fireEvent.change(screen.getByRole('textbox', { name: 'Say what you want' }), { target: { value: 'make it 22.50' } });
    const readsBefore = client.get.mock.calls.length;
    await press('Send');
    expect(await screen.findByText('The price is 22.50 now.')).toBeInTheDocument();
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/new-products/b1/prod_1/rewrite', expect.objectContaining({ text: 'make it 22.50' }));
    expect(client.get.mock.calls.length).toBeGreaterThan(readsBefore);

    client.post.mockRejectedValueOnce(new Error('No credits left.'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Say what you want' }), { target: { value: 'shorter' } });
    await press('Send');
    expect(await screen.findByText('No credits left.')).toBeInTheDocument();
  });

  it('can only be looked at without permission to change products', async () => {
    env.denied = ['products:update'];
    show();
    expect(await screen.findByText('editing Blue bowl')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yes, next one' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('offers to try again when the list cannot be loaded', async () => {
    client.get.mockRejectedValueOnce(new Error('offline'));
    show();
    expect(await screen.findByText('This could not be loaded.')).toBeInTheDocument();
    await press(/again|retry/i);
    expect(await screen.findByText('editing Blue bowl')).toBeInTheDocument();
  });
});
