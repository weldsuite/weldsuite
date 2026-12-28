/** Deleting a supplier asks first, in the app's own dialog. */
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
    items.map((item) => <button key={item.id} onClick={() => onDelete(item)}>Delete the supplier</button>),
}));
vi.mock('@/hooks/queries/use-weldstash-queries', () => ({
  useDeleteWeldstashSupplier: () => ({ mutateAsync: mocks.remove }),
}));
vi.mock('./supplier-dialog', () => ({ SupplierDialog: () => null }));

import { getTranslations } from '@/lib/i18n';
import { SuppliersList } from './suppliers-list';

const t = getTranslations('common').weldstash.suppliers;
const actions = getTranslations('common').actions;

async function askToDelete() {
  const user = userEvent.setup();
  render(
    <SuppliersList suppliers={[{ id: 'row_1' }] as never} isLoading={false} search="" onSearchChange={vi.fn()} />,
  );
  await user.click(screen.getByRole('button', { name: 'Delete the supplier' }));
  await screen.findByRole('dialog', { name: t.confirmDelete });
  return user;
}

beforeEach(() => vi.resetAllMocks());

describe('SuppliersList', () => {
  it('deletes the supplier once confirmed', async () => {
    const user = await askToDelete();
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: actions.delete }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(t.toastDeleted));
    expect(mocks.remove).toHaveBeenCalledWith('row_1');
  });

  it('keeps the supplier on Cancel', async () => {
    const user = await askToDelete();
    await user.click(screen.getByRole('button', { name: actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('says why the supplier could not be deleted', async () => {
    mocks.remove.mockRejectedValue(new Error('In use'));
    const user = await askToDelete();
    await user.click(screen.getByRole('button', { name: actions.delete }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('In use'));
  });
});
