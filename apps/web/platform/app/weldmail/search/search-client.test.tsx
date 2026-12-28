import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';

const state = vi.hoisted(() => ({ query: '', replace: vi.fn(), search: vi.fn() }));

vi.mock('@/lib/router', () => ({
  Link: () => null,
  useRouter: () => state,
  useSearchParams: () => new URLSearchParams(state.query),
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/hooks/use-debounce', () => ({ useDebounce: <T,>(value: T) => value }));
vi.mock('@/hooks/queries/use-mail-search-queries', () => ({
  useMailSearch: (query: string, filters: object) => {
    state.search(query, filters);
    return { data: undefined, isLoading: false, isError: false };
  },
}));

import { SearchClient } from './search-client';

const show = () => render(<I18nProvider><SearchClient /></I18nProvider>);

beforeEach(() => {
  vi.clearAllMocks();
  state.query = '';
});

describe('the mail search', () => {
  it('opens the search that is in the address, as after going back from a mail', () => {
    state.query = 'q=invoice&attachments=1';
    show();
    expect(screen.getByRole('textbox')).toHaveValue('invoice');
    expect(screen.getByRole('button', { name: 'Has attachments' })).toHaveAttribute('aria-pressed', 'true');
    expect(state.search).toHaveBeenLastCalledWith('invoice', { hasAttachments: true, isStarred: false });
    expect(state.replace).not.toHaveBeenCalled();
  });

  it('puts what is searched for in the address', () => {
    show();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'invoice' } });
    expect(state.replace).toHaveBeenLastCalledWith(expect.stringContaining('q=invoice'));
  });
});
