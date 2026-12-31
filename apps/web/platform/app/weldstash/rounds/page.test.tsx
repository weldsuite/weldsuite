/** Walking a round: what is written down per scan or press, what falls short, and how it ends. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RoundWalk } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  push: vi.fn(),
  api: { round: vi.fn(), finishRound: vi.fn(), cancelRound: vi.fn() },
  client: { post: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (permission: string) => !env.denied.has(permission), isLoading: false }),
}));
vi.mock('@/lib/router', () => ({ useParams: () => ({ roundId: 'rnd_1' }), useRouter: () => ({ push: env.push }) }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ stashAssistant: env.api }),
  useAppApiClient: () => ({ getClient: async () => env.client }),
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import StashRoundPage, { shareOverBoxes } from './page';

type Stop = RoundWalk['stops'][number];
const line = (box: number, quantity: number): Stop['lines'][number] => ({ box, pickListId: `pl_${box}`, itemId: `it_${box}`, quantity, picked: 0, short: 0, done: false });
const stop = (id: string, name: string, over: Partial<Stop> = {}): Stop => ({
  id, locationCode: 'A-02-1', item: { productId: id, variantId: null, name, sku: `SKU-${id}`, imageUrl: null, barcode: `87${id}` }, lotNumber: null, expiresOn: null, quantity: 5, done: false,
  lines: [line(1, 3), line(2, 2)], ...over,
});

async function open(...stops: Stop[]) {
  env.api.round.mockResolvedValue({
    data: {
      id: 'rnd_1', number: 7, stops,
      boxes: [
        { number: 1, pickListId: 'pl_1', orderId: 'o1', orderNumber: 'WC-1', customerName: 'Lena' },
        { number: 2, pickListId: 'pl_2', orderId: 'o2', orderNumber: 'WC-2', customerName: null },
      ],
    } satisfies RoundWalk,
  });
  renderWithProviders(<StashRoundPage />);
  await screen.findByRole('heading', { name: 'Round 7' });
  return userEvent.setup();
}
const scan = (user: ReturnType<typeof userEvent.setup>, code: string) => user.type(screen.getByRole('textbox', { name: 'Scan the bin or a product' }), `${code}{Enter}`);

beforeEach(() => {
  env.denied = new Set();
  [env.push, ...Object.values(env.api), env.client.post, toast.success, toast.error].forEach((mock) => mock.mockReset());
  env.client.post.mockResolvedValue({ data: {} });
});

describe('shareOverBoxes', () => {
  it('fills the first box first', () => {
    expect(shareOverBoxes([line(1, 3), line(2, 2)], 4).map(({ quantity, short }) => [quantity, short])).toEqual([[3, false], [1, true]]);
  });

  it('leaves out a box that was written down already, and counts what it has', () => {
    const picked = { ...line(1, 3), picked: 3, done: true };
    const skipped = { ...line(2, 2), done: true };
    expect(shareOverBoxes([picked, skipped, line(3, 2)], 5).map(({ line: at, quantity, short }) => [at.box, quantity, short])).toEqual([[3, 2, false]]);
    expect(shareOverBoxes([picked, line(2, 2)], 2).map(({ quantity, short }) => [quantity, short])).toEqual([[0, true]]);
  });
});

describe('a stop', () => {
  it('says where to go, what to take and which box it goes in', async () => {
    await open(stop('1', 'Oat milk', { lotNumber: 'L7', expiresOn: '2027-01-15' }), stop('2', 'Tray'));
    expect(screen.getByRole('status')).toHaveTextContent('Stop 1 of 2');
    expect(screen.getByText('A-02-1')).toBeInTheDocument();
    expect(screen.getByText('Take 5')).toBeInTheDocument();
    expect(screen.getByText('Lot L7')).toBeInTheDocument();
    expect(screen.getByText('Expires January 15')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Put them in' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Box 13Lena', 'Box 22WC-2']);
  });

  it('writes a scan down for every box, and goes on to the next stop', async () => {
    const user = await open(stop('1', 'Oat milk'), stop('2', 'Tray'));
    env.api.round.mockResolvedValue({ data: { id: 'rnd_1', number: 7, boxes: [], stops: [stop('1', 'Oat milk', { done: true }), stop('2', 'Tray')] } });
    await scan(user, '871');
    expect(await screen.findByText('Tray')).toBeInTheDocument();
    expect(env.client.post.mock.calls).toEqual([
      ['/pick-lists/pl_1/items/it_1/pick', { quantity: 3, productBarcode: '871', locationBarcode: 'A-02-1' }],
      ['/pick-lists/pl_2/items/it_2/pick', { quantity: 2, productBarcode: '871', locationBarcode: 'A-02-1' }],
    ]);
    expect(screen.queryByRole('button', { name: 'Stop this round' })).not.toBeInTheDocument();
  });

  it('goes on with the box that failed when it is tried again', async () => {
    const user = await open(stop('1', 'Oat milk'));
    env.client.post.mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(new Error('No connection'));
    env.api.round.mockResolvedValue({ data: { id: 'rnd_1', number: 7, boxes: [], stops: [stop('1', 'Oat milk', { lines: [{ ...line(1, 3), picked: 3, done: true }, line(2, 2)] })] } });
    await scan(user, '871');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'I took them' })).toBeEnabled());
    env.client.post.mockClear();
    await user.click(screen.getByRole('button', { name: 'I took them' }));
    await waitFor(() => expect(env.client.post).toHaveBeenCalled());
    expect(env.client.post.mock.calls).toEqual([['/pick-lists/pl_2/items/it_2/pick', { quantity: 2, productBarcode: '871', locationBarcode: 'A-02-1' }]]);
  });

  it('confirms the bin, and refuses another product', async () => {
    const user = await open(stop('1', 'Oat milk'));
    await scan(user, 'a-02-1');
    expect(toast.success).toHaveBeenCalledWith('A-02-1');
    await scan(user, '999');
    expect(toast.error).toHaveBeenCalledWith('That is not this product or this bin.');
    expect(env.client.post).not.toHaveBeenCalled();
  });

  it('takes it on a press where nothing can be scanned', async () => {
    const user = await open(stop('1', 'Oat milk', { locationCode: null, item: { ...stop('1', 'Oat milk').item, barcode: null }, lines: [line(1, 5)] }));
    expect(screen.getByText('No bin')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I took them' }));
    await waitFor(() => expect(env.client.post).toHaveBeenCalledWith('/pick-lists/pl_1/items/it_1/pick', { quantity: 5, productBarcode: 'SKU-1' }));
  });

  it('writes down what falls short', async () => {
    const user = await open(stop('1', 'Oat milk'));
    const notEnough = screen.getByRole('button', { name: 'Not enough' });
    await user.click(notEnough);
    await user.type(screen.getByRole('spinbutton', { name: 'How many could you take?' }), '4');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(env.client.post).toHaveBeenCalledTimes(2));
    expect(env.client.post.mock.calls.map(([, input]) => input)).toEqual([
      expect.objectContaining({ quantity: 3 }),
      expect.objectContaining({ quantity: 1, short: true }),
    ]);
    await waitFor(() => expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument());
  });

  it('puts the question about a shortage away again', async () => {
    const user = await open(stop('1', 'Oat milk'));
    await user.click(screen.getByRole('button', { name: 'Not enough' }));
    await user.click(screen.getByRole('button', { name: 'Not enough' }));
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
  });

  it('says why a pick was not saved, and stays there', async () => {
    env.client.post.mockRejectedValue(new Error('Bin is locked'));
    const user = await open(stop('1', 'Oat milk'));
    await user.click(screen.getByRole('button', { name: 'I took them' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not save this pick', { description: 'Bin is locked' }));
    expect(screen.getByText('Oat milk')).toBeInTheDocument();
    expect(env.client.post).toHaveBeenCalledTimes(1);
  });

  it('only shows the walk to a person who may not pick', async () => {
    env.denied = new Set(['picklists:update']);
    await open(stop('1', 'Oat milk'));
    expect(screen.queryByRole('button', { name: 'I took them' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop this round' })).not.toBeInTheDocument();
  });
});

describe('the round', () => {
  it('can be looked through, back and forth', async () => {
    const user = await open(stop('1', 'Oat milk', { done: true }), stop('2', 'Tray'));
    expect(screen.getByText('Tray')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous stop' }));
    expect(screen.getByText('Oat milk')).toBeInTheDocument();
    expect(screen.getByText('Taken')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous stop' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next stop' }));
    expect(screen.getByText('Tray')).toBeInTheDocument();
  });

  it('is finished at the packing table', async () => {
    env.api.finishRound.mockRejectedValueOnce(new Error('A line is open')).mockResolvedValue({ data: {} });
    const user = await open(stop('1', 'Oat milk', { done: true }));
    expect(screen.getByText('Put the boxes on the packing table.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finish the round' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not finish the round', { description: 'A line is open' }));
    expect(env.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Finish the round' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldstash/packing'));
    expect(env.api.finishRound).toHaveBeenLastCalledWith('rnd_1');
  });

  it('can be stopped before anything was taken, after a yes', async () => {
    env.api.cancelRound.mockRejectedValueOnce(new Error('Already picked')).mockResolvedValue({ data: {} });
    const user = await open(stop('1', 'Oat milk'));
    await user.click(screen.getByRole('button', { name: 'Stop this round' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(env.api.cancelRound).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Stop this round' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('That did not work', { description: 'Already picked' }));
    await user.click(dialog.getByRole('button', { name: 'Stop this round' }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldstash/shipping'));
  });
});
