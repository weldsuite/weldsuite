import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@weldsuite/api-client';
import { toast } from 'sonner';
import { en } from '@weldsuite/i18n/locales/en';
import type { DriveFolder, UnifiedFile } from '@/lib/api/domains/welddrive';
import { DrivePage, type DrivePageProps } from './drive-page';

const words = en.welddrive;

const file = (id: string, name: string, extra: Partial<UnifiedFile> = {}): UnifiedFile =>
  ({
    id,
    name,
    fileType: 'pdf',
    mimeType: 'application/pdf',
    fileSize: 2048,
    url: `https://files.example/${id}`,
    thumbnailUrl: null,
    source: 'drive',
    sourceLabel: 'My Drive',
    navigateTo: null,
    folderId: null,
    isStarred: false,
    isWeldDoc: false,
    entityType: null,
    description: null,
    accessRole: 'owner',
    createdAt: '2026-11-01T10:00:00Z',
    updatedAt: '2026-12-05T10:00:00Z',
    ...extra,
  }) as UnifiedFile;

const folder = (id: string, name: string, parentId: string | null = null): DriveFolder =>
  ({ id, name, parentId, color: null, accessRole: 'owner', createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-11-02T10:00:00Z' }) as DriveFolder;

const server = vi.hoisted(() => ({
  files: [] as unknown[],
  folders: [] as unknown[],
  trash: { files: [] as unknown[], folders: [] as unknown[] },
  shared: { files: [] as unknown[], folders: [] as unknown[] },
  /** Calls that fail, and with what. */
  fails: {} as Record<string, unknown>,
  calls: [] as unknown[][],
  navigate: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), loading: vi.fn(() => 'toast'), dismiss: vi.fn() },
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: english, language: 'en', format: interpolate }) };
});
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  useNavigate: () => server.navigate,
}));
vi.mock('@/hooks/use-create-intent', () => ({ useCreateIntent: () => undefined }));
vi.mock('@/hooks/use-file-upload', () => ({
  useFileUpload: () => ({
    forgetUpload: () => undefined,
    canResume: () => false,
    uploadFile: async (f: File) => ({ fileName: f.name, fileKey: 'key', fileSize: f.size, mimeType: f.type, url: null }),
  }),
}));
vi.mock('@/app/weldsign/start/send-for-signature-item', () => ({ SendFileForSignatureItem: () => null }));
vi.mock('./share-dialog', () => ({
  ShareDialog: ({ target }: { target: { kind: string } | null }) => (target ? <p>Sharing a {target.kind}</p> : null),
}));
vi.mock('@/app/weldsheets/use-sheet-files', () => ({ useOpenInWeldSheets: () => null }));
vi.mock('@/app/welddocs/use-doc-files', () => ({ canOpenInWeldDocs: () => false, useOpenInWeldDocs: () => null }));
vi.mock('@/app/weldboard/use-board-open', () => ({ canOpenInWeldBoard: () => false, useOpenInWeldBoard: () => null }));
vi.mock('@/app/weldslides/use-slide-files', () => ({ canOpenInWeldSlides: () => false, useOpenInWeldSlides: () => null }));
vi.mock('./drive-access-list', () => ({ DriveFileAccess: () => null }));
vi.mock('@/components/task-detail/task-detail-content', () => ({
  DescriptionField: ({ onUpdate }: { onUpdate: (id: string, data: { description: string }) => void }) => (
    <button onClick={() => onUpdate('f1', { description: 'Signed copy' })}>describe</button>
  ),
}));
vi.mock('@/hooks/queries/use-audit-log-queries', () => ({ useEntityAuditLogs: () => ({ data: undefined, isLoading: false }) }));
vi.mock('@/lib/api/use-app-api', () => {
  const call = (name: string, answer: (...args: never[]) => unknown = () => ({ data: {} })) =>
    async (...args: never[]) => {
      server.calls.push([name, ...args]);
      if (server.fails[name]) throw server.fails[name];
      return answer(...args);
    };
  const list = call('files.list', (({ page, pageSize }: { page: number; pageSize: number }) => ({
    success: true,
    data: server.files.slice((page - 1) * pageSize, page * pageSize),
    pagination: { page, pageSize, totalCount: server.files.length, totalPages: Math.max(1, Math.ceil(server.files.length / pageSize)), hasMore: false },
  })) as never);
  const api = {
    files: Object.assign(
      Object.fromEntries(['create', 'update', 'delete', 'star', 'move', 'shares'].map((n) => [n, call(`files.${n}`)])),
      { list, get: call('files.get', ((id: string) => ({ data: { ...(server.files as { id: string; name: string }[]).find((f) => f.id === id) } })) as never) },
    ),
    folders: Object.assign(
      Object.fromEntries(['create', 'update', 'delete', 'shares'].map((n) => [n, call(`folders.${n}`)])),
      { listAll: call('folders.listAll', () => ({ success: true, data: server.folders })) },
    ),
    drive: {
      all: list,
      shared: call('drive.shared', () => ({ data: server.shared })),
      trash: call('drive.trash', () => ({ data: server.trash })),
      ...Object.fromEntries(['restoreFile', 'restoreFolder', 'permanentDeleteFile', 'permanentDeleteFolder', 'emptyTrash'].map((n) => [n, call(`drive.${n}`)])),
    },
  };
  return { useAppApi: () => api };
});

