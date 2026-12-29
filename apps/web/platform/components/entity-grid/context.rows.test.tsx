import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EntityGridActions, EntityGridConfig, GridColumnDef } from './types';
import { GridProvider, useGridContext, useGridRowContext } from './context';
import { GridTable } from './components/grid-table';

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@/lib/api/use-app-api', () => {
  const client = { put: () => Promise.resolve({}) };
  const getClient = () => Promise.resolve(client);
  return { useAppApiClient: () => ({ getClient }) };
});
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  gridViewQueryKey: (gridName: string) => ['settings', 'grid-view', gridName],
}));

beforeEach(() => localStorage.clear());

beforeAll(() => {
  class RO {
    observe() { /* no-op */ }
    unobserve() { /* no-op */ }
    disconnect() { /* no-op */ }
  }
  (globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
});

interface Row {
  id: string;
  name: string;
  city: string;
  customFields?: Record<string, unknown>;
}

const text = (id: keyof Row, extra: Partial<GridColumnDef<Row>> = {}): GridColumnDef<Row> => ({
  id,
  name: id,
  type: 'text',
  width: 150,
  visible: true,
  getValue: (r) => r[id],
  setValue: (_r, v) => ({ [id]: v }),
  ...extra,
});
const custom = (slug: string): GridColumnDef<Row> => ({
  id: `custom:${slug}`,
  name: slug,
  type: 'text',
  width: 150,
  visible: true,
  getValue: (r) => r.customFields?.[slug] ?? '',
  setValue: (r, v) => ({ customFields: { ...r.customFields, [slug]: v } }),
});

const size: GridColumnDef<Row> = {
  ...custom('size'),
  type: 'number',
  isCustom: true,
  visible: false,
  getValue: (r) => r.customFields?.size ?? null,
};

const config: EntityGridConfig<Row> = {
  entityName: 'Company',
  entityNamePlural: 'Companies',
  columns: [text('name', { type: 'company' }), text('id', { visible: false }), text('city'), custom('a'), custom('b'), size],
  getEntityId: (r) => r.id,
  getEntityName: (r) => r.name,
};

type Update = EntityGridActions<Row>['onUpdateEntity'];

/** Drives the grid the way the toolbar, header menu and cell editors do. */
function Probe() {
  const { state, setFilters, handleMoveColumn, getVisibleColumns, getCalculationResult } = useGridContext<Row>();
  const { updateEntityField } = useGridRowContext<Row>();
  return (
    <>
      <span data-testid="selected">{[...state.selectedRows].join(',')}</span>
      <span data-testid="columns">{getVisibleColumns().map((c) => c.id).join(',')}</span>
      <button type="button" onClick={() => setFilters([{ id: 'f', field: 'city', operator: 'equals', value: 'Ghent' }])}>
        filter Ghent
      </button>
      <span data-testid="figures">
        {getCalculationResult('custom:size', 'number', 'sum')} / {getCalculationResult('name', 'text', 'count')}
      </span>
      <button type="button" onClick={() => setFilters([])}>clear filter</button>
      <button type="button" onClick={() => handleMoveColumn('city', 'left')}>move city left</button>
      <button type="button" onClick={() => void updateEntityField('r1', 'city', 'Paris')}>edit city</button>
      <button type="button" onClick={() => void updateEntityField('r1', 'custom:a', 'A')}>edit a</button>
      <button type="button" onClick={() => void updateEntityField('r1', 'custom:b', 'B')}>edit b</button>
    </>
  );
}

const queryClient = new QueryClient();
const rows: Row[] = [
  { id: 'r1', name: 'Acme', city: 'Delft' },
  { id: 'r2', name: 'Beta', city: 'Ghent' },
];

function Tree({ entities = rows, onUpdateEntity }: Readonly<{ entities?: Row[]; onUpdateEntity?: Update }>) {
  return (
    <QueryClientProvider client={queryClient}>
      <GridProvider
        config={config}
        actions={{
          onUpdateEntity: onUpdateEntity ?? (() => Promise.resolve({ success: true })),
          onDeleteEntity: () => Promise.resolve({ success: true }),
        }}
        entities={entities}
      >
        <Probe />
        <GridTable />
      </GridProvider>
    </QueryClientProvider>
  );
}

const row = (id: string) => document.querySelector(`[data-entity-id="${id}"]`) as HTMLElement;
const click = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)); });

