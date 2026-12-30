import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ProductRow } from '@weldsuite/app-api-client/schemas/commerce-assistant';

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
  push: vi.fn(),
  openPanel: vi.fn(),
  createIntent: null as (() => void) | null,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => (await import('../../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({ Link: (await import('../../test/setup')).LinkStub, useRouter: () => ({ push: env.push }) }));
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }), useAppApiClient: () => ({ getClient: async () => client }) };
});
vi.mock('@/lib/edition', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/edition')>()), isFeatureAvailable: () => env.ai }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => !env.denied.includes(key) }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: env.openPanel }), useObjectPanelUrlSync: () => undefined }));
vi.mock('@/hooks/use-create-intent', () => ({
  useCreateIntent: (onCreate: () => void) => {
    env.createIntent = onCreate;
  },
}));
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('sonner', () => ({ toast: env.toast }));
// WeldStash's own form, tested there.
vi.mock('@/app/weldstash/products/components/product-dialog', () => ({
  ProductDialog: ({ product, onOpenChange }: { product?: { name: string }; onOpenChange: (open: boolean) => void }) => (
    <div role="dialog" aria-label={product ? `form of ${product.name}` : 'empty form'}>
      <button type="button" onClick={() => onOpenChange(false)}>
        close form
      </button>
    </div>
  ),
}));

import { ProductsHelp } from './products-help';

const row: ProductRow = {
  item: { productId: 'prod_1', variantId: null, name: 'Blue bowl', sku: null, imageUrl: null },
  categoryName: 'Kitchen',
  status: 'active',
  price: 10,
  currency: 'EUR',
  margin: null,
  free: 7,
  sold30: 3,
  channels: ['Web', 'bol'],
  help: 'none',
};
const page = (rows: ProductRow[], cursor: string | null = null) => ({ data: rows, pagination: { totalCount: rows.length, hasMore: cursor !== null, cursor } });
let list: () => Promise<unknown>;

function show(props: Partial<Parameters<typeof ProductsHelp>[0]> = {}) {
  const onSearch = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ProductsHelp view="all" search="" onSearch={onSearch} {...props} />
    </QueryClientProvider>,
  );
  return onSearch;
}

const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }));
async function menu(name: string) {
  (await screen.findByRole('button', { name: 'Edit Blue bowl' })).focus();
  await userEvent.keyboard('{Enter}');
  await userEvent.click(await screen.findByRole('menuitem', { name }));
}
/** The help is in the row twice: under the name on a phone, in its own column on a wide screen. */
const pressHelp = async (name: string) => userEvent.click((await screen.findAllByRole('button', { name }))[0]);

beforeEach(() => {
  env.denied = [];
  env.ai = true;
  env.push.mockReset();
  env.openPanel.mockReset();
  env.toast.success.mockReset();
  env.toast.error.mockReset();
  list = async () => page([row]);
  client.get.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/commerce-assistant/products/summary')) return { data: { all: 1, better: 0, draft: 0, help: {} } };
    if (path.startsWith('/commerce-assistant/products')) return list();
    return { data: { id: 'prod_1', name: 'Blue bowl' } };
  });
  client.post.mockReset().mockResolvedValue({ data: { description: 'A deep blue bowl.', shortDescription: '' } });
  client.patch.mockReset().mockResolvedValue({ data: { id: 'prod_1' } });
  client.delete.mockReset().mockResolvedValue(undefined);
});

