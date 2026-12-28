/** A list says how many leads it holds and loads more on scroll (TASK-892). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({ total: 3, hasNextPage: true, fetchNextPage: vi.fn(), remove: vi.fn(), toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), registerObjectPanel: vi.fn() }));
vi.mock('@/lib/crm/company-logo', () => ({ useRowsWithCompanyLogos: (rows: unknown) => rows }));
vi.mock('@/hooks/queries/use-welddata-queries', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  const leads = ['l1', 'l2'].map((id) => ({ id, listId: 'L', kind: 'person', name: id, data: {} }));
  return {
    useWelddataLeads: () => ({ leads, totalCount: env.total, isLoading: false, hasNextPage: env.hasNextPage, isFetchingNextPage: false, fetchNextPage: env.fetchNextPage }),
    useWelddataColumns: () => ({ data: [] }),
    useWelddataCells: () => ({ data: [] }),
    useConvertLead: mutation,
    useDeleteColumn: mutation,
    useRemoveLead: () => ({ mutateAsync: env.remove }),
    useRunCell: mutation,
    useRunColumn: mutation,
  };
});
vi.mock('@/components/entity-grid', () => ({
  EntityGrid: ({ toolbarActions, onLoadMore, actions }: { toolbarActions: ReactNode; onLoadMore: () => void; actions: { onBulkDelete: (ids: string[]) => void } }) => (
    <>
      {toolbarActions}
      <button onClick={onLoadMore}>scrolled to the end</button>
      <button onClick={() => actions.onBulkDelete(['l1', 'l2'])}>remove both</button>
    </>
  ),
}));
vi.mock('./add-column-dialog', () => ({ AddColumnDialog: () => null }));
vi.mock('./add-to-crm-list-dialog', () => ({ AddToCrmListDialog: () => null }));

import { WelddataLeadsGrid } from './welddata-leads-grid';

const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <WelddataLeadsGrid listId="L" listName="Prospects" listKind="person" />
    </I18nProvider>,
  );

beforeEach(() => {
  env.total = 3;
  env.hasNextPage = true;
  env.fetchNextPage.mockReset();
});

describe('WelddataLeadsGrid', () => {
  it('says how many of the leads are loaded and loads more at the end', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.getByRole('status')).toHaveTextContent('2 of 3 leads loaded');
    await user.click(screen.getByRole('button', { name: 'scrolled to the end' }));
    expect(env.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it('says how many leads there are once all are loaded', async () => {
    env.total = 2;
    env.hasNextPage = false;
    const user = userEvent.setup();
    mount();
    expect(screen.getByRole('status')).toHaveTextContent('2 leads');
    await user.click(screen.getByRole('button', { name: 'scrolled to the end' }));
    expect(env.fetchNextPage).not.toHaveBeenCalled();
  });
});

describe('removing several leads', () => {
  it('counts the ones that are gone and the ones that failed', async () => {
    env.remove.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: 'remove both' }));
    expect(env.toast.error).toHaveBeenCalledWith('Removed 1, failed to remove 1');
    expect(env.toast.success).not.toHaveBeenCalled();

    env.remove.mockResolvedValue(undefined);
    await user.click(screen.getByRole('button', { name: 'remove both' }));
    expect(env.toast.success).toHaveBeenCalledWith('Removed 2 from list');
  });
});