describe('row selection', () => {
  it('leaves out the ticked rows a filter hides, and has them again without it', async () => {
    render(<Tree />);
    fireEvent.click(within(row('r1')).getByRole('checkbox'));
    fireEvent.click(within(row('r2')).getByRole('checkbox'));
    expect(screen.getByTestId('selected')).toHaveTextContent('r1,r2');

    await click('filter Ghent');
    expect(screen.getByTestId('selected').textContent).toBe('r2');

    await click('clear filter');
    expect(screen.getByTestId('selected').textContent).toBe('r1,r2');
  });

  it('leaves out ticked rows a search takes from the list', () => {
    const { rerender } = render(<Tree />);
    fireEvent.click(within(row('r1')).getByRole('checkbox'));
    rerender(<Tree entities={[rows[1]!]} />);
    expect(screen.getByTestId('selected').textContent).toBe('');
  });
});

describe('moving a column before the name column', () => {
  it('skips the hidden column in between and keeps the checkboxes and the link to the record', async () => {
    render(<Tree />);
    await click('move city left');
    expect(screen.getByTestId('columns').textContent).toBe('city,name,custom:a,custom:b');

    const cells = within(row('r1')).getAllByRole('cell');
    expect(within(cells[0]!).queryByRole('checkbox')).toBeNull();
    expect(within(cells[1]!).getByRole('button', { name: 'Acme' })).toBeInTheDocument();
    fireEvent.click(within(cells[1]!).getByRole('checkbox'));
    expect(within(row('r1')).getByRole('checkbox')).toHaveAttribute('data-state', 'checked');

    const headers = screen.getAllByRole('columnheader');
    expect(within(headers[1]!).getByRole('checkbox')).toBeInTheDocument();
    expect(within(headers[0]!).queryByRole('checkbox')).toBeNull();
  });

  it('is still where it was moved to when the table is opened again', async () => {
    const { unmount } = render(<Tree />);
    await click('move city left');
    unmount();
    render(<Tree />);
    expect(screen.getByTestId('columns').textContent).toBe('city,name,custom:a,custom:b');
  });
});

describe('the figures under the table', () => {
  const figures = () => screen.getByTestId('figures').textContent;

  it('are those of a stored custom field, over the rows the filter leaves', async () => {
    render(
      <Tree
        entities={[
          { ...rows[0]!, customFields: { size: 10 } },
          { ...rows[1]!, customFields: { size: 5 } },
        ]}
      />,
    );
    expect(figures()).toBe('15 / 2');
    await click('filter Ghent');
    expect(figures()).toBe('5 / 1');
  });
});

describe('an edit in the table', () => {
  it('is taken back and reported when the request itself fails', async () => {
    render(<Tree onUpdateEntity={() => Promise.reject(new Error('offline'))} />);
    await click('edit city');
    expect(row('r1')).toHaveTextContent('Delft');
    expect(row('r1')).not.toHaveTextContent('Paris');
  });

  it('shows right away, and no longer hides a later change once the row has it', async () => {
    const { rerender } = render(<Tree />);
    await click('edit city');
    // Saved, but the list has not been refreshed yet.
    expect(row('r1')).toHaveTextContent('Paris');

    rerender(<Tree entities={[{ ...rows[0]!, city: 'Paris' }, rows[1]!]} />);
    expect(row('r1')).toHaveTextContent('Paris');

    rerender(<Tree entities={[{ ...rows[0]!, city: 'Rome' }, rows[1]!]} />);
    expect(row('r1')).toHaveTextContent('Rome');
    expect(row('r1')).not.toHaveTextContent('Paris');
  });

  it('is taken back when saving fails, without touching the row\'s other edits', async () => {
    const onUpdateEntity: Update = (_id, updates) => Promise.resolve({ success: !('city' in updates) });
    render(<Tree onUpdateEntity={onUpdateEntity} />);
    await click('edit a');
    await click('edit city');
    expect(row('r1')).toHaveTextContent('Delft');
    expect(row('r1').textContent).toContain('A');
    expect(within(row('r1')).getAllByRole('cell')[2]).toHaveTextContent('A');
  });

  it('of a second custom field includes the first one that is still being saved', async () => {
    const saved: unknown[] = [];
    const onUpdateEntity: Update = (_id, updates) => {
      saved.push(updates);
      return new Promise(() => { /* never answers */ });
    };
    render(<Tree onUpdateEntity={onUpdateEntity} />);
    await click('edit a');
    await click('edit b');
    expect(saved).toEqual([{ customFields: { a: 'A' } }, { customFields: { a: 'A', b: 'B' } }]);
  });
});