describe('the list of products', () => {
  it('shows stock and channels, and opens a product when it is pressed', async () => {
    show();
    expect(await screen.findByText('Web, bol')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    await press('Blue bowl');
    expect(env.openPanel).toHaveBeenCalledWith({ type: 'product', id: 'prod_1' });
  });

  it('says it when a product is a draft, not counted or sold nowhere', async () => {
    list = async () => page([{ ...row, status: 'draft', free: null, channels: [], price: null }]);
    show();
    expect(await screen.findByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('Not counted')).toBeInTheDocument();
    expect(screen.getByText('Nowhere yet')).toBeInTheDocument();
  });

  it('asks the server for the view and the words, and loads the next page', async () => {
    list = async () => page([row], 'next_1');
    client.get.mockImplementation(async (path: string) => {
      if (path.includes('cursor=next_1')) return page([{ ...row, item: { ...row.item, productId: 'prod_2', name: 'Red cup' } }]);
      return path.includes('view=') ? list() : { data: { all: 2, better: 0, draft: 0, help: {} } };
    });
    const onSearch = show({ view: 'better', search: 'bowl' });
    await press('Load more');
    expect(await screen.findByText('Red cup')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    const paths = client.get.mock.calls.map(([path]) => String(path)).filter((path) => path.includes('view='));
    expect(paths[0]).toMatch(/view=better/);
    expect(paths[0]).toMatch(/search=bowl/);
    expect(paths.at(-1)).toMatch(/cursor=next_1/);
    fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'cup' } });
    expect(onSearch).toHaveBeenCalledWith('cup');
  });

  it.each([
    [{ view: 'all' as const }, 'No products yet. Add one, or fill them in from a price list.'],
    [{ view: 'better' as const }, 'Your products are fine. Nothing to improve right now.'],
    [{ view: 'draft' as const }, 'No drafts.'],
    [{ search: 'xyz' }, 'No product matches what you typed.'],
  ])('says why the list is empty: %o', async (props, text) => {
    list = async () => page([]);
    show(props);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('offers to try again when it cannot be loaded', async () => {
    list = async () => {
      throw new Error('offline');
    };
    show();
    expect(await screen.findByText('The products could not be loaded.')).toBeInTheDocument();
    list = async () => page([row]);
    await press(/again|retry/i);
    expect(await screen.findByText('Blue bowl')).toBeInTheDocument();
  });

  it('goes to another view and to the categories', async () => {
    show();
    await userEvent.click(await screen.findByRole('radio', { name: /Drafts/ }));
    expect(env.push).toHaveBeenLastCalledWith('/weldcommerce/products?view=draft');
    await userEvent.click(screen.getByRole('radio', { name: /Categories/ }));
    expect(env.push).toHaveBeenLastCalledWith('/weldcommerce/categories');
  });
});

describe('what would help a product', () => {
  it('goes to where an offer is made or a draft is read', async () => {
    list = async () => page([{ ...row, help: 'offer' }]);
    show();
    await pressHelp('An offer would help');
    expect(env.push).toHaveBeenCalledWith('/weldcommerce/discounts');
    expect(env.openPanel).not.toHaveBeenCalled();
  });

  it('opens the lists for a draft that is ready', async () => {
    list = async () => page([{ ...row, help: 'ready_draft' }]);
    show();
    await pressHelp('Draft is ready to read');
    expect(env.push).toHaveBeenCalledWith('/weldcommerce/products/new-from-list');
  });

  it('writes a text, which is saved only after it was read and changed', async () => {
    list = async () => page([{ ...row, help: 'no_text' }]);
    show();
    await pressHelp('Write a text');
    const dialog = await screen.findByRole('dialog', { name: 'A text for Blue bowl' });
    expect(client.post).toHaveBeenCalledWith('/commerce-assistant/products/write', expect.objectContaining({ productId: 'prod_1' }));
    const field = await within(dialog).findByLabelText('Text in the shop');
    expect(field).toHaveValue('A deep blue bowl.');
    expect(client.patch).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'A blue bowl. ' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(client.patch).toHaveBeenCalledWith('/products/prod_1', { description: 'A blue bowl.' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(env.toast.success).toHaveBeenCalledWith('The text is saved.');
  });

  it('cannot save an empty text, and keeps the words when saving fails', async () => {
    client.patch.mockRejectedValueOnce(new Error('Too long.'));
    list = async () => page([{ ...row, help: 'short_text' }]);
    show();
    await pressHelp('Write a longer text');
    const field = await screen.findByLabelText('Text in the shop');
    fireEvent.change(field, { target: { value: ' ' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(field, { target: { value: 'Mine' } });
    await press('Save');
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('Too long.'));
    expect(screen.getByLabelText('Text in the shop')).toHaveValue('Mine');
    await press('Cancel');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says when no text could be written', async () => {
    client.post.mockRejectedValueOnce(new Error('No credits left.'));
    show();
    await menu('Write a text');
    expect(await screen.findByRole('alert')).toHaveTextContent('No credits left.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('is only said, not pressed, without AI', async () => {
    env.ai = false;
    list = async () => page([{ ...row, help: 'no_text' }]);
    show();
    expect((await screen.findAllByText('Write a text')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Write a text' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Add from photo or list' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New product' })).toBeInTheDocument();
  });
});

describe('changing products', () => {
  it('opens the form for a new one, also from a link that asks for it', async () => {
    show();
    await press('New product');
    expect(screen.getByRole('dialog', { name: 'empty form' })).toBeInTheDocument();
    await press('close form');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    env.createIntent?.();
    expect(await screen.findByRole('dialog', { name: 'empty form' })).toBeInTheDocument();
  });

  it('opens the form with the whole product', async () => {
    show();
    await menu('Edit');
    expect(await screen.findByRole('dialog', { name: 'form of Blue bowl' })).toBeInTheDocument();
    expect(client.get).toHaveBeenCalledWith('/products/prod_1');
    await press('close form');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('deletes one only after a yes', async () => {
    show();
    await menu('Delete');
    expect(client.delete).not.toHaveBeenCalled();
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(client.delete).toHaveBeenCalledWith('/products/prod_1'));
    await waitFor(() => expect(env.toast.success).toHaveBeenCalledWith('Deleted.'));
  });

  it('says why one could not be deleted', async () => {
    client.delete.mockRejectedValueOnce(new Error('It is on an open order.'));
    show();
    await menu('Delete');
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(env.toast.error).toHaveBeenCalledWith('It is on an open order.'));
    expect(env.toast.success).not.toHaveBeenCalled();
  });

  it('shows no way to change anything without permission', async () => {
    env.denied = ['products:create', 'products:update', 'products:delete', 'categories:read'];
    list = async () => page([{ ...row, help: 'no_text' }]);
    show();
    await screen.findByText('Blue bowl');
    for (const name of ['New product', 'Edit Blue bowl', 'Write a text']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Categories/ })).not.toBeInTheDocument();
    env.createIntent?.();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
