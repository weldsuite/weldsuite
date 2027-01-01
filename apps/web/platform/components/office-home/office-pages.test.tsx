/** The home, folder and Shared with me pages, as WeldSheets and WeldDocs show them, down to what they ask of the API. */

import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast } from 'sonner';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';

// Whole pages, clicked through: more than the default five seconds on a busy machine.
vi.setConfig({ testTimeout: 20_000 });

const m = vi.hoisted(() => {
  const fileApi = () => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), importFile: vi.fn() });
  return {
    denied: [] as string[],
    preview: null as object | null,
    push: vi.fn(),
    params: {} as Record<string, string>,
    api: { sheets: fileApi(), docs: fileApi(), files: { move: vi.fn() }, folders: { listAll: vi.fn() }, drive: { shared: vi.fn() } },
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), loading: vi.fn(() => 'toast_1'), dismiss: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (permission: string) => !m.denied.includes(permission) }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: locale, language: 'en', format: interpolate }) };
});
vi.mock('@/lib/i18n/use-preferred-date-time', () => ({ usePreferredDateTime: () => ({ date: () => '30 December 2026' }) }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: m.push }) }));
vi.mock('@tanstack/react-router', async (original) => ({ ...(await original<object>()), useParams: () => m.params, useNavigate: () => vi.fn() }));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/contexts/preview-mode-context', () => ({ usePreviewMode: () => m.preview }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => m.api, useAppApiClient: () => ({ getClient: () => Promise.resolve({}) }) }));

import WeldDocsHome from '@/app/welddocs/page';
import WeldSheetsFolder from '@/app/weldsheets/folder-page';
import WeldSheetsHome from '@/app/weldsheets/page';
import WeldSheetsShared from '@/app/weldsheets/shared-page';
import { TEMPLATES } from '@/app/weldsheets/templates';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';

const to = en.common.officeFiles;
const user = userEvent.setup({ pointerEventsCheck: 0 });

const file = (id: string, name: string, more: object = {}) => ({
  id,
  name,
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-20T09:00:00Z',
  canEdit: true,
  role: 'owner',
  fileId: `file_${id}`,
  folderId: null,
  ...more,
});
const folder = (id: string, name: string, parentId: string | null = null, accessRole = 'owner') => ({
  id,
  name,
  parentId,
  accessRole,
  createdAt: '2026-12-01T09:00:00Z',
  updatedAt: '2026-12-20T09:00:00Z',
});
const listed = (data: object[], cursor: string | null = null) => ({ data, pagination: { hasMore: cursor !== null, cursor } });

function open(page: ReactElement) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>);
}
async function menu(name: string, item: string) {
  await user.click(await screen.findByRole('button', { name: `Actions for ${name}` }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
const pickFile = (picked: File) => fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [picked] } });

beforeAll(() => {
  // Draws nothing, and measures every text as equally wide.
  const context = new Proxy({} as Record<string | symbol, unknown>, {
    get: (own, key) => own[key] ?? (key === 'measureText' ? () => ({ width: 10 }) : () => undefined),
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as null);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA');
});

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { denied: [], preview: null, params: { folderId: 'fld_1' } });
  m.api.sheets.list.mockResolvedValue(listed([file('sht_1', 'Budget'), file('sht_2', 'Hours', { folderId: 'fld_1' })]));
  m.api.docs.list.mockResolvedValue(listed([file('doc_1', 'Minutes')]));
  m.api.folders.listAll.mockResolvedValue({ data: [folder('fld_0', 'Company'), folder('fld_1', 'Finance', 'fld_0'), folder('fld_2', '2026', 'fld_1')] });
  m.api.drive.shared.mockResolvedValue({ data: { files: [], folders: [] } });
  for (const api of [m.api.sheets, m.api.docs]) {
    api.create.mockResolvedValue({ data: file('new_1', 'New') });
    api.update.mockResolvedValue({});
    api.remove.mockResolvedValue({});
  }
  m.api.files.move.mockResolvedValue({});
});

