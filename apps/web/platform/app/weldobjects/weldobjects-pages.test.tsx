import type { ReactNode } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { client, push, search, toast, url, defs, denied, exportToCSV, exportToExcel } = vi.hoisted(() => ({
  denied: new Set<string>(),
  exportToCSV: vi.fn(),
  exportToExcel: vi.fn(),
  url: { search: '' },
  defs: { extra: [] as Record<string, unknown>[] },
  push: vi.fn(),
  search: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  client: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

vi.mock('@/lib/router', () => ({
  useParams: () => ({ slug: 'machines', recordId: 'rec_1' }),
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/objects/machines',
  useSearchParams: () => new URLSearchParams(url.search),
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/api/use-app-api', () => {
  const getClient = () => Promise.resolve(client);
  return { useAppApiClient: () => ({ getClient }), useAppApi: () => ({ search: { search } }) };
});
vi.mock('sonner', () => ({ toast }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: (key: string) => !denied.has(key) }) }));
vi.mock('@/hooks/use-custom-fields', () => ({
  useCustomFields: () => ({
    data: [{ id: 'f1', slug: 'model', name: 'Model', fieldType: 'text', required: false, sortOrder: 0 }, ...defs.extra],
  }),
}));
vi.mock('@/components/entity-grid/utils/export-utils', () => ({ exportToCSV, exportToExcel }));
vi.mock('./object-import-dialog', () => ({ ObjectImportDialog: () => null }));

import { BreadcrumbProvider, useCurrentBreadcrumbsMaybe } from '@/contexts/breadcrumb-context';
import { I18nProvider } from '@/lib/i18n/provider';
import CustomObjectListPage from './list-page';
import CustomObjectRecordPage from './record-page';

beforeAll(() => {
  class RO {
    observe() { /* no-op */ }
    unobserve() { /* no-op */ }
    disconnect() { /* no-op */ }
  }
  (globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;
  Element.prototype.scrollIntoView = () => {};
});

const record = (id: string, title: string, fields: Record<string, unknown> = {}) => ({
  id,
  title,
  fields: { model: `${title} model`, ...fields } as Record<string, unknown>,
});
const panel = (cardinality: string, records: unknown[]) => ({
  linkId: `link_${cardinality}`,
  linkSlug: 'spare',
  label: 'Spare parts',
  cardinality,
  targetEntityKey: 'co_parts',
  records,
});
const bolt = { id: 'part_1', entityType: 'co_parts', title: 'Bolt', href: '/objects/parts/part_1', relationId: 'rel_1' };

let machines: ReturnType<typeof record>[];
let panels: unknown[];

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  url.search = '';
  defs.extra = [];
  denied.clear();
  machines = [record('rec_1', 'Laser cutter')];
  panels = [];
  client.get.mockImplementation((path: string) => {
    if (path.startsWith('/custom-objects')) {
      return Promise.resolve({
        data: [{ id: 'o1', slug: 'machines', entityKey: 'co_machines', labelSingular: 'Machine', labelPlural: 'Machines' }],
      });
    }
    if (path.startsWith('/team-members')) {
      return Promise.resolve({ data: [{ userId: 'user_1', name: 'Ada Lovelace' }] });
    }
    if (path.startsWith('/objects/parts/records')) {
      return Promise.resolve({
        data: [record('part_1', 'Bolt'), record('part_2', 'Nut')],
        pagination: { totalCount: 2, hasMore: false, cursor: null },
      });
    }
    if (path.endsWith('/links')) return Promise.resolve({ data: panels });
    if (path === '/objects/machines/records/rec_1') return Promise.resolve({ data: machines[0] });
    // Two records a page, by offset.
    const from = Number(new URLSearchParams(path.split('?')[1]).get('cursor')?.slice(1) ?? 0);
    const hasMore = from + 2 < machines.length;
    return Promise.resolve({
      data: machines.slice(from, from + 2),
      pagination: { totalCount: machines.length, hasMore, cursor: hasMore ? `o${from + 2}` : null },
    });
  });
  client.post.mockResolvedValue({ data: {} });
  client.delete.mockResolvedValue(undefined);
});

