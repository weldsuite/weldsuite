import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityGrid } from './entity-grid';
import type { EntityGridConfig } from './types';

interface Row {
  id: string;
}

const grid = vi.hoisted(() => ({
  desktop: true,
  config: { statusNoun: 'people' },
  entities: [] as Array<{ id: string }>,
  filteredEntities: [] as Array<{ id: string }>,
  pagination: undefined as { total?: number; totalCount?: number; totalPages: number } | undefined,
  state: { selectedRows: new Set<string>(), isDeleting: false },
}));

vi.mock('@/lib/desktop-chrome', () => ({ desktopChrome: () => (grid.desktop ? 'windows' : null) }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('./context', () => ({
  GridProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useGridContext: () => ({ ...grid, setSelectedRows: vi.fn(), setIsDeleting: vi.fn() }),
}));
vi.mock('./components', () => ({
  GridToolbar: () => null,
  GridTable: () => null,
  GridSelectionBar: () => null,
  GridPagination: () => null,
}));
vi.mock('@/components/object-panel/use-object-panel-navigation', () => ({
  useObjectPanelNavigationReporter: () => undefined,
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const format = (template: string, params: Record<string, unknown>) =>
    template.replace(/\{(\w+)\}/g, (_match, key: string) => String(params[key]));
  return { useI18n: () => ({ t: en, format }) };
});

const rows = (count: number): Row[] => Array.from({ length: count }, (_, index) => ({ id: String(index) }));

const config: EntityGridConfig<Row> = {
  entityName: 'Person',
  entityNamePlural: 'People',
  columns: [],
  getEntityId: (row) => row.id,
  getEntityName: (row) => row.id,
};
const done = () => Promise.resolve({ success: true });

function statusLine(hasMore = false): string | null | undefined {
  render(<EntityGrid config={config} actions={{ onUpdateEntity: done, onDeleteEntity: done }} entities={grid.entities} hasMore={hasMore} />);
  return screen.queryByTestId('desktop-status-bar')?.textContent;
}

describe('EntityGrid status line', () => {
  beforeEach(() => {
    grid.desktop = true;
    grid.entities = grid.filteredEntities = rows(20);
    grid.pagination = undefined;
    grid.state.selectedRows = new Set();
  });

  it('is only there in the desktop app', () => {
    grid.desktop = false;
    expect(statusLine()).toBeUndefined();
  });

  it('counts every row the server has, and the selected ones', () => {
    grid.pagination = { total: 140, totalPages: 7 };
    grid.state.selectedRows = new Set(['1', '2']);
    expect(statusLine(true)).toBe('140 people, 2 selected');
  });

  it('says there is more when the server gives no total', () => {
    expect(statusLine(true)).toBe('20+ people');
  });

  it('counts what the toolbar’s filters leave', () => {
    grid.pagination = { total: 140, totalPages: 7 };
    grid.filteredEntities = rows(3);
    expect(statusLine()).toBe('3 people');
  });
});
