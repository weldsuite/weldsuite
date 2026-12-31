import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FormDetail } from '@weldsuite/app-api-client/schemas/weldforms';
import { en } from '@weldsuite/i18n/locales/en';

// Whole pages, clicked through: more than the default five seconds on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const api = vi.hoisted(() => ({
  columns: vi.fn(),
  versions: vi.fn(),
  version: vi.fn(),
  responses: vi.fn(),
  bulkDeleteResponses: vi.fn(),
  exportResponses: vi.fn(),
}));
const sheets = vi.hoisted(() => ({ available: false, pending: false, open: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), loading: vi.fn(() => 'toast_1') } }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ weldforms: api }) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('./response-drawer', () => ({
  ResponseDrawer: ({ responseId, onClose }: { responseId: string | null; onClose: () => void }) =>
    responseId && (
      <button type="button" onClick={onClose}>
        the drawer of {responseId}
      </button>
    ),
}));
vi.mock('./use-open-in-sheets', () => ({ useOpenInSheets: () => sheets }));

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

function setup(scope: ResultsScope = {}, shown: FormDetail = form) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  render(<ResponsesList form={shown} scope={scope} />, { wrapper });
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

describe('the table of responses', () => {
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  const COLUMNS = [
    { key: 'number', blockId: null, label: 'Number', type: 'number' },
    { key: 'status', blockId: null, label: 'Status', type: 'text' },
    { key: 'submittedAt', blockId: null, label: 'Submitted', type: 'date' },
    { key: 'duration', blockId: null, label: 'Time taken', type: 'number' },
    { key: 'score', blockId: null, label: 'Score', type: 'number' },
    { key: 'b_1', blockId: 'b_1', label: 'Topic', type: 'short_text' },
    { key: 'email', blockId: null, label: 'Email', type: 'text' },
    { key: 'country', blockId: null, label: 'Country', type: 'text' },
  ];
  const row = (id: string, number: number, more: object = {}) => ({
    id,
    number,
    versionId: 'fve_1',
    status: 'completed',
    abandoned: false,
    submittedAt: '2026-03-02T10:00:00Z',
    durationMs: 84_000,
    score: 8,
    answers: { b_1: `Topic ${number}` },
    respondentEmail: null,
    respondent: null,
    metadata: { country: 'NL' },
    hidden: {},
    ...more,
  });
  const trr = tr.responses;
  const cells = (name: RegExp) => within(screen.getByRole('row', { name })).getAllByRole('cell').map((cell) => cell.textContent);
  const headings = () => screen.getAllByRole('columnheader').map((heading) => heading.textContent).filter(Boolean);
  const tick = (number: number) => user.click(screen.getByRole('checkbox', { name: trr.selectRow.replace('{number}', String(number)) }));

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(toast.loading).mockReturnValue('toast_1');
    window.localStorage.clear();
    Object.assign(sheets, { available: false, pending: false });
    api.columns.mockResolvedValue({ data: COLUMNS });
    api.versions.mockResolvedValue({ data: [] });
    api.version.mockResolvedValue({ data: { definition: { blocks: [] } } });
    api.responses.mockResolvedValue(
      page([row('fre_1', 1), row('fre_2', 2, { status: 'in_progress', submittedAt: null, durationMs: null, score: null, answers: {} }), row('fre_3', 3, { status: 'in_progress', abandoned: true })]),
    );
  });

  it('shows every kind of value in its own way, and a dash for what is not there', async () => {
    setup();
    await screen.findByRole('table');
    expect(cells(/Topic 1/)).toEqual(['', '#1', trr.completed, expect.stringMatching(/2026/), '1m 24s', '8', 'Topic 1', en.weldformsResults.common.noValue, '']);
    expect(cells(/#2/)).toEqual(['', '#2', trr.inProgress, '–', '–', '–', '–', '–', trr.partial].map((text) => (text === '–' ? en.weldformsResults.common.noValue : text)));
    expect(cells(/Topic 3/).at(-1)).toBe(trr.abandoned);
  });

  it('opens a response by a click or by Enter, and not by ticking it', async () => {
    setup();
    await user.click(await screen.findByText('Topic 1'));
    await user.click(screen.getByRole('button', { name: 'the drawer of fre_1' }));
    fireEvent.keyDown(screen.getByRole('row', { name: /Topic 3/ }), { key: 'Enter' });
    await user.click(screen.getByRole('button', { name: 'the drawer of fre_3' }));
    await tick(1);
    expect(screen.queryByRole('button', { name: /the drawer/ })).not.toBeInTheDocument();
  });

  it('starts with the first seven columns, and remembers the ones that were chosen', async () => {
    setup();
    await screen.findByRole('table');
    expect(headings()).toHaveLength(7);
    await user.click(screen.getByRole('button', { name: trr.columns }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: trr.meta.country }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: trr.meta.score }));
    await user.keyboard('{Escape}');
    expect(headings()).toContain(trr.meta.country);
    expect(headings()).not.toContain(trr.meta.score);
    const stored = () => window.localStorage.getItem('weldforms:response-columns:frm_1');
    expect(JSON.parse(stored()!)).toEqual(['number', 'status', 'submittedAt', 'duration', 'b_1', 'email', 'country']);

    await user.click(screen.getByRole('button', { name: trr.columns }));
    await user.click(await screen.findByRole('menuitem', { name: trr.resetColumns }));
    expect(stored()).toBeNull();
    expect(headings()).toContain(trr.meta.score);
  });

  it('ignores remembered columns it cannot read', async () => {
    window.localStorage.setItem('weldforms:response-columns:frm_1', 'not json');
    setup();
    await screen.findByRole('table');
    expect(headings()).toHaveLength(7);
  });

  it('deletes the ticked responses after asking', async () => {
    api.bulkDeleteResponses.mockResolvedValue({});
    setup();
    await screen.findByRole('table');
    await user.click(screen.getByRole('checkbox', { name: trr.selectAll }));
    await tick(2);
    await user.click(screen.getByRole('button', { name: trr.deleteSelected.replace('{count}', '2') }));
    await user.click(await screen.findByRole('button', { name: en.weldformsResults.common.delete }));
    await waitFor(() => expect(api.bulkDeleteResponses).toHaveBeenCalledWith('frm_1', { ids: ['fre_1', 'fre_3'] }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(trr.bulkDeleteDone));
    expect(screen.queryByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
  });

  it('keeps them ticked when deleting fails', async () => {
    api.bulkDeleteResponses.mockRejectedValue(new Error('offline'));
    setup();
    await screen.findByRole('table');
    await tick(1);
    await user.click(screen.getByRole('button', { name: trr.deleteSelected.replace('{count}', '1') }));
    await user.click(await screen.findByRole('button', { name: en.weldformsResults.common.delete }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: trr.deleteSelected.replace('{count}', '1') })).toBeInTheDocument();
  });

  it('exports what the page and the list are narrowed to', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:1');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    api.exportResponses.mockResolvedValue({ ok: true, headers: new Headers(), blob: () => Promise.resolve(new Blob(['a'])) });
    setup({ versionId: 'fve_1' });
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: trr.export }));
    await user.click(await screen.findByRole('menuitem', { name: trr.exportCsv }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(trr.exported, { id: 'toast_1' }));
    expect(api.exportResponses).toHaveBeenCalledWith('frm_1', { versionId: 'fve_1', format: 'csv' });

    api.exportResponses.mockResolvedValue({ ok: false, status: 500 });
    await user.click(screen.getByRole('button', { name: trr.export }));
    await user.click(await screen.findByRole('menuitem', { name: trr.exportXlsx }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.any(String), { id: 'toast_1' }));
  });

  it('sorts on the server', async () => {
    setup();
    await screen.findByRole('table');
    fireEvent.keyDown(screen.getAllByRole('combobox', { name: trr.sort }).at(-1)!, { key: 'Enter' });
    await user.click(await screen.findByRole('option', { name: trr.sorts.score_desc }));
    await waitFor(() => expect(api.responses).toHaveBeenLastCalledWith('frm_1', expect.objectContaining({ sort: 'score_desc' })));
  });

  it('loads the next responses under the ones that are there', async () => {
    api.responses.mockResolvedValueOnce({ data: [row('fre_1', 1)], pagination: { totalCount: null, hasMore: true, cursor: 'c_1' } });
    api.responses.mockResolvedValueOnce({ data: [row('fre_4', 4)], pagination: { totalCount: null, hasMore: false, cursor: null } });
    setup();
    expect(await screen.findByText(trr.showingNoTotal.replace('{shown}', '1'))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.weldformsResults.common.loadMore }));
    expect(await screen.findByText('Topic 4')).toBeInTheDocument();
    expect(screen.getByText('Topic 1')).toBeInTheDocument();
    expect(api.responses).toHaveBeenLastCalledWith('frm_1', expect.objectContaining({ cursor: 'c_1' }));
    expect(screen.queryByRole('button', { name: en.weldformsResults.common.loadMore })).not.toBeInTheDocument();
  });

  it('clears a search that finds nothing', async () => {
    api.responses.mockImplementation((_id: string, { q }: { q?: string }) => Promise.resolve(page(q ? [] : [row('fre_1', 1)])));
    setup();
    await screen.findByRole('table');
    fireEvent.change(searchBox(), { target: { value: 'zzz' } });
    await user.click(await screen.findByRole('button', { name: trr.clearFilters }));
    expect(await screen.findByText('Topic 1')).toBeInTheDocument();
  });

  it('says that nobody answered yet', async () => {
    api.responses.mockResolvedValue(page([]));
    setup();
    expect(await screen.findByText(trr.emptyTitle)).toBeInTheDocument();
  });

  it('can be tried again when the columns did not load', async () => {
    api.columns.mockRejectedValue(new Error('offline'));
    setup();
    const alert = await screen.findByRole('alert');
    api.columns.mockResolvedValue({ data: COLUMNS });
    await user.click(within(alert).getByRole('button'));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('only offers what this person may do, and WeldSheets where it is installed', async () => {
    sheets.available = true;
    setup({}, { ...form, permissions: { deleteResponses: false, exportResponses: false } } as unknown as FormDetail);
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: trr.export })).not.toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: trr.selectAll })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: tr.openInSheets }));
    expect(sheets.open).toHaveBeenCalledOnce();
  });
});