/** What the header shows. */
function Trail() {
  return <span data-testid="trail">{useCurrentBreadcrumbsMaybe()?.map((crumb) => crumb.label).join(' / ')}</span>;
}

function show(page: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nProvider initialLanguage="en">
      <QueryClientProvider client={queryClient}>
        <BreadcrumbProvider>
          {page}
          <Trail />
        </BreadcrumbProvider>
      </QueryClientProvider>
    </I18nProvider>,
  );
}

describe('the record list of a custom object', () => {
  it('opens a record from its name', async () => {
    show(<CustomObjectListPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Laser cutter' }));
    expect(push).toHaveBeenCalledWith('/objects/machines/rec_1');
  });

  it('shows a new record without a reload', async () => {
    show(<CustomObjectListPage />);
    await screen.findByRole('button', { name: 'Laser cutter' });
    client.post.mockImplementation(() => {
      machines = [record('rec_2', 'Drill'), ...machines];
      return Promise.resolve({ data: machines[0] });
    });

    // One button: it used to be in the header and the toolbar.
    await userEvent.click(screen.getByRole('button', { name: 'New Machine' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'D-1');
    await userEvent.click(within(dialog).getAllByRole('button').find((b) => /save|form\.save/i.test(b.textContent ?? ''))!);

    expect(await screen.findByRole('button', { name: 'Drill' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Laser cutter' })).toBeInTheDocument();
  });
});

describe('sorting the list', () => {
  it('asks the server for the order in the address', async () => {
    url.search = 'sort=custom:model&sortDir=desc';
    show(<CustomObjectListPage />);
    await screen.findByRole('button', { name: 'Laser cutter' });
    const path = client.get.mock.calls.map(([p]) => String(p)).find((p) => p.startsWith('/objects/machines/records?'))!;
    const query = new URLSearchParams(path.split('?')[1]);
    expect(query.get('sort')).toBe('custom:model');
    expect(query.get('direction')).toBe('desc');
  });
});

describe('the fields of a record', () => {
  const field = (slug: string, fieldType: string, extra = {}) => ({
    id: slug, slug, name: slug, fieldType, required: false, sortOrder: 1, ...extra,
  });
  const options = [{ value: 'in_use', label: 'In use' }, { value: 'spare', label: 'Kept as spare' }];
  const manual = { id: 'file_1', name: 'manual.pdf', url: 'https://files.example/manual.pdf' };

  beforeEach(() => {
    defs.extra = [
      field('state', 'single_select', { options }),
      field('uses', 'multi_select', { options }),
      field('keeper', 'user_ref'),
      field('manual', 'file'),
      field('price', 'currency'),
      field('insured', 'boolean'),
    ];
    machines = [
      record('rec_1', 'Laser cutter', {
        state: 'in_use', uses: ['spare'], keeper: 'user_1', manual, price: 1250, insured: false,
      }),
    ];
  });

  it('show labels, names and amounts, not what is stored', async () => {
    show(<CustomObjectRecordPage />);
    expect(await screen.findByText('In use')).toBeInTheDocument();
    expect(screen.getByText('Kept as spare')).toBeInTheDocument();
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'manual.pdf' })).toHaveAttribute('href', manual.url);
    expect(screen.getByText('€1,250.00')).toBeInTheDocument();
    expect(screen.getByText('No')).toBeInTheDocument();
    expect(screen.getByTestId('trail')).toHaveTextContent('Machines / Laser cutter');
  });

  it('show the file\'s name in the list too', async () => {
    show(<CustomObjectListPage />);
    expect(await screen.findByText('manual.pdf')).toBeInTheDocument();
    expect(screen.getByText('Kept as spare')).toBeInTheDocument();
    expect(screen.getByTestId('trail')).toHaveTextContent('Machines');
  });

  it('have a person picker and a file button in the form', async () => {
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'keeper' })).toHaveTextContent('Ada Lovelace');

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove manual.pdf' }));
    expect(within(dialog).getByRole('button', { name: 'manual' })).toHaveTextContent('Attach file');
    client.put.mockResolvedValue({ data: machines[0] });
    client.patch.mockResolvedValue({ data: machines[0] });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      const [, body] = [...client.put.mock.calls, ...client.patch.mock.calls][0] as [string, { fields: unknown }];
      expect(body.fields).toMatchObject({ keeper: 'user_1', manual: null });
    });
  });
});

