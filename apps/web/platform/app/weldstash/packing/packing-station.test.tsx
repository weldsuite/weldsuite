/** The packing station: scanning a box full, closing it, its slip and label, and sending it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { PackingAdvice, PackingQueueItem } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  carriers: true,
  search: '',
  api: { packingQueue: vi.fn(), packing: vi.fn() },
  client: { get: vi.fn(), post: vi.fn(), getRaw: vi.fn() },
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
  useSearchParams: () => new URLSearchParams(env.search),
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ stashAssistant: env.api }),
  useAppApiClient: () => ({ getClient: async () => env.client }),
}));
vi.mock('@/lib/edition', async (original) => ({
  ...(await original<object>()),
  isFeatureAvailable: (feature: string) => feature !== 'stash-shipping' || env.carriers,
}));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));
vi.mock('./packing-list', () => ({ default: () => <p>the older list</p> }));
vi.mock('../shipping/components/create-labels-dialog', () => ({
  CreateLabelsDialog: ({ pickListId, onOpenChange }: { pickListId: string; onOpenChange: (open: boolean) => void }) => (
    <div role="dialog" aria-label={`labels for ${pickListId}`}>
      <button type="button" onClick={() => onOpenChange(false)}>
        close labels
      </button>
    </div>
  ),
}));

import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import StashPackingPage from './page';
import { lineForScan } from './packing-station';

polyfillRadixSelect();

const box = (id: string, name: string, length = 30) => ({ id, name, length, width: 20, height: 10, unit: 'cm' });
const thing = (itemId: string, name: string, quantity: number, fragile = false): PackingAdvice['items'][number] => ({
  itemId, quantity, fragile, item: { productId: itemId, variantId: null, name, sku: `SKU-${itemId}`, imageUrl: null, barcode: `87${itemId}` },
});
const queued = (id: string, over: Partial<PackingQueueItem> = {}): PackingQueueItem => ({
  pickListId: id, orderId: `ord_${id}`, orderNumber: `WC-${id}`, customerName: 'Lena', boxNumber: 2, roundNumber: 5, items: 3, ...over,
});
const advice = (id: string, over: Partial<PackingAdvice> = {}): PackingAdvice => ({
  pickListId: id, orderNumber: `WC-${id}`, customerName: `Customer ${id}`, address: { lines: ['Dorpsstraat 1', '1234 AB Utrecht'], country: 'NL' },
  items: [thing('1', 'Slate mug', 2, true), thing('2', 'Tray', 1)], box: box('b1', 'Medium box'), boxReason: 'fits', otherBoxes: [box('b2', 'Large box', 60)], weight: 1.5, weightUnit: 'kg', ...over,
});

async function open(queue: PackingQueueItem[], over: Partial<PackingAdvice> = {}) {
  env.api.packingQueue.mockResolvedValue({ data: queue });
  env.api.packing.mockImplementation(async (id: string) => ({ data: advice(id, over) }));
  renderWithProviders(<StashPackingPage />);
  await screen.findByRole('heading', { level: 1 });
  return userEvent.setup();
}
type User = ReturnType<typeof userEvent.setup>;
const scan = (user: User, code: string) => user.type(screen.getByRole('textbox', { name: 'Scan the next item to finish' }), `${code}{Enter}`);
async function pack(user: User) {
  for (const code of ['871', '871', 'sku-2']) await scan(user, code);
  await user.click(screen.getByRole('button', { name: 'Close the box' }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Box closed'));
}

beforeEach(() => {
  env.denied = new Set();
  env.carriers = true;
  env.search = '';
  [...Object.values(env.api), ...Object.values(env.client), toast.success, toast.error].forEach((mock) => mock.mockReset());
  env.client.post.mockResolvedValue({ data: { id: '1' } });
});

describe('filling the box', () => {
  it('counts what is scanned, and can only close a full box', async () => {
    const user = await open([queued('1')]);
    expect(screen.getByText('WC-1, Box 2 of round 5. This is the last one.')).toBeInTheDocument();
    expect(screen.getByText('0 of 2 · Breakable, wrap it')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close the box' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Put everything in the box first.');
    await scan(user, '871');
    expect(screen.getByText('1 of 2 · Breakable, wrap it')).toBeInTheDocument();
    await scan(user, 'nope');
    expect(toast.error).toHaveBeenCalledWith('That code is not on this order.');
    await user.click(screen.getByRole('button', { name: 'It is in: Slate mug' }));
    await user.click(screen.getByRole('button', { name: 'It is in: Tray' }));
    expect(screen.getAllByText('In the box')).toHaveLength(2);
    expect(screen.queryByRole('textbox', { name: 'Scan the next item to finish' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close the box' }));
    await waitFor(() => expect(env.client.post).toHaveBeenCalledWith('/pick-lists/1/pack', {}));
    expect(await screen.findByRole('button', { name: 'Mark as shipped' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Box closed');
  });

  it('does not count more than the order asks', () => {
    const items = advice('1').items;
    expect(lineForScan(items, { '1': 1 }, '871')?.itemId).toBe('1');
    expect(lineForScan(items, { '1': 2 }, '871')).toBeUndefined();
  });

  it('stays open when closing failed', async () => {
    env.client.post.mockRejectedValue(new Error('Already packed'));
    const user = await open([queued('1')], { items: [] });
    await user.click(screen.getByRole('button', { name: 'Close the box' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Already packed'));
    expect(screen.getByRole('button', { name: 'Close the box' })).toBeEnabled();
  });

  it('only shows the order to a person who may not pack', async () => {
    env.denied = new Set(['picklists:update']);
    await open([queued('1')]);
    expect(screen.getByText('Slate mug')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close the box' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^It is in/ })).not.toBeInTheDocument();
  });
});

describe('the box and the address', () => {
  it('advises a box, and takes another one', async () => {
    const user = await open([queued('1')]);
    expect(screen.getByRole('heading', { name: 'Take Medium box' })).toBeInTheDocument();
    expect(screen.getByText('30 x 20 x 10 cm')).toBeInTheDocument();
    expect(screen.getByText('Everything fits. 1.5 kg together.')).toBeInTheDocument();
    await user.click(screen.getByRole('combobox', { name: 'Another box' }));
    await user.click(await screen.findByRole('option', { name: 'Large box' }));
    expect(screen.getByRole('heading', { name: 'Take Large box' })).toBeInTheDocument();
    expect(screen.getByText('60 x 20 x 10 cm')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Address' })).toHaveTextContent('Customer 1Dorpsstraat 11234 AB UtrechtNetherlands');
  });

  it('says why there is no box and no address', async () => {
    await open([queued('1', { roundNumber: null })], { box: null, otherBoxes: [], boxReason: 'no_boxes', weight: null, address: null, customerName: null });
    expect(screen.getByRole('heading', { name: 'WC-1' })).toBeInTheDocument();
    expect(screen.getByText('WC-1, Box 2. This is the last one.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Choose a box' })).toBeInTheDocument();
    expect(screen.getByText('No boxes are set up yet.')).toBeInTheDocument();
    expect(screen.getByText('No address on this order.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('leaves the box number out of an order without one', async () => {
    await open([queued('1', { boxNumber: null })], { address: { lines: ['Dorpsstraat 1'], country: null }, customerName: null });
    expect(screen.getByText('WC-1. This is the last one.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Address' }).textContent).toBe('Dorpsstraat 1');
  });

  it('says only how many are left when the order has no number either', async () => {
    await open([queued('1', { boxNumber: null, orderNumber: null })], { orderNumber: null });
    expect(screen.getByText('This is the last one.')).toBeInTheDocument();
  });
});

describe('after the box is closed', () => {
  it('makes the label, then marks it as sent after a yes', async () => {
    const user = await open([queued('1')]);
    await pack(user);
    await user.click(screen.getByRole('button', { name: 'Make the label' }));
    expect(screen.getByRole('dialog', { name: 'labels for 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'close labels' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mark as shipped' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(env.client.post).not.toHaveBeenCalledWith('/pick-lists/1/ship', {});
    await user.click(dialog.getByRole('button', { name: 'Mark as shipped' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Sent'));
    expect(env.client.post).toHaveBeenCalledWith('/pick-lists/1/ship', {});
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('status')).toHaveTextContent('Sent');
    expect(screen.queryByRole('button', { name: 'Make the label' })).not.toBeInTheDocument();
  });

  it('says why it was not marked as sent', async () => {
    const user = await open([queued('1')]);
    await pack(user);
    env.client.post.mockRejectedValue(new Error('No stock left'));
    await user.click(screen.getByRole('button', { name: 'Mark as shipped' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Mark as shipped' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No stock left'));
    expect(screen.getByText('Box closed')).toBeInTheDocument();
  });

  it('makes no labels where there are no carriers', async () => {
    env.carriers = false;
    const user = await open([queued('1')]);
    await pack(user);
    expect(await screen.findByRole('button', { name: 'Mark as shipped' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make the label' })).not.toBeInTheDocument();
  });

  it('keeps the closed box up until the next order is asked for', async () => {
    const user = await open([queued('1'), queued('2')]);
    env.api.packingQueue.mockResolvedValue({ data: [queued('2')] });
    await pack(user);
    expect(screen.getByRole('heading', { level: 1, name: 'Customer 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1 more order after this one.' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Customer 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close the box' })).toBeDisabled();
  });

  it('opens the packing slip in a tab, or says why not', async () => {
    const createUrl = vi.fn(() => 'blob:slip');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }));
    const openTab = vi.spyOn(window, 'open').mockReturnValue(null);
    env.client.getRaw.mockResolvedValueOnce(new Response('<p>slip</p>')).mockRejectedValueOnce(new Error('No slip'));
    const user = await open([queued('1')]);
    await user.click(screen.getByRole('button', { name: 'Print the packing slip' }));
    await waitFor(() => expect(openTab).toHaveBeenCalledWith('blob:slip', '_blank'));
    expect(env.client.getRaw).toHaveBeenCalledWith('/pick-lists/1/packing-slip');
    await user.click(screen.getByRole('button', { name: 'Print the packing slip' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No slip'));
    openTab.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe('the queue', () => {
  it('goes to the order that is pressed', async () => {
    const user = await open([queued('1'), queued('2', { orderNumber: null, customerName: 'Joris', items: 1 })]);
    const queue = within(screen.getByRole('navigation', { name: 'Waiting orders' }));
    expect(queue.getByRole('button', { name: /WC-1/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText(/1 more order after this one\.$/, { selector: 'p' })).toBeInTheDocument();
    await user.click(queue.getByRole('button', { name: /Joris\s*1 piece/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Customer 2' })).toBeInTheDocument();
  });

  it('says when nothing waits, and leads to the list', async () => {
    env.api.packingQueue.mockResolvedValue({ data: [] });
    renderWithProviders(<StashPackingPage />);
    expect(await screen.findByText('Picked orders wait here.')).toBeInTheDocument();
    screen.getAllByRole('link', { name: 'All packing lists' }).forEach((link) => expect(link).toHaveAttribute('href', '/weldstash/packing?view=list'));
  });

  it('tries again when an order did not load', async () => {
    env.api.packingQueue.mockResolvedValue({ data: [queued('1')] });
    env.api.packing.mockRejectedValueOnce(new Error('down')).mockResolvedValue({ data: advice('1') });
    renderWithProviders(<StashPackingPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Customer 1' })).toBeInTheDocument();
  });

  it('shows the older list on its own address, with a way back', () => {
    env.search = 'view=list';
    renderWithProviders(<StashPackingPage />);
    expect(screen.getByText('the older list')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Packing station' })).toHaveAttribute('href', '/weldstash/packing');
    expect(env.api.packingQueue).not.toHaveBeenCalled();
  });
});
