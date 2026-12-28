/** Deleting a warehouse asks first, in the app's own dialog. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ remove: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/components/object-panel', () => ({
  useObjectPanel: () => ({ open: vi.fn() }),
  useObjectPanelUrlSync: () => undefined,
}));
vi.mock('@/components/panel-entity-list', () => ({
  PanelEntityList: ({ items, onDelete }: { items: { id: string }[]; onDelete: (item: { id: string }) => void }) =>
    items.map((item) => <button key={item.id} onClick={() => onDelete(item)}>Delete the warehouse</button>),
}));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useDeleteWeldstashWarehouse: () => ({ mutateAsync: mocks.remove }),
}));
vi.mock('./warehouse-dialog', () => ({ WarehouseDialog: () => null }));

import { getTranslations } from '@/lib/i18n';
import { WarehousesList } from './warehouses-list';

const t = getTranslations('common').weldstash.warehouses;
const actions = getTranslations('common').actions;

async function askToDelete() {
  const user = userEvent.setup();
  render(
    <WarehousesList warehouses={[{ id: 'row_1' }] as never} isLoading={false} search="" onSearchChange={vi.fn()} />,
  );
  await user.click(screen.getByRole('button', { name: 'Delete the warehouse' }));
  await screen.findByRole('dialog', { name: t.confirmDelete });
  return user;
}

beforeEach(() => vi.resetAllMocks());

describe('WarehousesList', () => {
  it('deletes the warehouse once confirmed', async () => {
    const user = await askToDelete();
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: actions.delete }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(t.toastDeleted));
    expect(mocks.remove).toHaveBeenCalledWith('row_1');
  });

  it('keeps the warehouse on Cancel', async () => {
    const user = await askToDelete();
    await user.click(screen.getByRole('button', { name: actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('says why the warehouse could not be deleted', async () => {
    mocks.remove.mockRejectedValue(new Error('In use'));
    const user = await askToDelete();
    await user.click(screen.getByRole('button', { name: actions.delete }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('In use'));
  });
});
