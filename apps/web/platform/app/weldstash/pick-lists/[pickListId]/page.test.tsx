import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { PickListItemRow } from '@weldsuite/app-api-client/domains/pick-lists';

const t = en.weldstash.picking;

const env = vi.hoisted(() => ({
  list: null as unknown,
  push: vi.fn(),
  start: vi.fn(),
  confirm: vi.fn(),
  complete: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/lib/router', () => ({
  useParams: () => ({ pickListId: 'pl_1' }),
  useRouter: () => ({ push: env.push }),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useWeldstashPickList: () => ({ data: { data: env.list }, isPending: false, error: null, refetch: vi.fn() }),
  useStartWeldstashPickList: () => ({ mutate: env.start, isPending: false }),
  useConfirmWeldstashPickItem: () => ({ mutateAsync: env.confirm }),
  useCompleteWeldstashPickList: () => ({ mutateAsync: env.complete, isPending: false }),
}));

import WeldStashPickingPage from './page';

function item(id: string, overrides: Partial<PickListItemRow> = {}): PickListItemRow {
  return {
    id,
    pickListId: 'pl_1',
    productId: `prd_${id}`,
    name: `Widget ${id}`,
    sku: `SKU-${id}`,
    locationCode: `A-0${id}`,
    quantityRequired: 2,
    quantityPicked: 0,
    status: 'pending',
    pickSequence: Number(id),
    ...overrides,
  };
}

function setList(status: string, items: PickListItemRow[]) {
  env.list = { id: 'pl_1', pickListNumber: 'PL-1', warehouseId: 'wh_1', status, items };
}

function answer(status: string, quantityPicked: number, quantityShort: number) {
  return { data: { id: 'x', status, quantityPicked, quantityShort } };
}

beforeEach(() => {
  env.push.mockReset();
  env.start.mockReset();
  env.confirm.mockReset();
  env.confirm.mockResolvedValue(answer('picked', 2, 0));
  env.complete.mockReset();
  env.complete.mockResolvedValue({ data: { id: 'pl_1', status: 'completed' } });
  toast.success.mockReset();
  toast.error.mockReset();
  setList('in_progress', [item('1'), item('2')]);
});

const completeButton = () => screen.getByRole('button', { name: t.complete });

