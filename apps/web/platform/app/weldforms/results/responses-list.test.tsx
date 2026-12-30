import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { en } from '@weldsuite/i18n/locales/en';

const api = vi.hoisted(() => ({ columns: vi.fn(), versions: vi.fn(), version: vi.fn(), responses: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ weldforms: api }) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('./response-drawer', () => ({ ResponseDrawer: () => null }));
vi.mock('./use-open-in-sheets', () => ({ useOpenInSheets: () => ({ available: false, pending: false, open: () => undefined }) }));

import type { ResultsScope } from './filters';
import { ResponsesList } from './responses-list';

const tr = en.weldformsResults.results;
const form = {
  id: 'frm_1',
  definition: { blocks: [] },
  permissions: { deleteResponses: true, exportResponses: true },
} as unknown as FormDetail;

const response = { id: 'fre_1', number: 1, versionId: 'fve_1', status: 'completed', answers: {}, abandoned: false };
const page = (rows: unknown[]) => ({ data: rows, pagination: { totalCount: rows.length, hasMore: false, cursor: null } });

function setup(scope: ResultsScope = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<ResponsesList form={form} scope={scope} />, { wrapper });
}

/** The one of the wide toolbar; the phone's is hidden there. */
const searchBox = () => screen.getAllByPlaceholderText(tr.responses.searchPlaceholder).at(-1)!;

describe('ResponsesList', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.columns.mockResolvedValue({ data: [{ key: 'b_1', blockId: 'b_1', label: 'Topic', type: 'short_text' }] });
    api.versions.mockResolvedValue({ data: [] });
    api.version.mockResolvedValue({ data: { definition: { blocks: [] } } });
    // The first list answers; every search or filter after it stays under way.
    api.responses.mockResolvedValueOnce(page([response])).mockReturnValue(new Promise(() => undefined));
  });

  it('keeps the search box, its cursor and the answers while a search loads', async () => {
    setup();
    await screen.findByText(tr.responses.showing.replace('{shown}', '1').replace('{total}', '1'));
    const box = searchBox();
    act(() => box.focus());
    fireEvent.change(box, { target: { value: 'sup' } });
    await waitFor(() => expect(api.responses).toHaveBeenCalledTimes(2));
    expect(box).toBeInTheDocument();
    expect(box).toHaveFocus();
    expect(screen.getByRole('table')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'support' } });
    expect(box).toHaveValue('support');
  });

  it('says so in place of the answers when a search fails, with the search box still there', async () => {
    api.responses.mockReset();
    api.responses.mockResolvedValueOnce(page([response])).mockRejectedValue(new Error('503'));
    setup();
    await screen.findByRole('table');
    const box = searchBox();
    fireEvent.change(box, { target: { value: 'sup' } });
    expect(await screen.findByText(en.weldformsResults.common.loadFailed)).toBeInTheDocument();
    expect(box).toHaveValue('sup');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const before = api.responses.mock.calls.length;
    fireEvent.click(screen.getByRole('alert').querySelector('button')!);
    await waitFor(() => expect(api.responses.mock.calls.length).toBeGreaterThan(before));
  });

  it('keeps the filter window open while a filter loads', async () => {
    setup();
    fireEvent.click(await screen.findByRole('button', { name: tr.responses.filters }));
    fireEvent.click(await screen.findByRole('button', { name: tr.filters.addAnswerFilter }));
    const value = await screen.findByPlaceholderText(tr.filters.valuePlaceholder);
    fireEvent.change(value, { target: { value: 's' } });
    await waitFor(() => expect(api.responses.mock.calls.length).toBeGreaterThan(1));
    expect(value).toBeInTheDocument();
    fireEvent.change(value, { target: { value: 'support' } });
    expect(value).toHaveValue('support');
  });

  it('unticks an answer that a search hides, so deleting never takes it along', async () => {
    api.responses.mockReset();
    api.responses.mockResolvedValueOnce(page([response, { ...response, id: 'fre_2', number: 2 }])).mockResolvedValue(page([{ ...response, id: 'fre_2', number: 2 }]));
    setup();
    fireEvent.click(await screen.findByRole('checkbox', { name: tr.responses.selectRow.replace('{number}', '1') }));
    expect(screen.getByRole('button', { name: tr.responses.deleteSelected.replace('{count}', '1') })).toBeInTheDocument();
    fireEvent.change(searchBox(), { target: { value: 'sup' } });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: tr.responses.selectRow.replace('{number}', '1') })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
  });

  it('asks for the period and the version of the page, and says so when nothing falls in it', async () => {
    api.responses.mockReset();
    api.responses.mockResolvedValue(page([]));
    setup({ from: '2026-03-01T00:00:00.000Z', versionId: 'fve_1' });
    expect(await screen.findByText(tr.responses.noResultsTitle)).toBeInTheDocument();
    expect(api.responses).toHaveBeenCalledWith('frm_1', expect.objectContaining({ from: '2026-03-01T00:00:00.000Z', versionId: 'fve_1' }));
    // Nothing of the list's own narrows it, so there is nothing to clear.
    expect(screen.queryByRole('button', { name: tr.responses.clearFilters })).not.toBeInTheDocument();
  });
});
