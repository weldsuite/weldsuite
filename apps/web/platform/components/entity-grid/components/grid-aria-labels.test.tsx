import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { EntityGridActions, EntityGridConfig, GridColumnDef } from '../types';
import { GridProvider } from '../context';
import { GridTable } from './grid-table';

vi.mock('@weldsuite/i18n/client', () => ({
  useTranslations: () => (key: string, params?: Record<string, string>) =>
    params ? `${key}:${Object.values(params).join('|')}` : key,
}));
vi.mock('@/lib/api/use-app-api', () => {
  const client = { put: () => Promise.resolve({}) };
  const getClient = () => Promise.resolve(client);
  return { useAppApiClient: () => ({ getClient }) };
});
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  gridViewQueryKey: (gridName: string) => ['settings', 'grid-view', gridName],
}));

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
  phone: string;
  city: string;
  starred: boolean;
}

const columns: GridColumnDef<Row>[] = [
  { id: 'name', name: 'Name', type: 'company', width: 200, visible: true, favoriteField: 'starred', getValue: (r) => r.name },
  { id: 'phone', name: 'Phone', type: 'text', width: 150, visible: true, getValue: (r) => r.phone },
  { id: 'city', name: 'City', type: 'location', width: 150, visible: true, getValue: (r) => r.city },
];

const config: EntityGridConfig<Row> = {
  entityName: 'Company',
  entityNamePlural: 'Companies',
  columns,
  getEntityId: (r) => r.id,
  getEntityName: (r) => r.name,
};

const actions: EntityGridActions<Row> = {
  onUpdateEntity: () => Promise.resolve({ success: true }),
  onDeleteEntity: () => Promise.resolve({ success: true }),
};

const rows: Row[] = [
  { id: 'a', name: 'Acme', phone: '', city: '', starred: false },
  { id: 'b', name: 'Beta', phone: '555', city: 'Utrecht', starred: true },
];

function renderGrid() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <GridProvider config={config} actions={actions} entities={rows}>
        <GridTable />
      </GridProvider>
    </QueryClientProvider>,
  );
}

describe('entity grid accessible names', () => {
  it('names the select-all checkbox in the header', () => {
    renderGrid();
    expect(screen.getByRole('checkbox', { name: 'sweep.entities.selectAllRows' })).toBeInTheDocument();
  });

  it('names each row checkbox after the record', () => {
    renderGrid();
    expect(screen.getByRole('checkbox', { name: 'sweep.entities.selectRow:Acme' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'sweep.entities.selectRow:Beta' })).toBeInTheDocument();
  });

  it('names an empty editable cell "Set <column> for <name>"', () => {
    renderGrid();
    expect(screen.getByRole('button', { name: 'sweep.entities.setFieldForRecord:Phone|Acme' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'sweep.entities.setFieldForRecord:City|Acme' })).toBeInTheDocument();
  });

  it('leaves a filled cell named by its own text', () => {
    renderGrid();
    expect(screen.queryByRole('button', { name: 'sweep.entities.setFieldForRecord:Phone|Beta' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'sweep.entities.setFieldForRecord:City|Beta' })).toBeNull();
    expect(screen.getByRole('button', { name: '555' })).toBeInTheDocument();
  });

  it('labels the favourite star by its state', () => {
    renderGrid();
    expect(screen.getByRole('button', { name: 'sweep.entities.addToFavorites:Acme' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'sweep.entities.removeFromFavorites:Beta' })).toHaveAttribute('aria-pressed', 'true');
  });
});
