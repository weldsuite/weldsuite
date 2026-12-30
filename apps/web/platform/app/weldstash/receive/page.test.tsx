/** Receiving: the slip that is read, the lines that are counted by hand, and what is sent when they are received. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { ReadSlip } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({
  denied: new Set<string>(),
  permissionsLoading: false,
  ai: true,
  search: '',
  readSlip: vi.fn(),
  orders: { get: vi.fn(), listLines: vi.fn(), receive: vi.fn() },
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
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
}));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApi: () => ({ stashAssistant: { readSlip: env.readSlip }, purchaseOrders: env.orders }),
  useAppApiClient: () => ({ getClient: vi.fn() }),
}));
vi.mock('@/lib/edition', async (original) => ({
  ...(await original<object>()),
  isFeatureAvailable: (feature: string) => feature !== 'stash-assistant-ai' || env.ai,
}));

import { renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import ReceivePage, { fileToBase64 } from './page';
import { ReceiveLines, startQuantity, type ReceiveLine } from './receive-lines';

const slip: ReadSlip = {
  purchaseOrder: { id: 'po_1', poNumber: 'PO-7', supplierName: 'Atelier Noord' },
  candidates: [],
  slipNumber: 'S-1',
  lines: [
    { lineId: 'l1', item: null, name: 'Slate mug', expected: 10, onSlip: 8, locationCode: 'A-02-1' },
    { lineId: 'l2', item: { productId: 'p2', variantId: null, name: 'Blue bowl', sku: null, imageUrl: 'https://img.test/bowl.png' }, name: 'Blue bowl', expected: 5, onSlip: 5, locationCode: null },
    { lineId: 'l3', item: null, name: 'Tray', expected: 2, onSlip: null, locationCode: null },
  ],
  unknown: [{ text: 'Gift card', quantity: 1 }, { text: 'Smudged line', quantity: null }],
};
const photo = () => new File(['slip'], 'slip.jpg', { type: 'image/jpeg' });
/** `slip`, base64. */
const PHOTO_DATA = 'c2xpcA==';