describe('WeldSheets’ home', () => {
  const th = en.weldsheets.home;

  it('starts a blank spreadsheet and opens it', async () => {
    open(<WeldSheetsHome />);
    await user.click(await screen.findByRole('button', { name: new RegExp(th.blank) }));
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/weldsheets/new_1'));
    expect(m.api.sheets.create).toHaveBeenCalledWith({ name: th.untitled, firstTabName: th.firstTab });
  });

  it('starts one from a template, sent as the Excel file it would download as', async () => {
    m.api.sheets.importFile.mockResolvedValue({ data: { sheet: file('new_2', 'Budget'), warnings: [] } });
    open(<WeldSheetsHome />);
    const { name } = en.weldsheets.templates[TEMPLATES[0]!.id];
    const card = await screen.findByRole('button', { name });
    expect(card.querySelector('img')).toHaveAttribute('src', 'data:image/png;base64,AA');
    await user.click(card);
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/weldsheets/new_2'));
    const [sent, options] = m.api.sheets.importFile.mock.calls[0]!;
    expect(sent.name).toBe(`${name}.xlsx`);
    expect(options).toMatchObject({ name, locale: 'en' });
  });

  it('imports a file, and says what was left out of it', async () => {
    m.api.sheets.importFile.mockResolvedValue({ data: { sheet: file('new_3', 'Sales'), warnings: [] } });
    open(<WeldSheetsHome />);
    await screen.findByText('Budget');
    pickFile(new File(['a,b'], 'sales.csv'));
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/weldsheets/new_3'));
    expect(toast.dismiss).toHaveBeenCalledWith('toast_1');
    expect(toast.success).toHaveBeenCalled();

    m.api.sheets.importFile.mockRejectedValue(new Error('offline'));
    pickFile(new File(['a,b'], 'broken.csv'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(en.weldsheets.files.failed.replace('{name}', 'broken.csv'), undefined));
  });

  it('refuses a file that is too large before it is sent', async () => {
    open(<WeldSheetsHome />);
    await screen.findByText('Budget');
    const large = new File(['a'], 'large.xlsx');
    Object.defineProperty(large, 'size', { value: 1024 ** 3 });
    pickFile(large);
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('large.xlsx'), { description: en.weldsheets.files.tooLarge });
    expect(m.api.sheets.importFile).not.toHaveBeenCalled();
  });

  it('opens, renames, moves and deletes a spreadsheet', async () => {
    open(<WeldSheetsHome />);
    await user.click(await screen.findByRole('button', { name: 'Budget' }));
    expect(m.push).toHaveBeenCalledWith('/weldsheets/sht_1');

    await menu('Budget', th.rename);
    const field = await screen.findByRole('textbox');
    await user.clear(field);
    await user.type(field, 'Budget 2027{Enter}');
    await waitFor(() => expect(m.api.sheets.update).toHaveBeenCalledWith('sht_1', { name: 'Budget 2027' }));

    await menu('Budget', en.welddrive.page.actions.moveToFolder);
    await user.click(await screen.findByRole('button', { name: /Finance/ }));
    await user.click(screen.getByRole('button', { name: /^Move/ }));
    await waitFor(() => expect(m.api.files.move).toHaveBeenCalledWith('file_sht_1', { folderId: 'fld_1' }));

    await menu('Budget', th.delete);
    await user.click((await screen.findAllByRole('button', { name: new RegExp(`^${th.delete}`) })).at(-1)!);
    await waitFor(() => expect(m.api.sheets.remove).toHaveBeenCalledWith('sht_1'));
  });

  it('is only the list for someone who may not make spreadsheets', async () => {
    m.denied = ['sheets:create', 'sheets:update', 'sheets:delete'];
    open(<WeldSheetsHome />);
    expect(await screen.findByText('Budget')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: th.startNew })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: th.newSheet })).not.toBeInTheDocument();
  });

  it('can be tried again when the list did not load', async () => {
    m.api.sheets.list.mockRejectedValueOnce(new Error('offline'));
    open(<WeldSheetsHome />);
    expect(await screen.findByText(th.loadFailed)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: th.retry }));
    expect(await screen.findByText('Budget')).toBeInTheDocument();
  });
});

describe('a folder', () => {
  it('has the folders in it before its files, and makes new files in it', async () => {
    open(<WeldSheetsFolder />);
    expect(await screen.findByText('Hours')).toBeInTheDocument();
    expect(screen.queryByText('Budget')).not.toBeInTheDocument();
    const text = document.body.textContent!;
    expect(text.indexOf('2026')).toBeLessThan(text.indexOf('Hours'));
    expect(vi.mocked(useBreadcrumbs).mock.lastCall![0]).toEqual([
      { label: en.weldsheets.breadcrumb.home, href: '/weldsheets' },
      { label: 'Company', href: '/weldsheets/folders/fld_0' },
      { label: 'Finance', href: '/weldsheets/folders/fld_1' },
    ]);

    await user.click(screen.getByRole('button', { name: '2026' }));
    expect(m.push).toHaveBeenCalledWith('/weldsheets/folders/fld_2');
    await user.click(screen.getByRole('button', { name: en.weldsheets.home.newSheet }));
    await waitFor(() => expect(m.api.sheets.create).toHaveBeenCalledWith(expect.objectContaining({ folderId: 'fld_1' })));
  });

  it('reads every page of the files', async () => {
    m.api.sheets.list.mockImplementation(({ cursor }: { cursor?: string }) =>
      Promise.resolve(cursor ? listed([file('sht_9', 'Oldest', { folderId: 'fld_1' })]) : listed([file('sht_1', 'Budget')], 'c_1')),
    );
    open(<WeldSheetsFolder />);
    expect(await screen.findByText('Oldest')).toBeInTheDocument();
  });

  it('is only read when it is shared to look at', async () => {
    m.api.folders.listAll.mockResolvedValue({ data: [folder('fld_1', 'Finance', null, 'viewer')] });
    open(<WeldSheetsFolder />);
    await screen.findByText('Hours');
    expect(screen.queryByRole('button', { name: en.weldsheets.home.newSheet })).not.toBeInTheDocument();
  });

  it('says so when it is empty, or gone', async () => {
    m.params = { folderId: 'fld_2' };
    const { unmount } = open(<WeldSheetsFolder />);
    expect(await screen.findByText(to.folderEmptyTitle)).toBeInTheDocument();
    unmount();
    m.params = { folderId: 'fld_9' };
    open(<WeldSheetsFolder />);
    expect(await screen.findByText(to.folderNotFound)).toBeInTheDocument();
  });

  it('can be tried again when WeldDrive did not answer', async () => {
    m.api.folders.listAll.mockRejectedValueOnce(new Error('offline'));
    open(<WeldSheetsFolder />);
    await user.click(await screen.findByRole('button', { name: en.weldsheets.home.retry }));
    expect(await screen.findByText('Hours')).toBeInTheDocument();
  });
});

