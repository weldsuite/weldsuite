import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key.split('.').at(-1) }));
vi.mock('../context', () => ({
  useGridContext: () => ({ state: { selectedRows: new Set(['a', 'b']) }, setSelectedRows: vi.fn() }),
}));

import { GridSelectionBar } from './grid-selection-bar';

const onBulkDelete = vi.fn();
beforeEach(() => onBulkDelete.mockReset());

async function ask(describeBulkDelete?: () => Promise<string | null>) {
  render(<GridSelectionBar onBulkDelete={onBulkDelete} describeBulkDelete={describeBulkDelete} />);
  await userEvent.click(screen.getByRole('button', { name: 'more' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'delete' }));
  const dialog = await screen.findByRole('dialog');
  return { dialog, confirm: () => within(dialog).getByRole('button', { name: 'delete' }) };
}

describe('deleting the selected rows', () => {
  it('waits for what the rows leave behind and says it in the one question', async () => {
    let answer: (note: string) => void = () => {};
    const { dialog, confirm } = await ask(() => new Promise((resolve) => { answer = resolve; }));
    expect(confirm()).toBeDisabled();

    answer('Open deals: Acme');
    expect(await within(dialog).findByText('Open deals: Acme')).toBeInTheDocument();
    await userEvent.click(confirm());
    expect(onBulkDelete).toHaveBeenCalledOnce();
  });

  it('is not held up by a check that fails', async () => {
    const { confirm } = await ask(() => Promise.reject(new Error('offline')));
    await waitFor(() => expect(confirm()).toBeEnabled());
  });

  it('asks straight away when there is nothing to check', async () => {
    const { confirm } = await ask();
    expect(confirm()).toBeEnabled();
  });
});