beforeEach(() => {
  env.denied = new Set();
  env.permissionsLoading = false;
  env.ai = true;
  env.search = '';
  env.readSlip.mockReset().mockResolvedValue({ data: slip });
  env.orders.get.mockReset().mockResolvedValue({ data: { id: 'po_1', poNumber: 'PO-7' } });
  env.orders.listLines.mockReset().mockResolvedValue({ data: [{ id: 'l1', productId: 'p1', name: 'Slate mug', sku: null, quantityOrdered: 10, quantityReceived: 4 }] });
  env.orders.receive.mockReset().mockResolvedValue({ data: {} });
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('reading a packing slip', () => {
  it('reads a photo against the order and says what differs', async () => {
    renderWithProviders(<ReceivePage />);
    await userEvent.setup().upload(screen.getByLabelText('Choose a file', { selector: 'input' }), photo());
    expect(await screen.findByText('Delivery of Atelier Noord, order PO-7')).toBeInTheDocument();
    expect(env.readSlip).toHaveBeenCalledWith({ mime: 'image/jpeg', data: PHOTO_DATA });
    expect(screen.getByRole('heading', { name: '4 pieces are missing' })).toBeInTheDocument();
    expect(screen.getByText('You ordered 17, the slip says 13.')).toBeInTheDocument();
    expect(screen.getByText('2 fewer than ordered · Put them in A-02-1')).toBeInTheDocument();
    expect(screen.getByText('As ordered')).toBeInTheDocument();
    expect(screen.getByText('Not on the slip')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'On the slip, not on the order' })).toHaveTextContent('1 Gift cardSmudged line');
    expect(screen.getByRole('button', { name: 'Photo again' })).toBeInTheDocument();
  });

  it('receives only the lines that came in, and says what is still to come', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ReceivePage />);
    await user.upload(screen.getByLabelText('Take a photo', { selector: 'input' }), photo());
    expect(await screen.findByText('and expect 4 later')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Receive 13 pieces' }));
    expect(await screen.findByRole('link', { name: 'Go to the order' })).toHaveAttribute('href', '/weldstash/purchase-orders/po_1');
    expect(env.orders.receive).toHaveBeenCalledWith('po_1', {
      idempotencyKey: expect.any(String),
      lines: [{ itemId: 'l1', quantity: 8 }, { itemId: 'l2', quantity: 5 }],
    });
    expect(toast.success).toHaveBeenCalledWith('Received');
  });

  it('asks which order it is, and reads the same slip against the chosen one', async () => {
    env.readSlip.mockResolvedValueOnce({
      data: { ...slip, purchaseOrder: null, lines: [], unknown: [], candidates: [{ id: 'po_1', poNumber: 'PO-7', supplierName: 'Atelier Noord' }, { id: 'po_2', poNumber: 'PO-8', supplierName: null }] },
    });
    const user = userEvent.setup();
    renderWithProviders(<ReceivePage />);
    await user.upload(screen.getByLabelText('Choose a file', { selector: 'input' }), photo());
    expect(await screen.findByRole('heading', { name: 'Which order is this?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PO-7, Atelier Noord' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'PO-8' }));
    expect(await screen.findByText('Delivery of Atelier Noord, order PO-7')).toBeInTheDocument();
    expect(env.readSlip).toHaveBeenLastCalledWith({ mime: 'image/jpeg', data: PHOTO_DATA, purchaseOrderId: 'po_2' });
  });

  it('says so when no order fits the slip', async () => {
    env.readSlip.mockResolvedValue({ data: { ...slip, purchaseOrder: null, lines: [], unknown: [] } });
    renderWithProviders(<ReceivePage />);
    await userEvent.setup().upload(screen.getByLabelText('Choose a file', { selector: 'input' }), photo());
    expect(await screen.findByRole('heading', { name: 'I could not find the order of this slip.' })).toBeInTheDocument();
  });

  it('does not send a file that is too large', async () => {
    const file = photo();
    Object.defineProperty(file, 'size', { value: 10 * 1024 * 1024 + 1 });
    renderWithProviders(<ReceivePage />);
    await userEvent.setup().upload(screen.getByLabelText('Choose a file', { selector: 'input' }), file);
    expect(await screen.findByText('The file is too large. Use at most 10 MB.')).toBeInTheDocument();
    expect(env.readSlip).not.toHaveBeenCalled();
  });

  it('falls back to counting by hand when the slip cannot be read', async () => {
    env.search = 'order=po_1';
    env.readSlip.mockRejectedValue(new Error('unreadable'));
    renderWithProviders(<ReceivePage />);
    await userEvent.setup().upload(screen.getByLabelText('Choose a file', { selector: 'input' }), photo());
    expect(await screen.findByText('I could not read the slip. Count it yourself below.')).toBeInTheDocument();
    expect(await screen.findByRole('spinbutton', { name: 'Received Slate mug' })).toHaveValue(6);
    expect(env.readSlip).toHaveBeenCalledWith(expect.objectContaining({ purchaseOrderId: 'po_1' }));
  });

  it('does not send you to lines that are not there when no order is open', async () => {
    env.readSlip.mockRejectedValue(new Error('unreadable'));
    renderWithProviders(<ReceivePage />);
    await userEvent.setup().upload(screen.getByLabelText('Choose a file', { selector: 'input' }), photo());
    expect(await screen.findByText('I could not read the slip. Try another photo, or open the order first.')).toBeInTheDocument();
  });

  it('says so when the device cannot open the file', async () => {
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
    });
    env.search = 'order=po_1';
    renderWithProviders(<ReceivePage />);
    await userEvent.setup().upload(screen.getByLabelText('Choose a file', { selector: 'input' }), photo());
    expect(await screen.findByText('I could not read the slip. Count it yourself below.')).toBeInTheDocument();
    expect(await screen.findByRole('spinbutton', { name: 'Received Slate mug' })).toBeInTheDocument();
    expect(env.readSlip).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it('opens the camera or the files on a press', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const user = userEvent.setup();
    renderWithProviders(<ReceivePage />);
    await user.click(screen.getByRole('button', { name: 'Take a photo' }));
    await user.click(screen.getByRole('button', { name: 'Choose a file' }));
    expect(click.mock.instances).toEqual([
      screen.getByLabelText('Take a photo', { selector: 'input' }),
      screen.getByLabelText('Choose a file', { selector: 'input' }),
    ]);
    click.mockRestore();
  });

  it('fails when a file cannot be opened', async () => {
    const read = vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) {
      this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>);
    });
    await expect(fileToBase64(photo())).rejects.toThrow('The file could not be read');
    read.mockRestore();
  });
});

