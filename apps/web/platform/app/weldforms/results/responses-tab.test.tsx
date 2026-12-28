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

import { ResponsesTab } from './responses-tab';

const tr = en.weldformsResults.results;
const form = {
  id: 'frm_1',
  definition: { blocks: [] },
  permissions: { deleteResponses: true, exportResponses: true },
} as unknown as FormDetail;

const response = { id: 'fre_1', number: 1, versionId: 'fve_1', status: 'completed', answers: {}, abandoned: false };
const page = (rows: unknown[]) => ({ data: rows, pagination: { totalCount: rows.length, hasMore: false, cursor: null } });

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<ResponsesTab form={form} />, { wrapper });
}

describe('ResponsesTab', () => {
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
    const box = screen.getByRole('textbox', { name: tr.responses.searchPlaceholder });
    act(() => box.focus());
    fireEvent.change(box, { target: { value: 'sup' } });
    await waitFor(() => expect(api.responses).toHaveBeenCalledTimes(2));
    expect(box).toBeInTheDocument();
    expect(box).toHaveFocus();
    expect(screen.getByRole('table')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'support' } });
    expect(box).toHaveValue('support');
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
});
