import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { loadLocale } from '@weldsuite/i18n/locales';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { ReactNode } from 'react';
import { PeopleGrid } from './people-grid';

interface CapturedConfig {
  createButtonLabel: string;
  searchPlaceholder: string;
  columns: { id: string; name: string; selectConfig?: Record<string, { label: string }> }[];
}

const captured = vi.hoisted(() => ({ config: undefined as unknown }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/components/entity-grid', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  EntityGrid: (props: { config: unknown }) => {
    captured.config = props.config;
    return null;
  },
}));
vi.mock('@/components/entity-grid/components/grid-skeleton', () => ({ EntityGridSkeleton: () => null }));
vi.mock('@/hooks/queries/use-people-queries', () => ({
  useUpdatePerson: () => ({ mutateAsync: vi.fn() }),
  useDeletePerson: () => ({ mutateAsync: vi.fn() }),
  useExportPeople: () => ({ mutateAsync: vi.fn() }),
  useImportPeople: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/hooks/use-custom-fields', () => ({ useCustomFields: () => ({ data: [] }) }));
vi.mock('@/components/custom-fields/use-delete-attribute-dialog', () => ({
  useDeleteAttributeDialog: () => ({ requestDelete: vi.fn(), dialog: null }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useGridViewSettings: () => ({ data: undefined, isPending: false }),
}));
vi.mock('./quick-add-person-dialog', () => ({ QuickAddPersonDialog: () => null }));
vi.mock('@/components/import/import-entities-dialog', () => ({ ImportEntitiesDialog: () => null }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), useObjectPanelUrlSync: vi.fn() }));
vi.mock('@/app/weldcrm/components/use-crm-bulk-actions', () => ({
  useCrmBulkActions: () => ({ onAddToList: vi.fn(), onSendEmail: vi.fn(), availableLists: [] }),
}));

function renderGrid(ui: ReactNode, language: 'en' | 'nl') {
  return render(<I18nProvider initialLanguage={language}>{ui}</I18nProvider>);
}

// Dutch is a lazy bundle: have it in memory before the provider renders.
beforeAll(async () => {
  await loadLocale('nl');
});

afterEach(() => {
  cleanup();
  captured.config = undefined;
});

describe('PeopleGrid translations', () => {
  it('translates the column names, the buttons and the status labels by slug (nl)', () => {
    renderGrid(<PeopleGrid people={[]} totalCount={0} />, 'nl');
    const config = captured.config as CapturedConfig;

    expect(config.createButtonLabel).toBe(nl.crm.peopleGrid.newPerson);
    expect(config.searchPlaceholder).toBe(nl.crm.peopleGrid.searchPeople);
    expect(config.columns.find((c) => c.id === 'name')?.name).toBe(nl.crm.personColumns.name);
    const status = config.columns.find((c) => c.id === 'status');
    expect(status?.selectConfig?.active?.label).toBe(nl.crm.customerStatus.active);
    expect(status?.selectConfig?.churned?.label).toBe(nl.crm.customerStatus.churned);
  });

  it('keeps the English names in en', () => {
    renderGrid(<PeopleGrid people={[]} totalCount={0} />, 'en');
    const config = captured.config as CapturedConfig;

    expect(config.createButtonLabel).not.toBe(nl.crm.peopleGrid.newPerson);
    expect(config.columns.find((c) => c.id === 'tags')).toBeTruthy();
  });
});