describe('counting by hand', () => {
  it('swaps the slip for the order lines when the person counts themselves', async () => {
    env.search = 'order=po_1';
    const user = userEvent.setup();
    renderWithProviders(<ReceivePage />);
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Count them myself' }));
    expect(await screen.findByRole('spinbutton', { name: 'Received Slate mug' })).toHaveValue(6);
    expect(await screen.findByText('PO-7')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Everything on the order is here' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Count them myself' })).not.toBeInTheDocument();
  });

  it('retries when the order lines did not load', async () => {
    env.search = 'order=po_1';
    env.ai = false;
    env.orders.listLines.mockRejectedValueOnce(new Error('down'));
    renderWithProviders(<ReceivePage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('spinbutton', { name: 'Received Slate mug' })).toBeInTheDocument();
  });

  it('asks for an order first where nothing can read a slip', () => {
    env.ai = false;
    renderWithProviders(<ReceivePage />);
    expect(screen.getByText('Pick the order first, then count what came in.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take a photo' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All purchase orders' })).toHaveAttribute('href', '/weldstash/purchase-orders');
  });

  it('is closed to a person who may not see purchase orders', () => {
    env.denied = new Set(['purchase_orders:read']);
    renderWithProviders(<ReceivePage />);
    expect(screen.getByText('You cannot see this')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Receive a delivery' })).not.toBeInTheDocument();
  });

  it('does not say "no access" while the permissions load', () => {
    env.permissionsLoading = true;
    renderWithProviders(<ReceivePage />);
    expect(screen.queryByText('You cannot see this')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Receive a delivery' })).not.toBeInTheDocument();
  });
});

describe('ReceiveLines', () => {
  const line = (over: Partial<ReceiveLine> = {}): ReceiveLine => ({ lineId: 'l1', name: 'Slate mug', imageUrl: null, expected: 10, locationCode: null, ...over });

  it('starts from the slip, never above what is still to come', () => {
    expect(startQuantity(line())).toBe(10);
    expect(startQuantity(line({ onSlip: 14 }))).toBe(10);
    expect(startQuantity(line({ onSlip: 3 }))).toBe(3);
    expect(startQuantity(line({ onSlip: null }))).toBe(0);
  });

  it('says that more came than was ordered', () => {
    renderWithProviders(<ReceiveLines orderId="po_1" lines={[line({ onSlip: 12 })]} />);
    expect(screen.getByRole('heading', { name: '2 pieces more than ordered' })).toBeInTheDocument();
    expect(screen.getByText('2 more than ordered')).toBeInTheDocument();
  });

  it('keeps a typed quantity between 0 and what is still to come', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ReceiveLines orderId="po_1" lines={[line()]} />);
    const field = screen.getByRole('spinbutton', { name: 'Received Slate mug' });
    await user.clear(field);
    expect(field).toHaveValue(0);
    expect(screen.getByRole('button', { name: 'Receive 0 pieces' })).toBeDisabled();
    expect(screen.getByRole('heading', { name: '10 pieces are missing' })).toBeInTheDocument();
    await user.type(field, '25');
    expect(field).toHaveValue(10);
  });

  it('retries unchanged numbers under the same key, and changed ones under a new key', async () => {
    env.orders.receive.mockRejectedValue(new Error('Period closed'));
    const user = userEvent.setup();
    renderWithProviders(<ReceiveLines orderId="po_1" lines={[line()]} />);
    const keyOf = (call: number) => env.orders.receive.mock.calls[call]?.[1].idempotencyKey as string;
    await user.click(screen.getByRole('button', { name: 'Receive 10 pieces' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not receive the delivery', { description: 'Period closed' }));
    await user.click(screen.getByRole('button', { name: 'Receive 10 pieces' }));
    await waitFor(() => expect(env.orders.receive).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).toBe(keyOf(0));
    await user.clear(screen.getByRole('spinbutton'));
    await user.type(screen.getByRole('spinbutton'), '9');
    await user.click(await screen.findByRole('button', { name: 'Receive 9 pieces' }));
    await waitFor(() => expect(env.orders.receive).toHaveBeenCalledTimes(3));
    expect(keyOf(2)).not.toBe(keyOf(0));
  });

  it('only shows the lines to a person who may not receive', () => {
    env.denied = new Set(['purchase_orders:update']);
    renderWithProviders(<ReceiveLines orderId="po_1" lines={[line()]} />);
    expect(screen.getByText('Slate mug')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Receive/ })).not.toBeInTheDocument();
  });
});
