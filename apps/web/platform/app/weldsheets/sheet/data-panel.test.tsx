import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { applyOp, dataTableOp, type DataTablePlace, type Op } from '@weldsuite/sheets-engine';
import type { SheetDataSource } from '@weldsuite/app-api-client/schemas/sheets';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ChatQueries } from '@/components/record-comments/__tests__/fake-chat';
import { installCanvas, newController } from '../editor/__tests__/harness';
import { DataPanel } from './data-panel';

const server = vi.hoisted(() => ({
  sources: [] as unknown[],
  failing: false,
  /** Refreshes answer with this error. */
  refreshError: null as string | null,
  permissions: ['companies:read', 'tickets:read', 'form_responses:read'],
  formsInstalled: true,
  forms: [{ id: 'frm_1', title: 'Feedback' }] as { id: string; title: string }[],
}));

const api = vi.hoisted(() => ({
  dataSources: vi.fn(),
  createDataSource: vi.fn(),
  updateDataSource: vi.fn(),
  refreshDataSource: vi.fn(),
  removeDataSource: vi.fn(),
  listForms: vi.fn(),
  getForm: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/api/use-app-api', () => {
  const client = { sheets: api, weldforms: { list: api.listForms, get: api.getForm } };
  return { useAppApi: () => client };
});
vi.mock('@weldsuite/permissions/react', async (original) => ({
  ...(await original<object>()),
  usePermissions: () => ({ can: (permission: string) => server.permissions.includes(permission) }),
}));
vi.mock('@/hooks/use-is-app-installed', () => ({ useIsAppInstalled: () => server.formsInstalled }));
vi.mock('@/lib/router', async (original) => ({
  ...(await original<object>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/weldsheets/sht_1',
  useSearchParams: () => new URLSearchParams(),
}));

const form = {
  id: 'frm_1',
  title: 'Feedback',
  definition: { blocks: [{ id: 'b_q1', type: 'short_text', title: 'Your name', properties: {} }], hidden: [] },
};

let next = 0;
function source(patch: Partial<SheetDataSource> = {}): SheetDataSource {
  next += 1;
  return {
    id: `sds_${next}`,
    sheetId: 'sht_1',
    objectType: 'companies',
    definition: { columns: ['name', 'email'], headers: ['Name', 'Email'], filters: [], limit: 1000 },
    refresh: 'manual',
    lastRefreshedAt: '2024-03-02T10:00:00Z',
    nextRefreshAt: null,
    lastError: null,
    rowCount: 2,
    createdById: 'user_me',
    createdAt: '2024-03-02T10:00:00Z',
    updatedAt: '2024-03-02T10:00:00Z',
    ...patch,
  } as SheetDataSource;
}

beforeAll(installCanvas);
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(server, { sources: [], failing: false, refreshError: null, permissions: ['companies:read', 'tickets:read', 'form_responses:read'], formsInstalled: true, forms: [{ id: 'frm_1', title: 'Feedback' }] });
  const check = () => {
    if (server.failing) throw new Error('offline');
  };
  const answer = (s: SheetDataSource) => ({ data: { source: { ...s, lastError: server.refreshError }, refreshed: !server.refreshError } });
  const list = () => server.sources as SheetDataSource[];
  api.dataSources.mockImplementation(async () => ({ data: [...list()] }));
  api.createDataSource.mockImplementation(async (_: string, input: Partial<SheetDataSource>) => {
    check();
    const made = source({ objectType: input.objectType, definition: input.definition as never, refresh: input.refresh });
    server.sources = [...list(), made];
    return answer(made);
  });
  api.updateDataSource.mockImplementation(async (_: string, id: string, patch: Partial<SheetDataSource>) => {
    check();
    server.sources = list().map((s) => (s.id === id ? { ...s, ...patch } : s));
    return answer(list().find((s) => s.id === id)!);
  });
  api.refreshDataSource.mockImplementation(async (_: string, id: string) => {
    check();
    return answer(list().find((s) => s.id === id)!);
  });
  api.removeDataSource.mockImplementation(async (_: string, id: string) => {
    check();
    server.sources = list().filter((s) => s.id !== id);
  });
  api.listForms.mockImplementation(async () => ({ data: server.forms }));
  api.getForm.mockImplementation(async () => {
    check();
    return { data: form };
  });
});

