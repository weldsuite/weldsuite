/** The warehouse: the map and its bins, the list, another warehouse, and the move that is suggested. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { MapBin, WarehouseMap } from '@weldsuite/app-api-client/schemas/stash-assistant';

const env = vi.hoisted(() => ({ denied: new Set<string>(), search: '', api: { warehouse: vi.fn(), answerMove: vi.fn() } }));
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
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ stashAssistant: env.api }) }));
vi.mock('@/components/app-icon', () => ({ AppIcon: () => null }));

import { polyfillRadixSelect, renderWithProviders } from '@/app/weldbooks/banking/components/test-utils';
import StashWarehousePage from './page';

polyfillRadixSelect();

const mug = { productId: 'p1', variantId: null, name: 'Slate mug', sku: null, imageUrl: null };
const bin = (id: string, code: string, over: Partial<MapBin> = {}): MapBin => ({
  id, code, aisle: 'A', rack: '1', shelf: null, bin: null, sequence: null, units: 12, items: [mug], picks: 9, lastCountedOn: '2026-12-01', ...over,
});
const base: WarehouseMap = {
  warehouse: { id: 'wh_1', name: 'Main' },
  warehouses: [{ id: 'wh_1', name: 'Main' }],
  bins: [bin('b1', 'A-1'), bin('b2', 'A-2', { units: 0, items: [], picks: 0, lastCountedOn: null }), bin('b3', 'FLOOR', { aisle: '' })],
  binsInUse: 2,
  picksYesterday: 31,
  lastCountedAll: null,
  walk: ['b1'],
  moves: [],
};
const move = { id: 'mv_1', item: mug, from: { id: 'b1', code: 'A-1' }, to: { id: 'b2', code: 'A-2' }, quantity: 12, picks: 9 };

async function open(over: Partial<WarehouseMap> = {}) {
  env.api.warehouse.mockResolvedValue({ data: { ...base, ...over } });
  renderWithProviders(<StashWarehousePage />);
  await screen.findByRole('navigation', { name: 'Sections' });
  return userEvent.setup();
}

beforeEach(() => {
  env.denied = new Set();
  env.search = '';
  [env.api.warehouse, env.api.answerMove, toast.error].forEach((mock) => mock.mockReset());
});

describe('the map', () => {
  it('shows what is in the bin that is pressed, by mouse or keyboard', async () => {
    const user = await open();
    const map = within(screen.getByRole('group', { name: 'Map of Main' }));
    expect(screen.getByRole('status')).toHaveTextContent('Choose a bin to see what is in it.');
    await user.click(map.getByRole('button', { name: 'A-1: Slate mug' }));
    expect(screen.getByRole('status')).toHaveTextContent('A-1Slate mug129December 1');
    const empty = map.getByRole('button', { name: 'A-2: empty' });
    empty.focus();
    await user.keyboard('x');
    expect(empty).toHaveAttribute('aria-pressed', 'false');
    await user.keyboard('{Enter}');
    expect(empty).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('A-2—00—');
  });

  it('lists the bins that have no place on it, and the figures', async () => {
    await open({ lastCountedAll: '2026-12-24' });
    expect(within(screen.getByRole('table', { name: 'Without an aisle' })).getByRole('row', { name: /FLOOR/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /FLOOR/ })).not.toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
    expect(screen.getByText('31')).toBeInTheDocument();
    expect(screen.getByText('December 24')).toBeInTheDocument();
  });

  it('is a list on its own address, or when no bin has an aisle', async () => {
    env.search = 'view=bins';
    await open();
    expect(screen.getByRole('table', { name: 'Bins' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Map of Main' })).not.toBeInTheDocument();
  });

  it('switches to another warehouse', async () => {
    const user = await open({ warehouses: [{ id: 'wh_1', name: 'Main' }, { id: 'wh_2', name: 'South' }] });
    await user.click(screen.getByRole('combobox', { name: 'Warehouse' }));
    await user.click(await screen.findByRole('option', { name: 'South' }));
    await waitFor(() => expect(env.api.warehouse).toHaveBeenLastCalledWith('wh_2'));
  });

  it('leads to the warehouses when there are no bins', async () => {
    await open({ bins: [] });
    expect(screen.getByText('Add bins to a warehouse, and the map appears here.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open warehouses' })).toHaveAttribute('href', '/weldstash/warehouses');
  });
});

describe('a move worth considering', () => {
  it.each([['Yes, I moved them', 'moved'], ['Leave them there', 'leave']])('"%s" sends that', async (label, how) => {
    env.api.answerMove.mockResolvedValue({ data: {} });
    const user = await open({ moves: [move] });
    const island = within(screen.getByTestId('work-lead'));
    expect(island.getByText('Move Slate mug from A-1 to A-2?')).toBeInTheDocument();
    await user.click(island.getByRole('button', { name: label }));
    await waitFor(() => expect(env.api.answerMove).toHaveBeenCalledWith('mv_1', { how }));
  });

  it('says why the answer was not saved', async () => {
    env.api.answerMove.mockRejectedValue(new Error('Bin is full'));
    const user = await open({ moves: [move] });
    await user.click(screen.getByRole('button', { name: 'Yes, I moved them' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('I could not save this', { description: 'Bin is full' }));
  });

  it('is not asked of a person who may not change the stock', async () => {
    env.denied = new Set(['inventory:update']);
    await open({ moves: [move] });
    expect(screen.queryByTestId('work-lead')).not.toBeInTheDocument();
  });
});