const show = (props: DrivePageProps = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DrivePage {...props} />
    </QueryClientProvider>,
  );
const row = async (name: string) => (await screen.findByText(name)).closest<HTMLElement>('[role="presentation"].group')!;
const names = () => {
  const known = [...server.folders, ...server.files].map((i) => (i as { name: string }).name);
  return [...document.querySelectorAll('[role="presentation"].group')].map((e) => known.find((n) => e.textContent?.startsWith(n)));
};
const called = (name: string) => server.calls.filter(([n]) => n === name).map(([, ...args]) => args);
const openGrid = () => userEvent.click(screen.getByRole('button', { name: words.page.gridView }));
const bar = (name: string) => screen.queryByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  server.calls.length = 0;
  server.fails = {};
  server.trash = { files: [], folders: [] };
  server.folders = [folder('d1', 'Contracts'), folder('d2', 'Marketing'), folder('d3', '2026', 'd1')];
  server.files = [
    file('f1', 'Offer.pdf'),
    file('f2', 'Plan.png', { fileType: 'image', mimeType: 'image/png', isStarred: true }),
    file('f3', 'Lease.pdf', { folderId: 'd1' }),
    file('f4', 'Budget.pdf', { accessRole: 'viewer' }),
    file('f5', 'Invoice.pdf', { source: 'mail' as UnifiedFile['source'], sourceLabel: 'WeldMail' }),
  ];
});

describe('the list', () => {
  it('unfolds a folder in place and keeps its contents under it when sorted', async () => {
    show();
    await userEvent.dblClick(await row('Contracts'));
    expect(names()).toEqual(['Contracts', '2026', 'Lease.pdf', 'Marketing', 'Offer.pdf', 'Plan.png', 'Budget.pdf', 'Invoice.pdf']);
    await userEvent.click(screen.getByText(words.page.columns.name));
    expect(names().slice(0, 4)).toEqual(['Contracts', '2026', 'Lease.pdf', 'Marketing']);
  });

  it('goes into a folder from its menu, and Back goes up one folder', async () => {
    show({ folderId: 'd3' });
    expect(await screen.findByText(words.page.emptyState.thisFolderIsEmpty)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: words.toolbar.back }));
    expect(await screen.findByText('Lease.pdf')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: words.toolbar.back }));
    fireEvent.contextMenu(await row('Marketing'));
    await userEvent.click(await screen.findByRole('menuitem', { name: words.page.actions.open }));
    expect(await screen.findByText(words.page.emptyState.thisFolderIsEmpty)).toBeInTheDocument();
  });

  it('finds a file in any folder by name', async () => {
    show();
    await row('Offer.pdf');
    await userEvent.type(screen.getAllByPlaceholderText(words.page.searchPlaceholder)[0], 'lease');
    await waitFor(() => expect(names()).toEqual(['Lease.pdf']));
  });

  it('selects a range with Shift, one more with Ctrl, and lets go with Escape', async () => {
    show();
    fireEvent.click(await row('Contracts'));
    fireEvent.click(await row('Offer.pdf'), { shiftKey: true });
    expect(screen.getByText('3 selected')).toBeInTheDocument();
    fireEvent.click(await row('Plan.png'), { ctrlKey: true });
    expect(screen.getByText('4 selected')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('4 selected')).not.toBeInTheDocument();
  });
});

