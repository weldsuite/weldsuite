import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { OrderNowRow } from '@weldsuite/app-api-client/schemas/commerce-assistant';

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
  search: '',
  allowed: true,
  ai: true,
  replace: vi.fn(),
  push: vi.fn(),
  openPanel: vi.fn(),
  createIntent: null as (() => void) | null,
}));

vi.mock('@/lib/i18n/provider', async () => (await import('../test/setup')).i18nMock());
vi.mock('@/lib/router', async () => ({
  Link: (await import('../test/setup')).LinkStub,
  useRouter: () => ({ replace: env.replace, push: env.push }),
  useSearchParams: () => new URLSearchParams(env.search),
}));
vi.mock('@/lib/api/use-app-api', async () => {
  const { createCommerceAssistantApi } = await import('@weldsuite/app-api-client/domains/commerce-assistant');
  return { useAppApi: () => ({ commerceAssistant: createCommerceAssistantApi(client) }) };
});
vi.mock('@/lib/edition', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/edition')>()), isFeatureAvailable: () => env.ai }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => env.allowed }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: env.openPanel }), useObjectPanelUrlSync: () => undefined }));
vi.mock('@/hooks/use-create-intent', () => ({
  useCreateIntent: (onCreate: () => void) => {
    env.createIntent = onCreate;
  },
}));
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('./components/orders-table-page', () => ({ default: () => <p>the full table</p> }));

import CommerceOrdersPage from './page';

const row: OrderNowRow = {
  id: 'ord_1',
  orderNumber: '1001',
  customerName: 'Acme',
  city: 'Utrecht',
  business: true,
  channelName: null,
  source: 'manual',
  total: 50,
  currency: 'EUR',
  createdAt: '2026-12-01T10:00:00Z',
  now: { code: 'ready_to_pick' },
  waits: false,
};
const page = (rows: OrderNowRow[], cursor: string | null = null) => ({ data: rows, pagination: { totalCount: rows.length, hasMore: cursor !== null, cursor } });
let list: (path: string) => Promise<unknown>;

function show() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CommerceOrdersPage />
    </QueryClientProvider>,
  );
}
const asked = () => client.get.mock.calls.map(([path]) => String(path)).filter((path) => path.includes('view='));

beforeEach(() => {
  env.search = '';
  env.allowed = true;
  env.ai = true;
  env.replace.mockReset();
  env.push.mockReset();
  env.openPanel.mockReset();
  list = async () => page([row]);
  client.get.mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith('/orders/counts')) return { data: { open: 4, waiting: 1 } };
    if (path.endsWith('/questions')) return { data: [] };
    return list(path);
  });
});

describe('the simple list of orders', () => {
  it('shows who it is from and opens an order when it is pressed', async () => {
    list = async () => page([row, { ...row, id: 'ord_2', orderNumber: '1002', customerName: null, business: false, city: null, source: null }]);
    show();
    expect(await screen.findByText('Business, Utrecht')).toBeInTheDocument();
    expect(screen.getByText('manual')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '1001 Acme' }));
    expect(env.openPanel).toHaveBeenCalledWith({ type: 'order', id: 'ord_1' });
    expect(screen.getByRole('button', { name: '1002' })).toBeInTheDocument();
  });

  it('says why one waits, and links to the parcel of one that was sent', async () => {
    list = async () =>
      page([
        { ...row, now: { code: 'waits_approval' }, waits: true },
        { ...row, id: 'ord_2', orderNumber: '1002', now: { code: 'shipped', carrier: 'DHL', trackingUrl: 'https://dhl.example/t/1', at: null } },
      ]);
    show();
    expect((await screen.findAllByText('Waits for you: it needs your yes')).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('link', { name: 'Follow the parcel of order 1002' })[0]).toHaveAttribute('href', 'https://dhl.example/t/1');
  });

  it('keeps the view and the words in the URL', async () => {
    env.search = 'view=waiting&search=acme';
    show();
    await screen.findByText('1001');
    expect(asked()[0]).toMatch(/view=waiting/);
    expect(asked()[0]).toMatch(/search=acme/);
    await userEvent.click(screen.getByRole('radio', { name: 'Done' }));
    expect(env.replace).toHaveBeenLastCalledWith('/weldcommerce/orders?view=done&search=acme');
    // Open is what the page shows without a view.
    await userEvent.click(screen.getByRole('radio', { name: /^Open/ }));
    expect(env.replace).toHaveBeenLastCalledWith('/weldcommerce/orders?search=acme');
    fireEvent.change(screen.getByLabelText('Search orders'), { target: { value: '' } });
    expect(env.replace).toHaveBeenLastCalledWith('/weldcommerce/orders?view=waiting');
  });

  it('counts what is open and what waits', async () => {
    show();
    expect(await screen.findByRole('radio', { name: 'Open 4' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Waits for you 1' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Done' })).toBeInTheDocument();
  });

  it('shows the full table for a link that carries one of its filters', () => {
    env.search = 'paymentStatus=paid';
    show();
    expect(screen.getByText('the full table')).toBeInTheDocument();
    expect(client.get).not.toHaveBeenCalled();
  });

  it('loads the next page', async () => {
    list = async (path) => (path.includes('cursor=next_1') ? page([{ ...row, id: 'ord_2', orderNumber: '1002' }]) : page([row], 'next_1'));
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByText('1002')).toBeInTheDocument();
    expect(screen.getByText('1001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it.each([
    ['', 'No orders yet. Orders from your shop and your channels appear here.'],
    ['view=waiting', 'No order waits for you.'],
    ['view=done', 'No order is finished yet.'],
    ['search=xyz', 'No order matches what you typed.'],
  ])('says why the list is empty (%s)', async (search, text) => {
    env.search = search;
    list = async () => page([]);
    show();
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('offers to try again when it cannot be loaded', async () => {
    list = async () => {
      throw new Error('offline');
    };
    show();
    expect(await screen.findByText('The orders could not be loaded.')).toBeInTheDocument();
    list = async () => page([row]);
    await userEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(await screen.findByText('1001')).toBeInTheDocument();
  });

  it('offers new orders to who may make them, and reading one only with AI', async () => {
    env.ai = false;
    show();
    expect(await screen.findByRole('link', { name: 'New order' })).toHaveAttribute('href', '/weldcommerce/orders/new');
    expect(screen.queryByRole('link', { name: 'Paste an order or email' })).not.toBeInTheDocument();
    env.createIntent?.();
    expect(env.push).toHaveBeenCalledWith('/weldcommerce/orders/new');
  });

  it('offers no new order without permission', async () => {
    env.allowed = false;
    show();
    await screen.findByText('1001');
    expect(screen.queryByRole('link', { name: 'New order' })).not.toBeInTheDocument();
    env.createIntent?.();
    expect(env.push).not.toHaveBeenCalled();
  });
});