describe('WeldStashPickingPage', () => {
  it('starts a pending list when the screen opens, and does not start one in progress', () => {
    setList('pending', [item('1')]);
    const { unmount } = render(<WeldStashPickingPage />);
    expect(env.start).toHaveBeenCalledTimes(1);
    expect(env.start.mock.calls[0]?.[0]).toBe('pl_1');
    unmount();
    env.start.mockReset();
    setList('in_progress', [item('1')]);
    render(<WeldStashPickingPage />);
    expect(env.start).not.toHaveBeenCalled();
  });

  it('shows location, product, SKU and quantity of every line', () => {
    render(<WeldStashPickingPage />);
    const first = screen.getByTestId('line-1');
    expect(within(first).getByText('Widget 1')).toBeInTheDocument();
    expect(within(first).getByText(/SKU-1/)).toBeInTheDocument();
    expect(within(first).getByText(/A-01/)).toBeInTheDocument();
    expect(within(first).getByText(t.required.replace('{count}', '2'))).toBeInTheDocument();
  });

  it('counts scans up and announces them, then picks the line at its quantity', async () => {
    const user = userEvent.setup();
    render(<WeldStashPickingPage />);
    const scan = screen.getByLabelText(t.scanLabel);
    await user.type(scan, 'sku-1{Enter}');
    await waitFor(() =>
      expect(screen.getByTestId('scan-status')).toHaveTextContent(
        t.scanCounted.replace('{name}', 'SKU-1').replace('{counted}', '1').replace('{required}', '2'),
      ),
    );
    expect(env.confirm).not.toHaveBeenCalled();
    await user.type(scan, 'SKU-1{Enter}');
    await waitFor(() => expect(env.confirm).toHaveBeenCalledTimes(1));
    expect(env.confirm).toHaveBeenCalledWith({
      id: 'pl_1',
      itemId: '1',
      input: { quantity: 2, productBarcode: 'SKU-1', locationBarcode: 'A-01' },
    });
    await waitFor(() => expect(within(screen.getByTestId('line-1')).getByText(t.lineStatus.picked)).toBeInTheDocument());
  });

  it('says clearly when a scan matches nothing', async () => {
    const user = userEvent.setup();
    env.confirm.mockRejectedValue({ body: { error: { details: { code: 'SCAN_MISMATCH' } } } });
    setList('in_progress', [item('1', { quantityRequired: 1 })]);
    render(<WeldStashPickingPage />);
    await user.type(screen.getByLabelText(t.scanLabel), '000{Enter}');
    await waitFor(() => expect(screen.getByTestId('scan-status')).toHaveTextContent(t.scanNoMatch.replace('{code}', '000')));
    expect(screen.getByTestId('scan-status')).toHaveAttribute('aria-live', 'polite');
  });

  it('starts a line over when the code it was counted with is refused, so Mark picked then goes with the SKU', async () => {
    const user = userEvent.setup();
    env.confirm.mockRejectedValueOnce({ body: { error: { details: { code: 'SCAN_MISMATCH' } } } });
    render(<WeldStashPickingPage />);
    // A code nothing knows counts, unverified, on the first open line.
    await user.type(screen.getByLabelText(t.scanLabel), '999{Enter}');
    await waitFor(() =>
      expect(screen.getByTestId('scan-status')).toHaveTextContent(
        t.scanCounted.replace('{name}', 'SKU-1').replace('{counted}', '1').replace('{required}', '2'),
      ),
    );
    const tick = screen.getByRole('button', { name: t.tickLabel.replace('{name}', 'SKU-1') });
    await user.click(tick);
    await waitFor(() =>
      expect(screen.getByTestId('scan-status')).toHaveTextContent(
        t.codeMismatch.replace('{code}', '999').replace('{name}', 'SKU-1'),
      ),
    );
    expect(env.confirm).toHaveBeenLastCalledWith({
      id: 'pl_1',
      itemId: '1',
      input: { quantity: 2, productBarcode: '999', locationBarcode: 'A-01' },
    });
    await user.click(tick);
    await waitFor(() => expect(env.confirm).toHaveBeenCalledTimes(2));
    expect(env.confirm).toHaveBeenLastCalledWith({
      id: 'pl_1',
      itemId: '1',
      input: { quantity: 2, productBarcode: 'SKU-1', locationBarcode: 'A-01' },
    });
  });

  it('ticks a line as fully picked with its own SKU', async () => {
    const user = userEvent.setup();
    render(<WeldStashPickingPage />);
    await user.click(screen.getByRole('button', { name: t.tickLabel.replace('{name}', 'SKU-2') }));
    await waitFor(() =>
      expect(env.confirm).toHaveBeenCalledWith({
        id: 'pl_1',
        itemId: '2',
        input: { quantity: 2, productBarcode: 'SKU-2', locationBarcode: 'A-02' },
      }),
    );
  });

  it('skips a line: quantity 0, short', async () => {
    const user = userEvent.setup();
    env.confirm.mockResolvedValue(answer('short', 0, 2));
    render(<WeldStashPickingPage />);
    await user.click(screen.getByRole('button', { name: t.skipLabel.replace('{name}', 'SKU-1') }));
    await waitFor(() =>
      expect(env.confirm).toHaveBeenCalledWith({
        id: 'pl_1',
        itemId: '1',
        input: { quantity: 0, productBarcode: 'SKU-1', locationBarcode: 'A-01', short: true },
      }),
    );
    await waitFor(() => expect(screen.getByTestId('scan-status')).toHaveTextContent(t.skipRecorded.replace('{name}', 'SKU-1')));
  });

  it('records a short pick of what was counted', async () => {
    const user = userEvent.setup();
    env.confirm.mockResolvedValue(answer('partial', 1, 1));
    render(<WeldStashPickingPage />);
    const shortButton = screen.getByRole('button', { name: t.shortLabel.replace('{name}', 'SKU-1') });
    expect(shortButton).toBeDisabled(); // nothing counted yet: a skip covers that
    await user.type(screen.getByLabelText(t.scanLabel), 'SKU-1{Enter}');
    await waitFor(() => expect(shortButton).toBeEnabled());
    await user.click(shortButton);
    await waitFor(() =>
      expect(env.confirm).toHaveBeenCalledWith({
        id: 'pl_1',
        itemId: '1',
        input: { quantity: 1, productBarcode: 'SKU-1', locationBarcode: 'A-01', short: true },
      }),
    );
  });

  it('enables complete only when every line is picked, short or skipped, then goes to Packing', async () => {
    const user = userEvent.setup();
    setList('in_progress', [item('1', { status: 'picked', quantityPicked: 2 }), item('2')]);
    const { unmount } = render(<WeldStashPickingPage />);
    expect(completeButton()).toBeDisabled();
    expect(screen.getByText(t.completeOpen.replace('{open}', '1'))).toBeInTheDocument();
    unmount();

    setList('in_progress', [item('1', { status: 'picked', quantityPicked: 2 }), item('2', { status: 'short', quantityPicked: 0 })]);
    render(<WeldStashPickingPage />);
    expect(completeButton()).toBeEnabled();
    await user.click(completeButton());
    await waitFor(() => expect(env.complete).toHaveBeenCalledWith('pl_1'));
    expect(toast.success).toHaveBeenCalledWith(t.completed);
    expect(env.push).toHaveBeenCalledWith('/weldstash/packing');
  });

  it('keeps the screen and reports a failed complete', async () => {
    const user = userEvent.setup();
    env.complete.mockRejectedValue(new Error('2 line(s) still pending'));
    setList('in_progress', [item('1', { status: 'picked', quantityPicked: 2 })]);
    render(<WeldStashPickingPage />);
    await user.click(completeButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('2 line(s) still pending'));
    expect(env.push).not.toHaveBeenCalled();
  });

  it('offers no scanning or completing for a list that is already completed, only Packing', () => {
    setList('completed', [item('1', { status: 'picked', quantityPicked: 2 })]);
    render(<WeldStashPickingPage />);
    expect(screen.queryByLabelText(t.scanLabel)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.complete })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: t.goToPacking })).toHaveAttribute('href', '/weldstash/packing');
  });

  it('asks for a barcode scan on a line without a SKU', () => {
    setList('in_progress', [item('1', { sku: null })]);
    render(<WeldStashPickingPage />);
    expect(screen.getByText(t.needsScan)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: new RegExp(t.tick) })).toBeDisabled();
  });
});