describe('Shared with me', () => {
  it('opens a shared folder in My Drive', async () => {
    server.shared = { files: [file('s1', 'Handbook.pdf')], folders: [folder('s2', 'Team')] };
    show({ view: 'shared' });
    expect(await screen.findByText('Handbook.pdf')).toBeInTheDocument();
    await userEvent.dblClick(await row('Team'));
    expect(server.navigate).toHaveBeenCalledWith({ to: '/welddrive', search: { folderId: 's2' } });
  });
});

describe('Uploads and All Files', () => {
  it('lists the newest upload first', async () => {
    server.files = [file('f1', 'Old.pdf'), file('f2', 'New.pdf', { createdAt: '2026-12-01T10:00:00Z' })];
    show({ view: 'uploads' });
    await row('New.pdf');
    expect(names()).toEqual(['New.pdf', 'Old.pdf']);
  });

  it('lists every file, the ones in folders too', async () => {
    show({ view: 'all-files' });
    await row('Offer.pdf');
    expect(names()).toEqual(['Offer.pdf', 'Plan.png', 'Lease.pdf', 'Budget.pdf', 'Invoice.pdf']);
  });
});

describe('loading', () => {
  it('says that loading failed, and tries again', async () => {
    server.fails = { 'files.list': new Error('boom') };
    show();
    const again = await screen.findByRole('button', { name: /try again/i });
    expect(screen.queryByText(words.page.emptyState.noFilesYet)).not.toBeInTheDocument();
    server.fails = {};
    await userEvent.click(again);
    expect(await screen.findByText('Offer.pdf')).toBeInTheDocument();
  });

  it('still shows the files to a role that may not read folders', async () => {
    server.fails = { 'folders.listAll': new ApiError('Forbidden', 403) };
    show();
    expect(await screen.findByText('Offer.pdf')).toBeInTheDocument();
  });

  it('says a drive without files is empty', async () => {
    server.files = [];
    server.folders = [];
    show();
    expect(await screen.findByText(words.page.emptyState.noFilesYet)).toBeInTheDocument();
  });
});

describe('the grid', () => {
  it('selects and opens cards, and is remembered', async () => {
    show();
    await row('Offer.pdf');
    await openGrid();
    await userEvent.click(await screen.findByRole('button', { name: 'Offer.pdf' }));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    await userEvent.dblClick(screen.getByRole('button', { name: 'Contracts' }));
    expect(await screen.findByRole('button', { name: 'Lease.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Offer.pdf' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('welddrive:view')).toBe('grid');
  });

  it('offers restoring and emptying in the trash', async () => {
    server.trash = {
      files: [{ id: 't1', fileName: 'Old.pdf', fileType: 'pdf', mimeType: 'application/pdf', fileSize: 1, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', deletedAt: '2026-12-20T10:00:00Z' }],
      folders: [folder('t2', 'Archive')],
    };
    window.localStorage.setItem('welddrive:view', 'grid');
    show({ view: 'trash' });
    fireEvent.contextMenu(await screen.findByRole('button', { name: 'Old.pdf' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: words.page.actions.restore }));
    await waitFor(() => expect(called('drive.restoreFile')).toEqual([['t1']]));
    await userEvent.click(screen.getByRole('button', { name: words.page.emptyTrash }));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: words.page.emptyTrash }));
    await waitFor(() => expect(called('drive.emptyTrash')).toHaveLength(1));
  });
});

describe('what a selection offers', () => {
  it('leaves out what a viewer may not do, and changes to another app’s file', async () => {
    show();
    fireEvent.click(await row('Budget.pdf'));
    expect(bar(words.page.selection.download)).toBeInTheDocument();
    for (const action of ['rename', 'move', 'delete'] as const) expect(bar(words.page.selection[action])).not.toBeInTheDocument();
    fireEvent.click(await row('Invoice.pdf'));
    for (const action of ['rename', 'move', 'delete', 'star'] as const) expect(bar(words.page.selection[action])).not.toBeInTheDocument();
  });

  it('stars what has no star yet, and takes stars away only when all have one', async () => {
    show();
    fireEvent.click(await row('Offer.pdf'));
    fireEvent.click(await row('Plan.png'), { ctrlKey: true });
    await userEvent.click(bar(words.page.selection.star)!);
    expect(called('files.star')).toEqual([['f1']]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(words.toasts.fileStarred));
    fireEvent.click(await row('Plan.png'));
    await userEvent.click(bar(words.page.actions.removeFromStarred)!);
    expect(called('files.star')).toEqual([['f1'], ['f2']]);
  });

  it('says how many items could not be deleted', async () => {
    server.fails = { 'folders.delete': new Error('boom') };
    show();
    fireEvent.click(await row('Marketing'));
    fireEvent.click(await row('Offer.pdf'), { ctrlKey: true });
    await userEvent.click(bar(words.page.selection.delete)!);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(words.toasts.itemFailed));
    expect(toast.success).toHaveBeenCalledWith(words.toasts.itemMovedToTrash);
  });

  it('restores or deletes for good in the trash', async () => {
    server.trash = { files: [], folders: [folder('t2', 'Archive')] };
    show({ view: 'trash' });
    fireEvent.click(await row('Archive'));
    await userEvent.click(bar(words.page.actions.restore)!);
    await waitFor(() => expect(called('drive.restoreFolder')).toEqual([['t2']]));
    fireEvent.click(await row('Archive'));
    await userEvent.click(bar(words.page.actions.deletePermanently)!);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: words.confirmDialog.deletePermanently.confirmLabel }));
    await waitFor(() => expect(called('drive.permanentDeleteFolder')).toEqual([['t2']]));
  });
});

