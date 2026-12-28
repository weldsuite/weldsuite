/** Find Leads: the filters sit beside the results, or in a sheet where both do not fit (TASK-883). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({ narrow: true, search: vi.fn(), fetchNextPage: vi.fn(), refetch: vi.fn() }));
vi.mock('@/hooks/use-media-query', () => ({ useMediaQuery: () => env.narrow }));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/components/entity-grid', () => ({ SearchIconButton: () => <span>search box</span> }));
vi.mock('@/hooks/queries/use-welddata-queries', () => ({
  useInfiniteSearchLeads: (params: unknown) => {
    env.search(params);
    return {
      data: params ? { pages: [{ rows: [{ id: '1' }, { id: '2' }], total: 2 }] } : undefined,
      isFetching: false,
      isError: false,
      hasNextPage: true,
      isFetchingNextPage: false,
      fetchNextPage: env.fetchNextPage,
      refetch: env.refetch,
    };
  },
}));
vi.mock('./components/filter-panel', () => ({
  FilterPanel: ({ onChange, onClear, onExcludeListIdsChange }: { onChange: (id: string, v: string[]) => void; onClear: () => void; onExcludeListIdsChange: (ids: string[]) => void }) => (
    <>
      <button onClick={() => onChange('title', ['Director'])}>pick title</button>
      <button onClick={() => onExcludeListIdsChange(['l1'])}>exclude list</button>
      <button onClick={onClear}>clear</button>
    </>
  ),
}));
vi.mock('./components/welddata-search-grid', () => ({
  WelddataSearchGrid: ({ toolbarActions }: { toolbarActions?: ReactNode }) => <div data-testid="grid">{toolbarActions}</div>,
}));

import WelddataFindLeadsPage from './page';

const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <WelddataFindLeadsPage />
    </I18nProvider>,
  );
const lastSearch = () => env.search.mock.lastCall![0] as { filters: unknown; keyword?: string } | null;

beforeEach(() => {
  env.narrow = true;
  env.search.mockClear();
});

describe('Find Leads on a narrow screen', () => {
  it('picks filters in a sheet, searches and shows the results', async () => {
    const user = userEvent.setup();
    mount();
    expect(screen.queryByRole('button', { name: 'pick title' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.click(screen.getByRole('button', { name: 'pick title' }));
    await user.click(screen.getByRole('button', { name: 'exclude list' }));
    await user.click(screen.getByRole('button', { name: 'Search' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(lastSearch()!.filters).toEqual([{ filterId: 'title', values: ['Director'] }]);
    expect(screen.getByRole('button', { name: 'Filters (2)' })).toBeInTheDocument();
    expect(screen.getByText(/2 results/)).toBeInTheDocument();
  });

  it('searches again when the same search is asked for twice', async () => {
    const user = userEvent.setup();
    mount();
    const box = screen.getByRole('searchbox');
    await user.type(box, 'acme{Enter}');
    expect(env.refetch).not.toHaveBeenCalled();
    await user.type(box, '{Enter}');
    expect(env.refetch).toHaveBeenCalledOnce();
    await user.type(box, ' bikes{Enter}');
    expect(env.refetch).toHaveBeenCalledOnce();
    expect(lastSearch()!.keyword).toBe('acme bikes');
  });

  it('searches for a word with Enter', async () => {
    const user = userEvent.setup();
    mount();
    await user.type(screen.getByRole('searchbox'), 'acme{Enter}');
    expect(lastSearch()).not.toBeNull();
  });

  it('counts no filters after they are cleared', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    await user.click(screen.getByRole('button', { name: 'exclude list' }));
    await user.click(screen.getByRole('button', { name: 'clear' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('button', { name: 'Filters' })).toBeInTheDocument();
  });
});

describe('Find Leads on a wide screen', () => {
  it('keeps the filters beside the results and the search in the toolbar', async () => {
    env.narrow = false;
    const user = userEvent.setup();
    mount();
    expect(screen.queryByRole('button', { name: /^Filters/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'pick title' }));
    await user.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByTestId('grid')).toHaveTextContent('2 results');
  });
});
