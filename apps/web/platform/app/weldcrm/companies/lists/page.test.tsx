import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ lists: vi.fn(), refetch: vi.fn(), remove: vi.fn(), success: vi.fn(), push: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/queries/use-lists-queries', () => ({
  useLists: mocks.lists,
  useCreateList: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteList: () => ({ mutateAsync: mocks.remove }),
}));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (id: string) => id }));

import CompanyListsPage from './page';

const T = 'sweep.weldcrm.companyLists';

/** Opens the question whether to delete the one list. */
async function askToDelete() {
  const user = userEvent.setup();
  render(<CompanyListsPage />);
  await user.click(screen.getAllByRole('button').at(-1)!);
  await screen.findByRole('dialog', { name: `${T}.deleteConfirm` });
  return user;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.lists.mockReturnValue({
    data: { data: [{ id: 'lst_1', name: 'Prospects', type: 'static', memberCount: 2 }] },
    isPending: false,
    isError: false,
    refetch: mocks.refetch,
  });
});

describe('CompanyListsPage', () => {
  it('deletes a list once confirmed, without opening it', async () => {
    const user = await askToDelete();
    expect(mocks.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'common.actions.delete' }));
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith(`${T}.deleteSuccess`));
    expect(mocks.remove).toHaveBeenCalledWith('lst_1');
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('keeps the list when the question is dismissed', async () => {
    const user = await askToDelete();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('offers to try again when the lists do not load', async () => {
    mocks.lists.mockReturnValue({ data: undefined, isPending: false, isError: true, refetch: mocks.refetch });
    render(<CompanyListsPage />);
    await userEvent.click(screen.getByRole('button'));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });
});