describe('dropping', () => {
  const dropped = (over: { files?: File[]; id?: string }) => ({
    dataTransfer: { types: over.files ? ['Files'] : ['application/x-drive-file-id'], files: over.files ?? [], getData: () => over.id ?? '', dropEffect: '' },
  });

  it('uploads a file from the computer into the folder it is dropped on', async () => {
    show();
    const target = await row('Marketing');
    const event = dropped({ files: [new File(['x'], 'Quote.pdf', { type: 'application/pdf' })] });
    fireEvent.dragEnter(target, event);
    fireEvent.dragOver(target, event);
    fireEvent.drop(target, event);
    await waitFor(() => expect(called('files.create')).toEqual([[expect.objectContaining({ originalName: 'Quote.pdf', fileType: 'pdf', folderId: 'd2' })]]));
    expect(screen.queryByText(words.page.dragAndDrop.dropFilesToUpload)).not.toBeInTheDocument();
  });

  it('moves a dragged file into the folder', async () => {
    show();
    fireEvent.drop(await row('Marketing'), dropped({ id: 'f1' }));
    await waitFor(() => expect(called('files.move')).toEqual([['f1', { folderId: 'd2' }]]));
  });
});

describe('Details', () => {
  const details = async (name: string) => {
    fireEvent.contextMenu(await row(name));
    await userEvent.click(await screen.findByRole('menuitem', { name: words.page.actions.details }));
  };

  it('closes when its file goes to the trash', async () => {
    show();
    await details('Offer.pdf');
    expect(await screen.findByText(words.fileDetail.fields.mime)).toBeInTheDocument();
    await userEvent.click(screen.getByText('describe'));
    expect(called('files.update')).toEqual([['f1', { description: 'Signed copy' }]]);
    await userEvent.click(bar(words.page.selection.delete)!);
    await waitFor(() => expect(screen.queryByText(words.fileDetail.fields.mime)).not.toBeInTheDocument());
  });
});

// Both menus follow the same rules as the row's own menu.
describe.each([
  ['Details', words.page.actions.details, () => screen.getAllByRole('button', { name: en.common.actions.openMenu }).at(-1)!],
  ['the preview', words.page.actions.open, () => screen.getByRole('button', { name: words.filePreview.tooltips.moreOptions })],
])('the menu of %s', (_where, action, trigger) => {
  const openMenu = async (name: string) => {
    fireEvent.contextMenu(await row(name));
    await userEvent.click(await screen.findByRole('menuitem', { name: action }));
    await waitFor(() => expect(trigger()).toBeInTheDocument());
    await userEvent.click(trigger());
    return (await screen.findAllByRole('menuitem')).map((i) => i.textContent);
  };
  const changes = [words.page.actions.rename, words.page.actions.moveToFolder, words.page.actions.moveToTrash];

  it('offers changes to an editor', async () => {
    show();
    expect(await openMenu('Offer.pdf')).toEqual(expect.arrayContaining(changes));
    await userEvent.click(screen.getByRole('menuitem', { name: words.page.actions.addToStarred }));
    expect(called('files.star')).toEqual([['f1']]);
    await userEvent.click(trigger());
    await userEvent.click(await screen.findByRole('menuitem', { name: words.page.actions.rename }));
    expect(await screen.findByText(words.confirmDialog.renameFile.title)).toBeInTheDocument();
  });

  it('offers a viewer no changes', async () => {
    show();
    const offered = await openMenu('Budget.pdf');
    expect(offered).toContain(words.page.actions.download);
    for (const change of changes) expect(offered).not.toContain(change);
  });
});

