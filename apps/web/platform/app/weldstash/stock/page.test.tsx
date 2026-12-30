/** Stock: the list that needs a person, one product looked ahead, and the older list per bin. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { StockAhead, StockRow } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  permissionsLoading: false,
  search: '',
  wide: true,
  replace: vi.fn(),
  api: { stock: vi.fn(), stockAhead: vi.fn() },
  client: { get: vi.fn() },
}));

vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: env.permissionsLoading }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useSearchParams: () => new URLSearchParams(env.search),
  useRouter: () => ({ replace: env.replace }),
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ stashAssistant: env.api }),
  useAppApiClient: () => ({ getClient: async () => env.client }),
}));
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: (value: string) => value }));
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: () => env.wide }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), useObjectPanelUrlSync: () => undefined }));
vi.mock('@/components/panel-entity-list', () => import('@/components/panel-entity-list-test-mock'));
// The plot needs a measured container; what it is given is what matters here.
vi.mock('@weldsuite/ui/components/comparison-chart', () => ({
  ComparisonChart: ({ points, label, compareLabel, formatPeriod, formatTick }: { points: Array<{ month: string; value: number; compareValue: number }>; label: string; compareLabel: string; formatPeriod: (day: string) => string; formatTick: (day: string) => string }) => (
    <ul aria-label="chart">
      {points.map((point) => (
        <li key={point.month}>{`${formatPeriod(point.month)} (${formatTick(point.month)}): ${label} ${point.value}, ${compareLabel} ${point.compareValue}`}</li>
      ))}
    </ul>
  ),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import StockPage from './page';

const mug = { productId: 'p1', variantId: null, name: 'Slate mug', sku: 'MUG-1', imageUrl: null };
const bowl = { productId: 'p2', variantId: 'v1', name: 'Blue bowl', sku: null, imageUrl: null };

function row(over: Partial<StockRow> = {}): StockRow {
  return { item: mug, locationCodes: ['A-02-1'], free: 12, daysLeft: 20, state: 'fine', quantity: null, date: null, ...over };
}

function ahead(over: Partial<StockAhead> = {}): StockAhead {
  return {
    ...row(), onShelf: 14, forOrders: 2, onItsWay: 0, perDay: 1.5, ahead: [], arrivals: [], runsOutOn: null, runsOutWithout: null, history: [], ...over,
  };
}

function list(rows: StockRow[], pagination: { totalCount?: number; hasMore?: boolean; cursor?: string | null } = {}) {
  return { data: rows, pagination: { totalCount: rows.length, hasMore: false, cursor: null, ...pagination } };
}

beforeEach(() => {
  env.denied = new Set();
  env.permissionsLoading = false;
  env.search = '';
  env.wide = true;
  env.replace.mockReset();
  env.api.stock.mockReset().mockResolvedValue(list([row()]));
  env.api.stockAhead.mockReset().mockResolvedValue({ data: ahead() });
  env.client.get.mockReset().mockResolvedValue({ data: [], pagination: { totalCount: 0, hasMore: false, cursor: null } });
});

describe('the stock list', () => {
  it('says per product what is being done about it', async () => {
    const item = (name: string) => ({ ...mug, productId: name, name });
    env.wide = false;
    env.api.stock.mockResolvedValue(
      list([
        row({ item: item('sold'), state: 'sold_out', free: 0, daysLeft: 0, locationCodes: [] }),
        row({ item: item('order'), state: 'order_now', quantity: 48 }),
        row({ item: item('order-any'), state: 'order_now' }),
        row({ item: item('coming'), state: 'on_its_way', quantity: 24, date: '2027-01-08' }),
        row({ item: item('coming-some'), state: 'on_its_way', quantity: 24 }),
        row({ item: item('expiring'), state: 'expires', quantity: 6, date: '2027-02-01' }),
        row({ item: item('expiring-some'), state: 'expires' }),
        row({ item: item('still'), state: 'standing_still', daysLeft: null }),
      ]),
    );
    renderWithProviders(<StockPage />);
    await screen.findByRole('table');
    const doing = screen.getAllByRole('row').slice(1).map((line) => within(line).getAllByRole('cell').at(-1)?.textContent);
    expect(doing).toEqual(['Sold out', '48 to order', 'Needs an order', '24 arrive on January 8', 'On its way', '6 expire on February 1', 'Watching it', 'Not moving']);
    expect(screen.getByRole('row', { name: /^sold/ })).toHaveTextContent('No bin');
    // No forecast is a dash, not a zero.
    expect(within(screen.getByRole('row', { name: /^still/ })).getByRole('cell', { name: '—' })).toBeInTheDocument();
    expect(env.api.stock).toHaveBeenCalledWith({ view: 'needs', limit: 50, cursor: undefined });
  });

  it('opens the first product beside the list on a wide screen, and another on a press', async () => {
    env.api.stock.mockResolvedValue(list([row(), row({ item: bowl })]));
    renderWithProviders(<StockPage />);
    const panel = await screen.findByRole('complementary', { name: 'Look ahead' });
    expect(within(panel).getByRole('heading', { name: 'Slate mug' })).toBeInTheDocument();
    expect(env.api.stockAhead).toHaveBeenCalledWith('p1', null);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Blue bowl' }));
    expect(within(screen.getByRole('complementary', { name: 'Look ahead' })).getByRole('heading', { name: 'Blue bowl' })).toBeInTheDocument();
    expect(env.api.stockAhead).toHaveBeenLastCalledWith('p2', 'v1');
    expect(screen.getByRole('button', { name: 'Blue bowl' })).toHaveAttribute('aria-current', 'true');
  });

  it('opens a product over the list on a narrow screen, and closes it', async () => {
    env.wide = false;
    const user = userEvent.setup();
    renderWithProviders(<StockPage />);
    const name = await screen.findByRole('button', { name: 'Slate mug' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(name);
    expect(await screen.findByRole('dialog', { name: 'Look ahead' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('searches, and shows the whole list again when the search closes', async () => {
    const user = userEvent.setup();
    env.api.stock.mockImplementation(async (params: { search?: string }) => (params.search ? list([]) : list([row()])));
    renderWithProviders(<StockPage />);
    await screen.findByRole('button', { name: 'Slate mug' });
    await user.click(screen.getByRole('button', { name: 'Search stock' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search stock' }), 'x');
    expect(await screen.findByText('Nothing matches your search')).toBeInTheDocument();
    expect(env.api.stock).toHaveBeenLastCalledWith({ view: 'needs', limit: 50, search: 'x', cursor: undefined });
    await user.click(screen.getByRole('button', { name: 'Search stock' }));
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Slate mug' })).toBeInTheDocument();
  });

  it('opens with the search of the address', async () => {
    env.search = 'search=mug';
    renderWithProviders(<StockPage />);
    expect(await screen.findByRole('searchbox', { name: 'Search stock' })).toHaveValue('mug');
    expect(env.api.stock).toHaveBeenCalledWith(expect.objectContaining({ search: 'mug' }));
  });

  it('counts everything and loads the next page', async () => {
    env.search = 'view=all';
    env.api.stock.mockResolvedValueOnce(list([row()], { totalCount: 2, hasMore: true, cursor: 'c1' })).mockResolvedValueOnce(list([row({ item: bowl })]));
    renderWithProviders(<StockPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByRole('button', { name: 'Blue bowl' })).toBeInTheDocument();
    expect(env.api.stock).toHaveBeenLastCalledWith({ view: 'all', limit: 50, cursor: 'c1' });
    expect(screen.getByRole('navigation', { name: 'Sections' })).toHaveTextContent('All2');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('leads to everything when nothing needs a person', async () => {
    env.api.stock.mockResolvedValue(list([]));
    renderWithProviders(<StockPage />);
    expect(await screen.findByText('Nothing needs you')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Show everything' })).toHaveAttribute('href', '/weldstash/stock?view=all');
  });

  it('says how stock gets here when there is none at all', async () => {
    env.search = 'view=all';
    env.api.stock.mockResolvedValue(list([]));
    renderWithProviders(<StockPage />);
    expect(await screen.findByText('Receive a delivery or adjust stock, and it shows up here.')).toBeInTheDocument();
  });

  it('tries again after a failed load', async () => {
    env.api.stock.mockRejectedValueOnce(new Error('down'));
    renderWithProviders(<StockPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Slate mug' })).toBeInTheDocument();
  });

  it('is closed without the permission, and offers no new product without that one', async () => {
    env.denied = new Set(['inventory:read', 'products:create']);
    renderWithProviders(<StockPage />);
    expect(await screen.findByText('You cannot see this')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'New product' })).not.toBeInTheDocument();
  });
});

describe('looking ahead', () => {
  const panel = () => screen.findByRole('complementary', { name: 'Look ahead' });

  it('says when it runs out, what arrives and what happened', async () => {
    env.api.stockAhead.mockResolvedValue({
      data: ahead({
        onItsWay: 24,
        runsOutOn: '2027-01-20',
        runsOutWithout: '2027-01-05',
        ahead: [{ date: '2027-01-01', expected: 14, without: 12 }],
        arrivals: [
          { date: '2027-01-08', quantity: 24, kind: 'ordered', purchaseOrderId: 'po_1', supplierName: 'Atelier Noord' },
          { date: '2027-01-15', quantity: 6, kind: 'suggested', purchaseOrderId: null, supplierName: null },
        ],
        history: [
          { id: 'h1', at: '2026-12-20', kind: 'received', quantity: 40, note: 'Two were broken', userName: 'Joris', reference: 'PO-6' },
          { id: 'h2', at: '2026-12-22', kind: 'adjusted', quantity: -3, note: null, userName: null, reference: null },
        ],
      }),
    });
    renderWithProviders(<StockPage />);
    const view = within(await panel());
    expect(await view.findByRole('heading', { name: 'It runs out on January 20' })).toBeInTheDocument();
    expect(view.getByText('MUG-1, stands in A-02-1')).toBeInTheDocument();
    expect(view.getByText('You sell 1.5 a day. Without an order it stops on January 5.')).toBeInTheDocument();
    expect(view.getByLabelText('chart')).toHaveTextContent('January 1 (Jan 1): Expected 14, Without the order 12');
    expect(view.getByText('24 arrive on January 8 · Atelier Noord')).toBeInTheDocument();
    expect(view.getByText('6 arrive on January 15')).toBeInTheDocument();
    expect(view.getByRole('region', { name: 'What happened' })).toHaveTextContent('December 2040 received · PO-6 by JorisTwo were brokenDecember 22Adjusted by -3');
    expect(view.getByRole('link', { name: 'Go to the order' })).toHaveAttribute('href', '/weldstash/purchase-orders/po_1');
    expect(view.getByRole('link', { name: 'Adjust stock' })).toHaveAttribute('href', '/weldstash/stock?view=bins&search=MUG-1');
  });

  it('is reassuring when an order on its way covers it', async () => {
    env.api.stockAhead.mockResolvedValue({
      data: ahead({ runsOutWithout: '2027-01-05', arrivals: [{ date: '2027-01-03', quantity: 24, kind: 'suggested', purchaseOrderId: null, supplierName: null }] }),
    });
    renderWithProviders(<StockPage />);
    const view = within(await panel());
    expect(await view.findByRole('heading', { name: 'With what is on its way you do not run out' })).toBeInTheDocument();
    expect(view.getByRole('link', { name: 'Go to buying' })).toHaveAttribute('href', '/weldstash/buying');
  });

  it('shows a product without a bin or movements, with only the actions the person has', async () => {
    env.denied = new Set(['purchase_orders:read', 'inventory:update', 'products:read']);
    env.api.stock.mockResolvedValue(list([row({ item: bowl, locationCodes: [] })]));
    renderWithProviders(<StockPage />);
    const view = within(await panel());
    expect(await view.findByRole('heading', { name: 'No end in sight' })).toBeInTheDocument();
    expect(view.getByText('No bin')).toBeInTheDocument();
    expect(view.getByText('Nothing moved yet.')).toBeInTheDocument();
    expect(view.queryAllByRole('link')).toEqual([]);
  });

  it('leaves the comma out for a bin without an article number', async () => {
    env.api.stock.mockResolvedValue(list([row({ item: bowl, locationCodes: ['A-01', 'A-02'] })]));
    renderWithProviders(<StockPage />);
    expect(await within(await panel()).findByText('stands in A-01, A-02')).toBeInTheDocument();
  });

  it('tries again when one product did not load', async () => {
    env.api.stockAhead.mockRejectedValueOnce(new Error('down'));
    renderWithProviders(<StockPage />);
    await userEvent.setup().click(await within(await panel()).findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'No end in sight' })).toBeInTheDocument();
  });
});

describe('stock per location', () => {
  const stockCalls = () => env.client.get.mock.calls.map(([path]) => String(path)).filter((path) => path.startsWith('/inventory'));
  const bin = { id: 's1', productId: 'p1', productName: 'Slate mug', productSku: 'MUG-1', warehouseId: 'wh_1', warehouseName: 'Main', quantityOnHand: 14, quantityAllocated: 2, quantityAvailable: 12 };
  const answer = (rows: object[], hasMore = false) => async (path: string) =>
    path.startsWith('/inventory')
      ? { data: rows, pagination: { totalCount: rows.length, hasMore, cursor: hasMore ? 'c1' : null } }
      : { data: [], pagination: { totalCount: 0, hasMore: false, cursor: null } };

  it('lists the bins and keeps the search in the address', async () => {
    env.search = 'view=bins';
    env.client.get.mockImplementation(answer([bin]));
    renderWithProviders(<StockPage />);
    expect(await screen.findByTestId('row-s1')).toHaveTextContent('Slate mug');
    expect(stockCalls()).toEqual(['/inventory?limit=50']);
    await userEvent.setup().type(screen.getByRole('textbox', { name: 'search' }), 'm');
    expect(env.replace).toHaveBeenCalledWith('/weldstash/stock?view=bins&search=m');
  });

  it('drops the search from the address when it is emptied', async () => {
    env.search = 'view=bins&search=m';
    env.client.get.mockImplementation(answer([bin]));
    renderWithProviders(<StockPage />);
    await screen.findByTestId('row-s1');
    expect(stockCalls()[0]).toContain('search=m');
    await userEvent.setup().clear(screen.getByRole('textbox', { name: 'search' }));
    expect(env.replace).toHaveBeenCalledWith('/weldstash/stock?view=bins');
  });

  it('opens from a warehouse, with low stock only, and lets go of that filter', async () => {
    env.search = 'warehouseId=wh_1&lowStockOnly=true';
    env.client.get.mockImplementation(answer([bin]));
    renderWithProviders(<StockPage />);
    await screen.findByTestId('row-s1');
    expect(stockCalls()[0]).toMatch(/warehouseId=wh_1/);
    expect(stockCalls()[0]).toMatch(/lowStockOnly=true/);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Low stock only: Show all stock' }));
    expect(env.replace).toHaveBeenCalledWith('/weldstash/stock?warehouseId=wh_1');
  });

  it('clears the last filter to the plain address', async () => {
    env.search = 'lowStockOnly=true';
    env.client.get.mockImplementation(answer([bin]));
    renderWithProviders(<StockPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Low stock only: Show all stock' }));
    expect(env.replace).toHaveBeenCalledWith('/weldstash/stock');
  });

  it('says why it did not load, and tries again', async () => {
    env.search = 'view=bins';
    env.client.get.mockImplementation(async () => {
      throw new Error('Stock is not reachable');
    });
    renderWithProviders(<StockPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Stock is not reachable');
    env.client.get.mockImplementation(answer([bin]));
    await userEvent.setup().click(screen.getByRole('button', { name: 'retry' }));
    expect(await screen.findByTestId('row-s1')).toBeInTheDocument();
  });
});