describe('the row menu and bulk actions of the list', () => {
  const openMenu = async (name: string) => {
    fireEvent.contextMenu(await screen.findByRole('button', { name }));
    return screen.findByRole('menu');
  };
  const deleteAll = async () => {
    await screen.findByRole('button', { name: 'Drill' });
    await userEvent.click(screen.getAllByRole('checkbox')[0]!);
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /^delete/i }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /^delete/i }));
  };

  beforeEach(() => {
    machines = [record('rec_1', 'Laser cutter'), record('rec_2', 'Drill')];
  });

  it('opens a record', async () => {
    show(<CustomObjectListPage />);
    await userEvent.click(within(await openMenu('Drill')).getByRole('menuitem', { name: 'Open' }));
    expect(push).toHaveBeenCalledWith('/objects/machines/rec_2');
  });

  it('deletes only the record it was opened on, after asking', async () => {
    show(<CustomObjectListPage />);
    await userEvent.click(within(await openMenu('Drill')).getByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    expect(client.delete).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Record deleted'));
    expect(client.delete.mock.calls.map(([path]) => path)).toEqual(['/objects/machines/records/rec_2']);
  });

  it('says why a record could not be deleted', async () => {
    client.delete.mockRejectedValue(new Error('Still linked to parts'));
    show(<CustomObjectListPage />);
    await userEvent.click(within(await openMenu('Drill')).getByRole('menuitem', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Still linked to parts'));
  });

  it('deletes the ticked records', async () => {
    show(<CustomObjectListPage />);
    await deleteAll();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 records deleted'));
    expect(client.delete.mock.calls.map(([path]) => path)).toEqual([
      '/objects/machines/records/rec_1',
      '/objects/machines/records/rec_2',
    ]);
  });

  it('counts the ticked records that could not be deleted', async () => {
    client.delete.mockImplementation((path: string) =>
      path.endsWith('rec_1') ? Promise.reject(new Error('Still linked to parts')) : Promise.resolve(undefined),
    );
    show(<CustomObjectListPage />);
    await deleteAll();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('1 deleted, 1 could not be deleted', {
        description: 'Still linked to parts',
      }),
    );
  });
});

