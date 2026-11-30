import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { EntityGridActions, EntityGridConfig } from './types';
import { EntityGrid } from './entity-grid';

const toolbar = vi.hoisted(() => ({
  props: [] as Array<{ searchPlaceholder?: string; createButtonLabel?: string }>,
}));

vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('./context', () => ({
  GridProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useGridContext: () => ({
    state: { selectedRows: new Set<string>(), isDeleting: false },
    setSelectedRows: vi.fn(),
    setIsDeleting: vi.fn(),
  }),
}));
vi.mock('./components', () => ({
  GridToolbar: (props: { searchPlaceholder?: string; createButtonLabel?: string }) => {
    toolbar.props.push(props);
    return <div data-testid="toolbar" />;
  },
  GridTable: () => null,
  GridSelectionBar: () => null,
  GridPagination: () => null,
}));
vi.mock('@/components/object-panel/use-object-panel-navigation', () => ({
  useObjectPanelNavigationReporter: () => undefined,
}));

interface Row {
  id: string;
}

const actions: EntityGridActions<Row> = {
  onUpdateEntity: () => Promise.resolve({ success: true }),
  onDeleteEntity: () => Promise.resolve({ success: true }),
};

function lastToolbarProps(config: Partial<EntityGridConfig<Row>>) {
  toolbar.props = [];
  const full: EntityGridConfig<Row> = {
    entityName: 'Company',
    // Empty, like a config without a plural: the grid falls back to name + "s".
    entityNamePlural: '',
    columns: [],
    getEntityId: (r) => r.id,
    getEntityName: (r) => r.id,
    ...config,
  };
  render(<EntityGrid config={full} actions={actions} entities={[]} />);
  return toolbar.props[toolbar.props.length - 1];
}

describe('EntityGrid toolbar labels', () => {
  it('prefers the config search placeholder and create label', () => {
    const props = lastToolbarProps({
      entityNamePlural: 'Companies',
      searchPlaceholder: 'Zoek bedrijven...',
      createButtonLabel: 'Nieuw bedrijf',
    });
    expect(props.searchPlaceholder).toBe('Zoek bedrijven...');
    expect(props.createButtonLabel).toBe('Nieuw bedrijf');
  });

  it('falls back to the lowercased plural', () => {
    const props = lastToolbarProps({ entityNamePlural: 'Companies' });
    expect(props.searchPlaceholder).toBe('Search companies...');
    expect(props.createButtonLabel).toBe('New company');
  });

  it('appends an s to the entity name when there is no plural', () => {
    expect(lastToolbarProps({}).searchPlaceholder).toBe('Search companys...');
  });
});
