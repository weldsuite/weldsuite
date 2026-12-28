import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import type { ActiveFilter } from '@/components/entity-list';

const tl = en.settings.legalEntities;

const m = vi.hoisted(() => ({
  entities: [] as unknown[],
  canCreate: true,
  lastQuery: undefined as unknown,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: strings, language: 'en' }) };
});
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({}), useNavigate: () => vi.fn() }));
vi.mock('@weldsuite/permissions/react', () => ({
  useCan: (permission: string) => (permission === 'legal_entities:create' ? m.canCreate : true),
}));
vi.mock('@/hooks/queries/use-legal-entities-queries', () => ({
  useLegalEntities: (query: unknown) => {
    m.lastQuery = query;
    return { data: m.entities, isLoading: false, error: null, refetch: vi.fn() };
  },
}));
vi.mock('./create-dialog', () => ({
  CreateLegalEntityDialog: ({ open }: { open: boolean }) => (open ? <p>create dialog</p> : null),
}));
vi.mock('./legal-forms', () => ({ useLegalFormLabel: () => (code: string) => (code === 'bv' ? 'Private limited company' : code) }));
// The Filter menu, reduced to a button that filters on archived entities.
vi.mock('@/components/entity-list', () => ({
  FilterPills: ({ onFiltersChange }: { onFiltersChange: (f: ActiveFilter[]) => void }) => (
    <button type="button" onClick={() => onFiltersChange([{ id: '1', field: 'status', operator: 'is', value: 'archived' }])}>
      archived only
    </button>
  ),
}));

import LegalEntitiesSettingsPage from './page';

const entity = (over: Record<string, unknown>) => ({
  id: 'le',
  name: 'Entity',
  legalName: null,
  entityType: null,
  jurisdictionCode: 'NL',
  baseCurrency: 'EUR',
  isActive: true,
  isDefault: false,
  enabledApps: [],
  ...over,
});

beforeEach(() => {
  m.canCreate = true;
  m.entities = [
    entity({ id: 'a', name: 'Acme Holding', legalName: 'Acme Holding B.V.', entityType: 'bv' }),
    entity({ id: 'b', name: 'Acme US', jurisdictionCode: 'US', baseCurrency: 'USD' }),
  ];
});

const shown = () => ['Acme Holding', 'Acme US'].filter((name) => screen.queryByText(name));

async function search(text: string) {
  await userEvent.click(screen.getByRole('button', { name: tl.searchPlaceholder }));
  await userEvent.type(screen.getByPlaceholderText(tl.searchPlaceholder), text);
}

describe('LegalEntitiesSettingsPage', () => {
  it('searches name, legal form, country and currency', async () => {
    render(<LegalEntitiesSettingsPage />);
    expect(shown()).toEqual(['Acme Holding', 'Acme US']);
    await search('usd');
    expect(shown()).toEqual(['Acme US']);
    await userEvent.clear(screen.getByPlaceholderText(tl.searchPlaceholder));
    await userEvent.type(screen.getByPlaceholderText(tl.searchPlaceholder), 'private limited');
    expect(shown()).toEqual(['Acme Holding']);
  });

  it('keeps the table and says so when a search finds nothing', async () => {
    render(<LegalEntitiesSettingsPage />);
    await search('nothing like this');
    expect(screen.getByText(tl.empty.archivedTitle)).toBeInTheDocument();
    expect(screen.getByText(tl.columns.name)).toBeInTheDocument();
  });

  it('keeps the table with one line when empty, and the add button in the toolbar', async () => {
    m.entities = [];
    render(<LegalEntitiesSettingsPage />);
    expect(screen.getByText(tl.empty.title)).toBeInTheDocument();
    expect(screen.getByText(tl.columns.name)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: tl.add }));
    expect(screen.getByText('create dialog')).toBeInTheDocument();
  });

  it('has no add button for someone who may not create entities', () => {
    m.canCreate = false;
    m.entities = [];
    render(<LegalEntitiesSettingsPage />);
    expect(screen.queryByRole('button', { name: tl.add })).toBeNull();
  });

  it('lists only archived entities under the archived filter', async () => {
    m.entities = [entity({ id: 'a', name: 'Acme Holding' }), entity({ id: 'c', name: 'Old Co', isActive: false })];
    render(<LegalEntitiesSettingsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'archived only' }));
    expect(m.lastQuery).toMatchObject({ includeArchived: true });
    expect(screen.getByText('Old Co')).toBeInTheDocument();
    expect(screen.queryByText('Acme Holding')).toBeNull();
  });

  it('says there are no archived entities when there are none', async () => {
    render(<LegalEntitiesSettingsPage />);
    await userEvent.click(screen.getByRole('button', { name: 'archived only' }));
    expect(screen.getByText(tl.empty.archivedTitle)).toBeInTheDocument();
  });
});