describe('the linked records of a record', () => {
  it('finds a built-in record by what is typed', async () => {
    panels = [{ ...panel('many_to_many', []), targetEntityKey: 'company' }];
    search.mockResolvedValue({
      data: [
        { type: 'customer', items: [{ id: 'com_1', title: 'Acme', subtitle: 'Delft' }] },
        { type: 'contact', items: [{ id: 'per_1', title: 'Acme Jane' }] },
      ],
    });
    client.post.mockRejectedValue(new Error('Already linked'));
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: /link a record/i }));
    await userEvent.type(await screen.findByRole('combobox'), 'acme');

    await userEvent.click(await screen.findByRole('option', { name: /acme/i }));
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'acme', types: ['customer'] }));
    expect(client.post).toHaveBeenCalledWith('/objects/machines/records/rec_1/links/spare/com_1', {});
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Already linked'));
  });

  it('keeps the link and says why when it cannot be removed', async () => {
    panels = [panel('many_to_many', [bolt])];
    client.delete.mockRejectedValue(new Error('Not allowed'));
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Unlink Bolt' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Unlink' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not allowed'));
    expect(screen.getByText('Bolt')).toBeInTheDocument();
  });

  it('links a record that is not linked yet', async () => {
    panels = [panel('many_to_many', [bolt])];
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: /link a record/i }));

    const option = await screen.findByRole('option', { name: /nut/i });
    expect(screen.getByRole('option', { name: /bolt/i })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(option);

    expect(client.post).toHaveBeenCalledWith('/objects/machines/records/rec_1/links/spare/part_2', {});
  });

  it('offers no second record where only one fits, as it would replace the first', async () => {
    panels = [panel('many_to_one', [bolt])];
    show(<CustomObjectRecordPage />);
    await screen.findByText('Bolt');
    expect(screen.queryByRole('button', { name: /link a record/i })).not.toBeInTheDocument();
  });

  it('asks before removing a link', async () => {
    panels = [panel('many_to_many', [bolt])];
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Unlink Bolt' }));
    const dialog = await screen.findByRole('dialog');
    expect(client.delete).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Unlink' }));
    await waitFor(() =>
      expect(client.delete).toHaveBeenCalledWith('/objects/machines/records/rec_1/links/spare/part_1'),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('when an object or a record does not load', () => {
  it('offers to try again instead of saying that the object does not exist', async () => {
    const answer = client.get.getMockImplementation()!;
    client.get.mockImplementation((path: string) =>
      path.startsWith('/custom-objects') ? Promise.reject(new Error('offline')) : answer(path),
    );
    show(<CustomObjectListPage />);
    const retry = await screen.findByRole('button', { name: /try again|retry/i });
    client.get.mockImplementation(answer);
    await userEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Laser cutter' })).toBeInTheDocument();
  });

  it('does the same on the page of a record', async () => {
    const answer = client.get.getMockImplementation()!;
    client.get.mockImplementation((path: string) =>
      path.endsWith('/rec_1') ? Promise.reject(new Error('offline')) : answer(path),
    );
    show(<CustomObjectRecordPage />);
    expect(await screen.findByRole('button', { name: /try again|retry/i })).toBeInTheDocument();
  });
});

describe('exporting the list', () => {
  it('writes every record, with labels and names for what is stored', async () => {
    defs.extra = [
      { id: 'state', slug: 'state', name: 'State', fieldType: 'single_select', required: false, sortOrder: 1, options: [{ value: 'in_use', label: 'In use' }] },
      { id: 'keeper', slug: 'keeper', name: 'Keeper', fieldType: 'user_ref', required: false, sortOrder: 2 },
    ];
    machines = ['Laser cutter', 'Drill', 'Saw'].map((title, i) => record(`rec_${i}`, title, { state: 'in_use', keeper: 'user_1' }));
    show(<CustomObjectListPage />);
    await screen.findAllByText('Ada Lovelace');
    await userEvent.click(screen.getByRole('button', { name: /import.*export/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /csv$/i }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Exported 3 Machines'));
    const [rows, columns, filename, context] = exportToCSV.mock.calls[0] as [
      { title: string }[],
      { name: string; getValue: (row: unknown) => unknown }[],
      string,
      { memberNameById: Record<string, string> },
    ];
    expect(rows.map((row) => row.title)).toEqual(['Laser cutter', 'Drill', 'Saw']);
    // Model names the records, so it is the first column already.
    expect(columns.map((column) => column.name)).toEqual(['Machine', 'State', 'Keeper']);
    expect(columns[1]!.getValue(rows[0])).toBe('In use');
    expect(context.memberNameById).toEqual({ user_1: 'Ada Lovelace' });
    expect(filename).toMatch(/^machines-.*\.csv$/);
  });
});

describe('an export to Excel', () => {
  const start = async () => {
    await userEvent.click(await screen.findByRole('button', { name: /import.*export/i }));
    await userEvent.click(await screen.findByRole('menuitem', { name: /^export.*excel$/i }));
  };

  it('is a file of its own kind', async () => {
    show(<CustomObjectListPage />);
    await screen.findByRole('button', { name: 'Laser cutter' });
    await start();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Exported 1 Machine'));
    expect(exportToExcel.mock.calls[0]![2]).toMatch(/\.xlsx$/);
  });

  it('says when there is nothing to write', async () => {
    machines = [];
    show(<CustomObjectListPage />);
    await start();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Nothing to export'));
  });

  it('says when it failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    exportToExcel.mockRejectedValueOnce(new Error('disk full'));
    show(<CustomObjectListPage />);
    await screen.findByRole('button', { name: 'Laser cutter' });
    await start();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Export failed'));
  });
});

describe('a rating and a date on the page of a record', () => {
  it("shows the field's own number of stars and names the month", async () => {
    const base = { required: false, sortOrder: 1 };
    defs.extra = [
      { ...base, id: 'score', slug: 'score', name: 'Score', fieldType: 'rating', config: { maxRating: 3 } },
      { ...base, id: 'bought', slug: 'bought', name: 'Bought', fieldType: 'date' },
    ];
    machines = [record('rec_1', 'Laser cutter', { score: 2, bought: '2027-03-04' })];
    show(<CustomObjectRecordPage />);
    expect(await screen.findByText('★★☆')).toBeInTheDocument();
    expect(screen.getByText('Mar 4, 2027')).toBeInTheDocument();
  });
});

describe('changing a record from its page', () => {
  const save = async () => userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' }));

  it('saves what was typed and closes the form', async () => {
    client.patch.mockResolvedValue({ data: machines[0] });
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const model = within(await screen.findByRole('dialog')).getByRole('textbox');
    await userEvent.clear(model);
    await userEvent.type(model, 'L-200');
    await save();
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(client.patch).toHaveBeenCalledWith('/objects/machines/records/rec_1', { fields: { model: 'L-200' } });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the form open and says why when it is refused', async () => {
    client.patch.mockRejectedValue(new Error('Model is taken'));
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByRole('dialog');
    await save();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Model is taken'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('sends nothing while a required field is empty', async () => {
    defs.extra = [{ id: 'f2', slug: 'serial', name: 'Serial', fieldType: 'text', required: true, sortOrder: 1 }];
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByRole('dialog');
    await save();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Serial'));
    expect(client.patch).not.toHaveBeenCalled();
  });

  it('deletes it after asking and goes back to the list', async () => {
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('dialog');
    expect(client.delete).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/objects/machines'));
    expect(client.delete).toHaveBeenCalledWith('/objects/machines/records/rec_1');
  });

  it('stays and says why when it cannot be deleted', async () => {
    client.delete.mockRejectedValue(new Error('Still linked to parts'));
    show(<CustomObjectRecordPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Still linked to parts'));
    expect(push).not.toHaveBeenCalled();
  });
});

describe('someone who may only read the records', () => {
  beforeEach(() => {
    for (const action of ['create', 'update', 'delete']) denied.add(`weldobjects:machines:${action}`);
  });

  it('gets no buttons on a record that would be refused', async () => {
    panels = [panel('many_to_many', [bolt])];
    show(<CustomObjectRecordPage />);
    expect(await screen.findByText('Bolt')).toBeInTheDocument();
    for (const name of ['Edit', 'Delete', 'Unlink Bolt', /link a record/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('gets no new record and no delete in the list', async () => {
    show(<CustomObjectListPage />);
    fireEvent.contextMenu(await screen.findByRole('button', { name: 'Laser cutter' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Open']);
    expect(screen.queryByText('New Machine')).not.toBeInTheDocument();
  });
});

describe('when there is nothing to show', () => {
  const objects = (data: unknown[]) => {
    const answer = client.get.getMockImplementation()!;
    client.get.mockImplementation((path: string) =>
      path.startsWith('/custom-objects') ? Promise.resolve({ data }) : answer(path),
    );
  };

  it('says that the object does not exist', async () => {
    objects([]);
    show(<CustomObjectListPage />);
    expect(await screen.findByRole('heading', { name: 'Object not found' })).toBeInTheDocument();
  });

  it('says that the record does not exist and leads back to the list', async () => {
    const answer = client.get.getMockImplementation()!;
    client.get.mockImplementation((path: string) =>
      path.endsWith('/rec_1') ? Promise.reject(new ApiError('Not found', 404)) : answer(path),
    );
    show(<CustomObjectRecordPage />);
    expect(await screen.findByRole('heading', { name: 'Record not found' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /machines/i }));
    expect(push).toHaveBeenCalledWith('/objects/machines');
  });
});
