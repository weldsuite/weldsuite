import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { EntityGrid } from './entity-grid';

const { push, replace, grid } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  grid: {
    search: undefined as ((value: string) => void) | undefined,
    note: undefined as (() => Promise<string | null>) | undefined,
  },
}));

vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams('page=3'),
}));
vi.mock('./context', () => ({
  GridProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useGridContext: () => ({ state: { selectedRows: new Set(['a', 'b']) }, setSelectedRows: vi.fn(), setIsDeleting: vi.fn() }),
}));
vi.mock('./components', () => ({
  GridToolbar: ({ onSearchChange }: { onSearchChange: (value: string) => void }) => {
    grid.search = onSearchChange;
    return null;
  },
  GridTable: () => null,
  GridSelectionBar: ({ describeBulkDelete }: { describeBulkDelete?: () => Promise<string | null> }) => {
    grid.note = describeBulkDelete;
    return null;
  },
  GridPagination: () => null,
}));
vi.mock('@/components/object-panel/use-object-panel-navigation', () => ({
  useObjectPanelNavigationReporter: () => undefined,
}));

const done = () => Promise.resolve({ success: true });
const show = (describeBulkDelete?: (ids: string[]) => Promise<string | null>) =>
  render(
    <EntityGrid
      config={{ entityName: 'Row', entityNamePlural: 'Rows', columns: [], getEntityId: () => '', getEntityName: () => '' }}
      actions={{ onUpdateEntity: done, onDeleteEntity: done, describeBulkDelete }}
      entities={[]}
    />,
  );

afterEach(() => vi.useRealTimers());

describe('EntityGrid', () => {
  it('replaces the address while someone searches, so Back leaves the list', () => {
    vi.useFakeTimers();
    show();
    act(() => grid.search?.('acme'));
    act(() => vi.advanceTimersByTime(300));
    expect(replace).toHaveBeenCalledWith('?search=acme');
    expect(push).not.toHaveBeenCalled();
  });

  it('asks about the selected rows before they are deleted', async () => {
    show((ids) => Promise.resolve(`about ${ids.join(' and ')}`));
    expect(await grid.note?.()).toBe('about a and b');
  });

  it('has nothing to ask without that action', () => {
    show();
    expect(grid.note).toBeUndefined();
  });
});
