import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

vi.mock('@/components/object-panel', () => ({ useObjectPanel: () => ({ open: vi.fn() }), registerObjectPanel: vi.fn() }));
vi.mock('@/lib/crm/company-logo', () => ({ logoDomainForLead: vi.fn(), useRowsWithCompanyLogos: (rows: unknown) => rows }));
vi.mock('@/hooks/queries/use-welddata-queries', () => ({
  useAddLeads: () => ({ mutateAsync: vi.fn() }),
  useConvertSearchLeads: () => ({ mutateAsync: vi.fn() }),
  useWelddataLists: () => ({ data: undefined }),
}));
vi.mock('@/components/entity-grid', () => ({
  EntityGrid: ({ config }: { config: { emptyTitle: string; emptyHint: string } }) => (
    <p>{`${config.emptyTitle} | ${config.emptyHint}`}</p>
  ),
}));
vi.mock('./add-to-crm-list-dialog', () => ({ AddToCrmListDialog: () => null }));

import { WelddataSearchGrid } from './welddata-search-grid';

describe('a search without results', () => {
  it.each([
    ['idle', 'Find leads | Set your filters and run a search to find leads.'],
    ['searching', 'Searching for leads… |'],
    ['failed', 'The search failed | Press Search to try again.'],
    ['done', 'No leads found | Adjust your filters and try again.'],
  ] as const)('says why while it is %s', (state, text) => {
    render(
      <I18nProvider initialLanguage="en">
        <WelddataSearchGrid state={state} rows={[]} kind="person" />
      </I18nProvider>,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
