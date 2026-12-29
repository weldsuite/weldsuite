import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { loadLocale } from '@weldsuite/i18n/locales';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { ReactNode } from 'react';
import type { EntityGridActions, GridColumnDef } from '@/components/entity-grid';
import type { Company } from '@/hooks/queries/use-companies-queries';
import { CompaniesGrid } from './companies-grid';

interface CapturedConfig {
  createButtonLabel: string;
  searchPlaceholder: string;
  columns: {
    id: string;
    name: string;
    options?: string[];
    getValue?: (company: { displayName: string }) => unknown;
  }[];
}

const captured = vi.hoisted(() => ({
  config: undefined as unknown,
  actions: undefined as unknown,
  exported: vi.fn(),
  exportToCSV: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@tanstack/react-query', () => ({ useQuery: () => ({ data: undefined }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/components/entity-grid', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  EntityGrid: (props: { config: unknown; actions: unknown }) => {
    captured.config = props.config;
    captured.actions = props.actions;
    return null;
  },
}));
vi.mock('@/components/entity-grid/utils/export-utils', () => ({ exportToCSV: captured.exportToCSV, exportToExcel: vi.fn() }));
vi.mock('@/components/entity-grid/components/grid-skeleton', () => ({ EntityGridSkeleton: () => null }));
vi.mock('@/hooks/queries/use-companies-queries', () => ({
  useUpdateCompany: () => ({ mutateAsync: vi.fn() }),
  useDeleteCompany: () => ({ mutateAsync: vi.fn() }),
  useExportCompanies: () => ({ mutateAsync: captured.exported }),
  useImportCompanies: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/hooks/use-custom-fields', () => ({ useCustomFields: () => ({ data: [] }) }));
vi.mock('@/components/custom-fields/use-delete-attribute-dialog', () => ({
  useDeleteAttributeDialog: () => ({ requestDelete: vi.fn(), dialog: null }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useGridViewSettings: () => ({ data: undefined, isPending: false }),
  useCreateCustomField: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/app/settings/custom-fields/field-definition-dialog', () => ({ FieldDefinitionDialog: () => null }));
vi.mock('@/hooks/queries/use-weldcrm-customer-statuses', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  useCustomerStatusOptions: () => ({ options: [{ value: 'active', label: 'Active', color: 'green' }] }),
}));
vi.mock('./quick-add-company-dialog', () => ({ QuickAddCompanyDialog: () => null }));
vi.mock('@/components/objects/company/use-company-delete-guard', () => ({
  useCompanyDeleteGuard: () => ({
    describeBulkDelete: (ids: string[], nameOf: (id: string) => string | undefined) => Promise.resolve(ids.map(nameOf).join(', ')),
  }),
}));
vi.mock('@/components/import/import-entities-dialog', () => ({ ImportEntitiesDialog: () => null }));
vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), useObjectPanelUrlSync: vi.fn() }));
vi.mock('@/lib/crm/company-logo', () => ({
  logoDomainForCompany: vi.fn(),
  useRowsWithCompanyLogos: (rows: unknown[]) => rows,
}));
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

describe('CompaniesGrid translations', () => {
  it('translates the column names, buttons and the unnamed-company placeholder (nl)', () => {
    renderGrid(<CompaniesGrid companies={[]} totalCount={0} />, 'nl');
    const config = captured.config as CapturedConfig;

    expect(config.createButtonLabel).toBe(nl.crm.companiesGrid.newCompany);
    expect(config.searchPlaceholder).toBe(nl.crm.companiesGrid.searchCompanies);
    const name = config.columns.find((c) => c.id === 'name');
    expect(name?.name).toBe(nl.crm.companyColumns.name);
    expect(name?.getValue?.({ displayName: 'Unnamed Company' })).toBe(nl.crm.companiesGrid.unnamedCompany);
    expect(name?.getValue?.({ displayName: 'Acme' })).toBe('Acme');
    expect(config.columns.find((c) => c.id === 'status')?.options).toEqual(['active']);
  });
});

describe('exporting the companies', () => {
  it('writes the rows the filter leaves and the columns shown, without the computed ones', async () => {
    captured.exported.mockResolvedValue([
      { id: 'c1', displayName: 'Acme' },
      { id: 'c2', displayName: 'Beta' },
    ]);
    renderGrid(<CompaniesGrid companies={[]} totalCount={2} />, 'en');
    const name = { id: 'name', name: 'Company' };
    await (captured.actions as EntityGridActions<Company>).onExportCSV!({
      columns: [name, { id: 'team', name: 'Team' }] as unknown as GridColumnDef<Company>[],
      filterRows: (rows) => rows.filter((row) => row.displayName === 'Beta'),
      filterFields: ['name'],
    });
    const [rows, columns] = captured.exportToCSV.mock.calls[0] as [Company[], unknown[]];
    expect(rows.map((row) => row.id)).toEqual(['c2']);
    expect(columns).toEqual([name]);
  });

  it('exports the loaded companies only when a filter is on a computed column', async () => {
    captured.exportToCSV.mockClear();
    captured.exported.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);
    renderGrid(<CompaniesGrid companies={[{ id: 'c1' } as Company]} totalCount={2} />, 'en');
    await (captured.actions as EntityGridActions<Company>).onExportCSV!({
      columns: [],
      // "Team is empty" would hold for every company whose team is not loaded.
      filterRows: (rows) => rows,
      filterFields: ['team'],
    });
    expect((captured.exportToCSV.mock.calls[0]![0] as Company[]).map((row) => row.id)).toEqual(['c1']);
  });
});

describe('deleting several companies', () => {
  const describeDelete = () => (captured.actions as EntityGridActions<Company>).describeBulkDelete;

  it('names them in the one question that is asked', async () => {
    renderGrid(<CompaniesGrid companies={[{ id: 'c1', displayName: 'Acme' } as Company]} totalCount={1} />, 'en');
    expect(await describeDelete()!(['c1'])).toBe('Acme');
  });

  it('says nothing about deals when they only leave a list', () => {
    const listContext = { listId: 'l1', listName: 'VIPs', removeMember: vi.fn() };
    renderGrid(<CompaniesGrid companies={[]} totalCount={0} listContext={listContext} />, 'en');
    expect(describeDelete()).toBeUndefined();
  });
});
