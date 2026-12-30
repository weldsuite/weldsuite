/** Shipping: the rounds made from the paid orders, starting one, and what was left out and why. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { Round, RoundOrder, StashRounds } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  push: vi.fn(),
  warehouses: [] as Array<{ id: string; name: string }>,
  api: { rounds: vi.fn(), startRound: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: env.push }),
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ stashAssistant: env.api }),
  useAppApiClient: () => ({ getClient: async () => ({ get: async () => ({ data: env.warehouses, pagination: { totalCount: env.warehouses.length, hasMore: false, cursor: null } }) }) }),
}));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));

import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import StashShippingPage from './page';

polyfillRadixSelect();

const order = (id: string, over: Partial<RoundOrder> = {}): RoundOrder => ({
  orderId: id, orderNumber: `WC-${id}`, customerName: 'Lena', city: 'Bonn', items: [{ name: 'Slate mug', quantity: 2 }, { name: 'Tray', quantity: 1 }], carrier: 'DHL', boxName: 'Medium box', ...over,
});
const round = (over: Partial<Round> = {}): Round => ({ id: 'proposed:1', number: 1, status: 'proposed', kind: 'small', orders: [order('1')], stops: 4, minutes: 6, assignedToName: null, ...over });
const base: StashRounds = { warehouse: { id: 'wh_1', name: 'Main' }, rounds: [round()], leftOut: [], toPack: 0, sentToday: 0 };

async function open(over: Partial<StashRounds> = {}) {
  env.api.rounds.mockResolvedValue({ data: { ...base, ...over } });
  renderWithProviders(<StashShippingPage />);
  await screen.findByRole('navigation', { name: 'Sections' });
  return userEvent.setup();
}

beforeEach(() => {
  env.denied = new Set();
  env.warehouses = [];
  [env.push, env.api.rounds, env.api.startRound, toast.error].forEach((mock) => mock.mockReset());
});

describe('the rounds', () => {
  it('start with their orders, and open to be walked', async () => {
    env.api.startRound.mockResolvedValue({ data: { id: 'rnd_1', number: 1, boxes: [], stops: [] } });
    const user = await open({ rounds: [round({ orders: [order('1'), order('2')] }), round({ id: 'proposed:2', number: 2, kind: 'heavy' })] });
    expect(screen.getByRole('heading', { name: '3 orders, 2 rounds' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Start this round' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldstash/rounds/rnd_1'));
    expect(env.api.startRound).toHaveBeenCalledWith({ orderIds: ['1', '2'], warehouseId: 'wh_1' });
    // Only the first one is recommended; the others can be started too.
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
  });

  it('say why one did not start', async () => {
    env.api.startRound.mockRejectedValue(new Error('An order was cancelled'));
    const user = await open();
    await user.click(screen.getByRole('button', { name: 'Start this round' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not start the round', { description: 'An order was cancelled' }));
    expect(env.push).not.toHaveBeenCalled();
  });

  it('show how far they are, and lead on', async () => {
    await open({ rounds: [round({ id: 'rnd_1', status: 'picking', assignedToName: 'Joris' }), round({ id: 'rnd_2', number: 2, status: 'picked' })] });
    expect(screen.getByText('6 minutes, 4 stops. With Joris')).toBeInTheDocument();
    expect(screen.getByText('Being picked')).toBeInTheDocument();
    expect(screen.getByText('Picked')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Open' }).map((link) => link.getAttribute('href'))).toEqual(['/weldstash/rounds/rnd_1', '/weldstash/packing']);
    expect(screen.queryByRole('button', { name: /^Start/ })).not.toBeInTheDocument();
  });

  it('list three orders until more are asked for, with what is unknown', async () => {
    const user = await open({ rounds: [round({ orders: [order('1', { customerName: null, city: null, carrier: null, boxName: null }), order('2'), order('3'), order('4'), order('5')] })] });
    const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toHaveTextContent('WC-1—2 Slate mug, 1 TrayTo choose—');
    expect(rows()[1]).toHaveTextContent('WC-2Lena, Bonn2 Slate mug, 1 TrayDHLMedium box');
    await user.click(screen.getByRole('button', { name: '2 more' }));
    expect(rows()).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: 'Show less' }));
    expect(rows()).toHaveLength(3);
  });

  it('cannot be started by a person who may only look', async () => {
    env.denied = new Set(['picklists:create']);
    await open();
    expect(screen.getByText('small orders')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start this round' })).not.toBeInTheDocument();
  });

  it('are not there without paid orders', async () => {
    await open({ rounds: [], sentToday: 1 });
    expect(screen.getByText('Paid orders turn into rounds here.')).toBeInTheDocument();
    expect(screen.getByText('1 parcel sent today')).toBeInTheDocument();
  });
});

describe('around them', () => {
  it('says why each order was left out', async () => {
    const out = (id: string, over: Partial<StashRounds['leftOut'][number]>): StashRounds['leftOut'][number] => ({
      orderId: id, orderNumber: `WC-${id}`, customerName: null, reason: 'unpaid', itemName: null, expectedOn: null, ...over,
    });
    await open({
      leftOut: [
        out('1', { customerName: 'Lena' }),
        out('2', { reason: 'no_stock', itemName: 'Slate mug', expectedOn: '2027-01-08' }),
        out('3', { reason: 'no_stock', itemName: 'Tray' }),
        out('4', { reason: 'address', expectedOn: '2027-01-08' }),
      ],
    });
    const list = within(screen.getByRole('region', { name: 'What I left out' })).getAllByRole('listitem').map((item) => item.textContent);
    expect(list).toEqual(['WC-1, LenaIs not paid yet.', 'WC-2Waits for Slate mug, expected around January 8.', 'WC-3Not enough stock of Tray.', 'WC-4The address is not complete.']);
  });

  it('leads to what waits to be packed', async () => {
    await open({ toPack: 2 });
    expect(screen.getByRole('link', { name: 'Pack 2 orders' })).toHaveAttribute('href', '/weldstash/packing');
  });

  it('switches to another warehouse', async () => {
    env.warehouses = [{ id: 'wh_1', name: 'Main' }, { id: 'wh_2', name: 'South' }];
    const user = await open();
    const picker = await screen.findByRole('combobox', { name: 'Warehouse' });
    expect(picker).toHaveTextContent('Main');
    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: 'South' }));
    await waitFor(() => expect(env.api.rounds).toHaveBeenLastCalledWith('wh_2'));
  });
});