function open(sources: SheetDataSource[] = [], canEdit = true) {
  server.sources = sources;
  const ctl = newController();
  ctl.setReadOnly(!canEdit);
  /** A table's records reach the sheet, as its refresh writes them over the room. */
  const arrive = (id: string, at: DataTablePlace) => {
    const op = dataTableOp(ctl.engine, { id, at, header: ['Name', 'Email'], rows: [['Acme', 'a@acme.test'], ['Globex', 'g@globex.test']] }) as Op;
    applyOp(ctl.engine, op);
    act(() => ctl.remoteOp(op));
  };
  const place = (s: { id: string }, at: { row: number; col: number }) => arrive(s.id, { sheetId: ctl.activeSheetId, ...at });
  const onClose = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider initialLanguage="en">
      <ChatQueries>{children}</ChatQueries>
    </I18nProvider>
  );
  const show = () => render(<DataPanel sheetId="sht_1" controller={ctl} canEdit={canEdit} people={[{ id: 'user_me', name: 'Ada Lovelace' }]} onClose={onClose} />, { wrapper });
  const user = userEvent.setup();
  /** Picks an option of a select by its label. */
  const pick = async (label: string, option: string, at = 0) => {
    await user.click(screen.getAllByRole('combobox', { name: label })[at]!);
    await user.click(await screen.findByRole('option', { name: option }));
  };
  /** Picks an entry of the open table's menu. */
  const menu = async (item: string) => {
    await user.click(screen.getByRole('button', { name: 'Table actions' }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
  };
  /** Opens the first table of the list (its row is under a button). */
  const openRow = async () => user.click((await screen.findAllByRole('button', { name: 'View' }))[0]!);
  return { openRow, ctl, arrive, place, onClose, show, user, pick, menu, title: () => screen.getByRole('heading', { level: 2 }) };
}

describe('connecting a table', () => {
  it('starts with the usual columns of the first records you may read, on a new tab', async () => {
    const { ctl, arrive, show, user, title } = open();
    show();
    expect(await screen.findByText('No tables yet')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Add table' })[0]!);
    expect(title()).toHaveTextContent('Add table');
    expect(title()).toHaveFocus();
    expect(screen.getByText('Goes on a new tab, Companies.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add table' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 records listed'));
    expect(api.createDataSource).toHaveBeenCalledWith('sht_1', expect.objectContaining({ objectType: 'companies', refresh: 'manual', target: { newTab: 'Companies' } }));
    // Its first refresh reaches the workbook: the new tab opens with the table selected.
    const made = server.sources[0] as SheetDataSource;
    arrive(made.id, { newSheet: { id: 'tab_new', name: 'Companies' } });
    expect(ctl.activeSheetId).toBe('tab_new');
    expect(ctl.selection.ranges).toEqual([{ r1: 0, c1: 0, r2: 2, c2: 1 }]);
  });

  it('takes other columns, filters, an order, a limit and a schedule', async () => {
    const { show, user, pick } = open();
    show();
    await screen.findByText('No tables yet');
    await user.click(screen.getAllByRole('button', { name: 'Add table' })[0]!);
    await pick('Records', 'Tickets');
    await pick('Records', 'Companies');
    const headers = () => screen.getAllByRole<HTMLInputElement>('textbox', { name: /^Title of/ }).map((i) => i.value);
    expect(headers().slice(0, 2)).toEqual(['Name', 'Email']);
    await user.click(screen.getAllByRole('button', { name: 'Move down' })[0]!);
    expect(headers().slice(0, 2)).toEqual(['Email', 'Name']);
    await user.click(screen.getAllByRole('button', { name: 'Move up' })[1]!);
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[1]!);
    expect(headers()).not.toContain('Email');
    await pick('Add a column', 'Website');
    await user.clear(screen.getByRole('textbox', { name: 'Title of Website' }));
    await user.type(screen.getByRole('textbox', { name: 'Title of Website' }), 'Site');
    await pick('Add a filter', 'Name');
    await pick('Condition', 'Contains');
    await user.type(screen.getByRole('textbox', { name: 'Value' }), 'ac');
    await pick('Field', 'Website');
    await pick('Condition', 'Is empty');
    expect(screen.queryByRole('textbox', { name: 'Value' })).not.toBeInTheDocument();
    await pick('Order', 'Name');
    await pick('Direction', 'Descending');
    await user.clear(screen.getByRole('spinbutton', { name: 'At most' }));
    await user.type(screen.getByRole('spinbutton', { name: 'At most' }), '50');
    await pick('Refresh', 'Every day');
    await user.click(screen.getByRole('button', { name: 'Add table' }));
    await waitFor(() => expect(api.createDataSource).toHaveBeenCalled());
    const [, input] = api.createDataSource.mock.calls[0]!;
    expect(input).toMatchObject({ refresh: 'daily', definition: { filters: [{ field: 'website', op: 'empty' }], sort: { field: 'name', descending: true }, limit: 50 } });
    expect(input.definition.headers.at(-1)).toBe('Site');
    // Some 25 steps in one go: a busy runner needs more than the default five seconds.
  }, 20_000);

  it('can be put in no order again, lose its filter, and be given up', async () => {
    const { show, user, pick } = open();
    show();
    await screen.findByText('No tables yet');
    await user.click(screen.getAllByRole('button', { name: 'Add table' })[0]!);
    await pick('Order', 'Name');
    await pick('Order', 'Newest first');
    expect(screen.queryByRole('combobox', { name: 'Direction' })).not.toBeInTheDocument();
    await pick('Add a filter', 'Name');
    await user.click(screen.getAllByRole('button', { name: 'Remove' }).at(-1)!);
    expect(screen.queryByRole('combobox', { name: 'Condition' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('No tables yet')).toBeInTheDocument();
  });

  it('lists the responses of a form, with a column per question', async () => {
    const { show, user, pick } = open();
    show();
    await screen.findByText('No tables yet');
    await user.click(screen.getAllByRole('button', { name: 'Add table' })[0]!);
    await pick('Records', 'Form responses');
    expect(screen.queryByRole('combobox', { name: 'Add a column' })).not.toBeInTheDocument();
    server.failing = true;
    await pick('Form', 'Feedback');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    server.failing = false;
    await pick('Form', 'Feedback');
    expect(await screen.findByRole('textbox', { name: 'Title of Your name' })).toBeInTheDocument();
  });

  it('says when there are no forms to list, or nothing you may read', async () => {
    server.forms = [];
    const first = open();
    const { unmount } = first.show();
    await screen.findByText('No tables yet');
    await first.user.click(screen.getAllByRole('button', { name: 'Add table' })[0]!);
    await first.pick('Records', 'Form responses');
    expect(await screen.findByText('There are no published forms yet.')).toBeInTheDocument();
    unmount();
    server.permissions = [];
    server.formsInstalled = false;
    open().show();
    expect(await screen.findByText(/You can't read any of the records/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add table' })).not.toBeInTheDocument();
  });

  it('stays open when it could not be made', async () => {
    const { show, user, title } = open();
    show();
    await screen.findByText('No tables yet');
    await user.click(screen.getAllByRole('button', { name: 'Add table' })[0]!);
    server.failing = true;
    await user.click(screen.getByRole('button', { name: 'Add table' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("That didn't work. Try again."));
    expect(title()).toHaveTextContent('Add table');
  });
});

describe('the connected tables', () => {
  it('are a list with where they are when two list the same, searched by name and person', async () => {
    const [a, b, c] = [source(), source({ rowCount: 7, lastRefreshedAt: new Date().toISOString() }), source({ objectType: 'tickets', lastError: 'failed', lastRefreshedAt: null, createdById: 'user_gone' })];
    const { show, user, place, onClose } = open([a, b, c]);
    place(a, { row: 0, col: 0 });
    show();
    expect(await screen.findByText('Sheet1!A1:B3')).toBeInTheDocument();
    expect(screen.getAllByText('Companies')).toHaveLength(2);
    expect(screen.getByText("The records couldn't be listed. Try again later.")).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    const field = screen.getAllByPlaceholderText('Search tables...')[0]!;
    await user.type(field, 'tick');
    await waitFor(() => expect(screen.queryByText('Companies')).not.toBeInTheDocument());
    await user.clear(field);
    await user.type(field, 'nothing');
    expect(await screen.findByText('No tables found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close WeldSuite data' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('open in place to be changed, and go back to the list', async () => {
    const a = source({ definition: { columns: ['name'], headers: ['Name'], filters: [{ field: 'name', op: 'eq', value: 'Acme' }], sort: { field: 'name', descending: true }, limit: 10 } as never });
    const { show, user, title, place, ctl, menu, openRow } = open([a]);
    place(a, { row: 4, col: 1 });
    show();
    await openRow();
    expect(title()).toHaveTextContent('Companies');
    expect(screen.getByText('Sheet1!B5:C7')).toBeInTheDocument();
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    await menu('Select the table');
    expect(ctl.selection.ranges).toEqual([{ r1: 4, c1: 1, r2: 6, c2: 2 }]);
    await menu('Refresh now');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 records listed'));
    server.refreshError = 'no_permission';
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/can no longer read these records/)));
    expect(api.updateDataSource).toHaveBeenCalledWith('sht_1', a.id, expect.objectContaining({ refresh: 'manual' }));
    expect(title()).toHaveTextContent('WeldSuite data');
    await openRow();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(title()).toHaveTextContent('WeldSuite data');
  });

  it('say when a refresh fails, and are disconnected after a question', async () => {
    const a = source({ lastRefreshedAt: null });
    const { show, user, menu, openRow } = open([a]);
    show();
    await openRow();
    expect(screen.getByText('Not refreshed yet')).toBeInTheDocument();
    expect(screen.getByText('Not in the sheet yet')).toBeInTheDocument();
    server.failing = true;
    await menu('Refresh now');
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await menu('Disconnect');
    const ask = await screen.findByRole('dialog');
    await user.click(within(ask).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    server.failing = false;
    await user.click(within(ask).getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('No tables yet')).toBeInTheDocument();
  });

  it('are filtered by what they list, and have a menu in their row', async () => {
    const [a, b] = [source(), source({ objectType: 'tickets', refresh: 'daily' })];
    const { show, user } = open([a, b]);
    show();
    await screen.findByText('Tickets');
    await user.click(screen.getAllByRole('button', { name: 'Filter' })[0]!);
    // The field, then its value and its condition, each in its own small menu.
    await user.click((await screen.findAllByRole('button', { name: 'Refresh' })).at(-1)!);
    await screen.findByRole('button', { name: 'is not' });
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Select refresh' }));
    await user.click(await screen.findByRole('button', { name: 'By hand' }));
    await waitFor(() => expect(screen.queryByText('Tickets')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /condition/i }));
    await user.click(await screen.findByRole('button', { name: 'is not' }));
    expect(await screen.findByText('Tickets')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Companies')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Refresh now' }));
    await waitFor(() => expect(api.refreshDataSource).toHaveBeenCalledWith('sht_1', b.id));
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Tickets');
  });

  it('do what is asked from their chip on the grid', async () => {
    const a = source();
    const { ctl, show, title } = open([a]);
    show();
    await screen.findByText('Companies');
    act(() => ctl.requestTableAction(a.id, 'refresh'));
    await waitFor(() => expect(api.refreshDataSource).toHaveBeenCalledWith('sht_1', a.id));
    act(() => ctl.requestTableAction('sds_gone', 'edit'));
    expect(title()).toHaveTextContent('WeldSuite data');
    act(() => ctl.requestTableAction(a.id, 'edit'));
    expect(title()).toHaveTextContent('Companies');
    act(() => ctl.requestTableAction(a.id, 'disconnect' as never));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Disconnect this table?');
  });

  it('are only looked at by a viewer', async () => {
    const a = source({ refresh: 'daily' });
    const { show, user, place, openRow } = open([a], false);
    place(a, { row: 0, col: 0 });
    show();
    await openRow();
    expect(screen.getByText('Every day')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Table actions' }));
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Select the table']);
  });
});
