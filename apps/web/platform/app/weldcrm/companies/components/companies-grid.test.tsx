import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { loadLocale } from '@weldsuite/i18n/locales';
import { nl } from '@weldsuite/i18n/locales/nl';
import type { ReactNode } from 'react';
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
vi.mock('@/hooks/queries/use-companies-queries', () => ({
  useUpdateCompany: () => ({ mutateAsync: vi.fn() }),
  useDeleteCompany: () => ({ mutateAsync: vi.fn() }),
  useExportCompanies: () => ({ mutateAsync: vi.fn() }),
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
  useCompanyDeleteGuard: () => ({ confirmDelete: vi.fn(), dialog: null }),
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