describe('Shared with me', () => {
  it('has the files shared on their own or with their folder', async () => {
    m.api.sheets.list.mockResolvedValue(listed([file('sht_1', 'Budget'), file('sht_2', 'Hours', { folderId: 'fld_2' }), file('sht_3', 'Mine')]));
    m.api.drive.shared.mockResolvedValue({ data: { files: [{ id: 'file_sht_1' }], folders: [{ id: 'fld_1' }] } });
    open(<WeldSheetsShared />);
    expect(await screen.findByText('Budget')).toBeInTheDocument();
    expect(screen.getByText('Hours')).toBeInTheDocument();
    expect(screen.queryByText('Mine')).not.toBeInTheDocument();
  });

  it('says when nothing is shared, and can be tried again when that is not known', async () => {
    const { unmount } = open(<WeldSheetsShared />);
    expect(await screen.findByText(to.sharedEmptyTitle)).toBeInTheDocument();
    unmount();
    m.api.drive.shared.mockRejectedValueOnce(new Error('offline'));
    open(<WeldSheetsShared />);
    await user.click(await screen.findByRole('button', { name: en.weldsheets.home.retry }));
    expect(await screen.findByText(to.sharedEmptyTitle)).toBeInTheDocument();
  });
});

describe('WeldDocs’ home', () => {
  const th = en.welddocs.home;

  it('starts, opens, renames, moves and deletes a document', async () => {
    open(<WeldDocsHome />);
    await user.click(await screen.findByRole('button', { name: new RegExp(th.blank) }));
    await waitFor(() => expect(m.push).toHaveBeenCalledWith('/welddocs/new_1'));
    expect(m.api.docs.create).toHaveBeenCalledWith(expect.objectContaining({ name: th.untitled }));
    await user.click(screen.getByRole('button', { name: 'Minutes' }));
    expect(m.push).toHaveBeenCalledWith('/welddocs/doc_1');

    await menu('Minutes', th.rename);
    const field = await screen.findByRole('textbox');
    await user.clear(field);
    await user.type(field, 'Notes{Enter}');
    await waitFor(() => expect(m.api.docs.update).toHaveBeenCalledWith('doc_1', { name: 'Notes' }));

    await menu('Minutes', en.welddrive.page.actions.moveToFolder);
    await user.click(await screen.findByRole('button', { name: /Company/ }));
    await user.click(screen.getByRole('button', { name: /^Move/ }));
    await waitFor(() => expect(m.api.docs.update).toHaveBeenCalledWith('doc_1', { folderId: 'fld_0' }));

    await menu('Minutes', th.delete);
    await user.click((await screen.findAllByRole('button', { name: new RegExp(`^${th.delete}`) })).at(-1)!);
    await waitFor(() => expect(m.api.docs.remove).toHaveBeenCalledWith('doc_1'));
  });

  it('says so when a picked file is too large, or cannot be read', async () => {
    open(<WeldDocsHome />);
    await screen.findByText('Minutes');
    const large = new File(['a'], 'large.docx');
    Object.defineProperty(large, 'size', { value: 1024 ** 3 });
    pickFile(large);
    expect(toast.error).toHaveBeenCalledWith(th.importFailed.replace('{name}', 'large.docx'));
    vi.mocked(toast.error).mockClear();
    pickFile(new File(['not a zip'], 'broken.docx'));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.dismiss).toHaveBeenCalledWith('toast_1');
  });
});
