/** Numbers and phone numbers typed in a cell: an empty cell has no number, which is not 0. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EntityGridActions, EntityGridConfig, GridColumnDef } from '../types';
import { CurrencyEditor } from '../editors/currency-editor';
import { PhoneEditor } from '../editors/phone-editor';
import { GridProvider } from '../context';
import { GridTable } from './grid-table';

vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/api/use-app-api', () => {
  const getClient = () => Promise.resolve({ put: () => Promise.resolve({}) });
  return { useAppApiClient: () => ({ getClient }) };
});
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  gridViewQueryKey: (gridName: string) => ['settings', 'grid-view', gridName],
}));

interface Row {
  id: string;
  name: string;
  size: number | null;
}
const columns: GridColumnDef<Row>[] = [
  { id: 'name', name: 'Name', type: 'company', width: 200, visible: true, getValue: (r) => r.name },
  { id: 'size', name: 'Size', type: 'number', width: 150, visible: true, getValue: (r) => r.size, setValue: (r, size) => ({ ...r, size: size as number | null }) },
];
const config: EntityGridConfig<Row> = {
  entityName: 'Company',
  entityNamePlural: 'Companies',
  columns,
  getEntityId: (r) => r.id,
  getEntityName: (r) => r.name,
  enableInlineEditing: true,
};
const update = vi.fn((..._args: unknown[]) => Promise.resolve({ success: true }));
const actions: EntityGridActions<Row> = { onUpdateEntity: update, onDeleteEntity: () => Promise.resolve({ success: true }) };

/** Opens the cell of a company of this size and gives its field. */
async function edit(size: number | null) {
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <GridProvider config={config} entities={[{ id: 'a', name: 'Acme', size }]} actions={actions}>
        <GridTable />
      </GridProvider>
    </QueryClientProvider>,
  );
  for (const cell of screen.getAllByRole('button')) {
    await userEvent.click(cell);
    const input = container.querySelector<HTMLInputElement>('input[type="number"]');
    if (input) return input;
  }
  throw new Error('no number field');
}

beforeEach(() => {
  update.mockClear();
  globalThis.ResizeObserver ??= class {
    observe() { /* no-op */ }
    unobserve() { /* no-op */ }
    disconnect() { /* no-op */ }
  } as unknown as typeof ResizeObserver;
});

describe('a number cell', () => {
  it('saves nothing when an empty one is left empty', async () => {
    const input = await edit(null);
    await userEvent.type(input, '{Enter}');
    expect(update).not.toHaveBeenCalled();
  });

  it('is emptied, not set to 0, when its number is removed', async () => {
    const input = await edit(12);
    await userEvent.clear(input);
    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]).toContainEqual(expect.objectContaining({ size: null }));
  });

  it('still takes a 0', async () => {
    const input = await edit(12);
    await userEvent.clear(input);
    await userEvent.type(input, '0{Enter}');
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0]).toContainEqual(expect.objectContaining({ size: 0 }));
  });
});

describe('a phone cell', () => {
  it('keeps the number of a pasted text', async () => {
    const commit = vi.fn();
    render(<PhoneEditor value="" onCommit={commit} onCancel={vi.fn()} />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'Tel: +31 20 123 45 67' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect((commit.mock.calls[0]![0] as string).trim()).toBe('+31 20 123 45 67');
  });
});

describe('a currency cell', () => {
  it('gives what was typed, and nothing when it is left with Escape', () => {
    const commit = vi.fn();
    const cancel = vi.fn();
    render(<CurrencyEditor value={5} onCommit={commit} onCancel={cancel} currency="€" />);
    const input = screen.getByRole('spinbutton');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(cancel).toHaveBeenCalledOnce();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(commit).toHaveBeenCalledWith('');
  });

  it('does not take half a number for an empty one', () => {
    const commit = vi.fn();
    const cancel = vi.fn();
    render(<CurrencyEditor value={5} onCommit={commit} onCancel={cancel} />);
    const input = screen.getByRole('spinbutton');
    Object.defineProperty(input, 'validity', { value: { badInput: true } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(cancel).toHaveBeenCalledOnce();
    expect(commit).not.toHaveBeenCalled();
  });
});

describe('a rating cell', () => {
  it('shows stars and saves the one clicked', async () => {
    const rated: EntityGridConfig<Row> = {
      ...config,
      columns: [columns[0]!, { ...columns[1]!, type: 'rating', maxRating: 3 }],
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <GridProvider config={rated} entities={[{ id: 'a', name: 'Acme', size: 1 }]} actions={actions}>
          <GridTable />
        </GridProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: '1/3' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: '3/3' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith('a', expect.objectContaining({ size: 3 })));
  });
});