describe('the preview', () => {
  const preview = () => screen.findByRole('dialog');

  it('steps through the files with the arrow keys and zooms with the plus key', async () => {
    show();
    await userEvent.dblClick(await row('Offer.pdf'));
    expect(within(await preview()).getAllByText('Offer.pdf').length).toBeGreaterThan(0);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('Plan.png'));
    expect(screen.getByRole('dialog')).toHaveTextContent('100%');
    fireEvent.keyDown(window, { key: '+' });
    await waitFor(() => expect(screen.getByRole('dialog')).not.toHaveTextContent('100%'));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveTextContent('Offer.pdf'));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes on a click beside the picture, not on the picture', async () => {
    show();
    await userEvent.dblClick(await row('Plan.png'));
    const picture = within(await preview()).getByRole('img', { name: 'Plan.png' });
    fireEvent.load(picture);
    fireEvent.click(picture);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(picture.parentElement!);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('opens the file a link names', async () => {
    const onFileLinkClosed = vi.fn();
    server.files = [file('f2', 'Plan.png', { fileType: 'image' })].map((f) => ({ ...f, fileName: f.name }));
    show({ fileId: 'f2', onFileLinkClosed });
    expect(await preview()).toHaveTextContent('Plan.png');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onFileLinkClosed).toHaveBeenCalled());
  });
});

describe('menus and dialogs', () => {
  const choose = async (name: string, action: string) => {
    fireEvent.contextMenu(await row(name));
    await userEvent.click(await screen.findByRole('menuitem', { name: action }));
  };

  it('renames, moves, stars, shares and deletes a file', async () => {
    show();
    await choose('Offer.pdf', words.page.actions.rename);
    const name = within(await screen.findByRole('dialog')).getByRole('textbox');
    await userEvent.clear(name);
    await userEvent.type(name, 'Final offer{Enter}');
    await waitFor(() => expect(called('files.update')).toEqual([['f1', { fileName: 'Final offer.pdf' }]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await choose('Offer.pdf', words.page.actions.moveToFolder);
    await userEvent.click(within(await screen.findByRole('dialog')).getByText('Marketing'));
    await userEvent.click(screen.getByRole('button', { name: words.moveToFolder.moveHere }));
    await waitFor(() => expect(called('files.move')).toEqual([['f1', { folderId: 'd2' }]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await choose('Offer.pdf', words.page.actions.addToStarred);
    expect(called('files.star')).toEqual([['f1']]);
    await choose('Offer.pdf', words.page.actions.share);
    expect(screen.getByText('Sharing a file')).toBeInTheDocument();

    await choose('Offer.pdf', words.page.actions.moveToTrash);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: words.confirmDialog.moveToTrash.confirmLabel }));
    await waitFor(() => expect(called('files.delete')).toEqual([['f1']]));
  });

  it('renames and deletes a folder, and opens New Folder empty every time', async () => {
    show();
    await choose('Marketing', words.page.actions.rename);
    const name = within(await screen.findByRole('dialog')).getByRole('textbox');
    await userEvent.clear(name);
    await userEvent.type(name, 'Brand{Enter}');
    await waitFor(() => expect(called('folders.update')).toEqual([['d2', { name: 'Brand' }]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await choose('Marketing', words.page.actions.moveToTrash);
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: words.confirmDialog.moveToTrash.confirmLabel }));
    await waitFor(() => expect(called('folders.delete')).toEqual([['d2']]));

    for (const typed of ['Draft', '']) {
      fireEvent(window, new Event('welddrive:create-folder'));
      const box = within(await screen.findByRole('dialog')).getByRole('textbox');
      expect(box).toHaveValue('');
      if (typed) await userEvent.type(box, typed);
      await userEvent.click(screen.getByRole('button', { name: words.createFolder.cancel }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    }
  });
});
