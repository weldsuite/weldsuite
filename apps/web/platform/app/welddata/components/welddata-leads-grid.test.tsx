/** A list says how many leads it holds and loads more on scroll (TASK-892). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

type GridConfig = { columns: { id: string; headerMenuItems?: { label: string; onSelect: () => void }[] }[] };
const env = vi.hoisted(() => ({
  total: 3,
  hasNextPage: true,
  fetchNextPage: vi.fn(),
  columns: [] as object[],
  deleteColumn: vi.fn(),
  remove: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: env.toast }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), registerObjectPanel: vi.fn() }));
vi.mock('@/lib/crm/company-logo', () => ({ useRowsWithCompanyLogos: (rows: unknown) => rows }));
vi.mock('@/hooks/queries/use-welddata-queries', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  const leads = ['l1', 'l2'].map((id) => ({ id, listId: 'L', kind: 'person', name: id, data: {} }));
  return {
    useWelddataLeads: () => ({ leads, totalCount: env.total, isLoading: false, hasNextPage: env.hasNextPage, isFetchingNextPage: false, fetchNextPage: env.fetchNextPage }),
    useWelddataColumns: () => ({ data: env.columns }),
    useWelddataCells: () => ({ data: [] }),
    useConvertLead: mutation,
    useDeleteColumn: () => ({ mutateAsync: env.deleteColumn, isPending: false }),
    useRemoveLead: () => ({ mutateAsync: env.remove }),
    useRunCell: mutation,
    useRunColumn: mutation,
  };
});
vi.mock('@/components/entity-grid', () => ({
  EntityGrid: ({ toolbarActions, onLoadMore, config, actions }: {
    toolbarActions: ReactNode;
    onLoadMore: () => void;
    config: GridConfig;
    actions: { onBulkDelete: (ids: string[]) => void };
  }) => (
    <>
      {toolbarActions}
      {config.columns.flatMap((column) =>
        (column.headerMenuItems ?? []).map((item) => (
          <button key={`${column.id} ${item.label}`} onClick={item.onSelect}>
            {item.label}
          </button>
        )),
      )}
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
  env.columns = [];
  env.deleteColumn.mockReset();
  env.toast.success.mockClear();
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

  it('deletes an enrichment column only once confirmed', async () => {
    env.columns = [{ id: 'col_1', name: 'Revenue' }];
    const user = userEvent.setup();
    mount();
    const question = { name: en.welddata.enrich.deleteConfirm.replace('{name}', 'Revenue') };
    await user.click(screen.getByRole('button', { name: en.welddata.enrich.delete }));
    await screen.findByRole('dialog', question);
    await user.click(screen.getByRole('button', { name: en.common.actions.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(env.deleteColumn).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: en.welddata.enrich.delete }));
    await screen.findByRole('dialog', question);
    await user.click(screen.getByRole('button', { name: en.common.actions.delete }));
    await waitFor(() => expect(env.deleteColumn).toHaveBeenCalledWith({ id: 'col_1', listId: 'L' }));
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
