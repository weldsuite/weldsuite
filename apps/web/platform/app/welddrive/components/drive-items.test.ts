import { describe, expect, it } from 'vitest';
import type { ActiveFilter } from '@/components/entity-list';
import type { DriveFolder, UnifiedFile } from '@/lib/api/domains/welddrive';
import {
  buildDriveTree,
  canAddTo,
  canChangeDriveFile,
  driveLevel,
  filterDriveItems,
  newFolderParentId,
  opensInPreview,
  parentFolderId,
  sortDriveItems,
  toDriveItems,
} from './drive-items';

const t = {
  welddrive: {
    common: { file: 'File', folder: 'Folder' },
    types: { pdf: 'PDF', image: 'Image' },
    filePreview: { unsupported: { fileLabel: '{fileType} file' } },
    page: { filters: { sources: { myDrive: 'My Drive', mail: 'WeldMail' } } },
  },
} as unknown as Parameters<typeof toDriveItems>[2];

const folder = (id: string, name: string, parentId: string | null = null) =>
  ({ id, name, parentId, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' }) as DriveFolder;

const file = (id: string, name: string, over: Partial<UnifiedFile> = {}) =>
  ({
    id,
    name,
    fileType: 'pdf',
    fileSize: 100,
    source: 'drive',
    folderId: null,
    isStarred: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: null,
    ...over,
  }) as UnifiedFile;

const filter = (field: string, operator: string, value: string): ActiveFilter => ({ id: field, field, operator, value });
const names = (items: { name: string }[]) => items.map((i) => i.name);

describe('buildDriveTree', () => {
  const folders = [folder('b', 'Beta'), folder('a', 'Alpha'), folder('a1', 'Alpha one', 'a')];
  const files = [file('1', 'Zebra.pdf'), file('2', 'Apple.pdf'), file('3', 'In alpha.pdf', { folderId: 'a' })];
  const tree = (expanded: string[], direction?: 'asc' | 'desc') =>
    buildDriveTree(
      { folders, files, expanded: new Set(expanded) },
      t,
      direction ? { columnId: 'name', direction } : null,
    );

  it('keeps the contents of an open folder under it when a column is sorted', () => {
    expect(tree(['a'], 'asc').map((i) => [i.name, i.depth])).toEqual([
      ['Alpha', 0],
      ['Alpha one', 1],
      ['In alpha.pdf', 1],
      ['Beta', 0],
      ['Apple.pdf', 0],
      ['Zebra.pdf', 0],
    ]);
    expect(names(tree(['a'], 'desc'))).toEqual(['Beta', 'Alpha', 'Alpha one', 'In alpha.pdf', 'Zebra.pdf', 'Apple.pdf']);
  });

  it('puts the "empty" line right under the empty folder', () => {
    expect(tree(['b'], 'asc').map((i) => i.id)).toEqual(['folder-a', 'folder-b', 'empty-b', 'drive-2', 'drive-1']);
  });

  it('shows an item in My Drive when its own folder is not listed', () => {
    const level = driveLevel(folders, [file('9', 'Orphan.pdf', { folderId: 'hidden' })], null);
    expect(names(level.files)).toEqual(['Orphan.pdf']);
  });
});

describe('sortDriveItems', () => {
  it('orders names with numbers as people count, folders first', () => {
    const items = toDriveItems([folder('z', 'Zoo')], [file('1', 'Scan 10'), file('2', 'Scan 2')], t);
    expect(names(sortDriveItems(items, { columnId: 'name', direction: 'asc' }))).toEqual(['Zoo', 'Scan 2', 'Scan 10']);
  });

  it('sorts the date column by the last change, and by the deletion in the trash', () => {
    const items = toDriveItems(
      [],
      [
        file('old', 'Old, edited today', { updatedAt: '2026-12-01T00:00:00Z' }),
        file('new', 'New', { createdAt: '2026-11-01T00:00:00Z' }),
        file('bin', 'Deleted', { deletedAt: '2026-12-20T00:00:00Z' }),
      ],
      t,
    );
    expect(names(sortDriveItems(items, { columnId: 'date', direction: 'desc' }))).toEqual([
      'Deleted',
      'Old, edited today',
      'New',
    ]);
  });
});

describe('every column and filter', () => {
  const small = file('f1', 'Alpha.zip', { fileType: 'image', fileSize: 10, source: 'mail' as UnifiedFile['source'], sourceLabel: 'WeldMail' });
  const big = file('f2', 'Beta.pdf', { fileType: 'pdf', fileSize: 200 * 1024 * 1024 });
  const rows = toDriveItems([], [big, small], t);

  it.each([
    ['name', ['Alpha.zip', 'Beta.pdf']],
    ['fileType', ['Alpha.zip', 'Beta.pdf']],
    ['fileSize', ['Alpha.zip', 'Beta.pdf']],
  ])('sorts by %s', (columnId, expected) => {
    expect(names(sortDriveItems(rows, { columnId, direction: 'asc' }))).toEqual(expected);
    expect(names(sortDriveItems(rows, { columnId, direction: 'desc' }))).toEqual([...expected].reverse());
  });

  it.each([
    ['name', 'contains', 'alp', ['Alpha.zip']],
    ['name', 'not contains', 'alp', ['Beta.pdf']],
    ['name', 'is', 'beta.pdf', ['Beta.pdf']],
    ['name', 'is not', 'beta.pdf', ['Alpha.zip']],
    ['source', 'is', 'mail', ['Alpha.zip']],
    ['fileSize', 'is', 'small', ['Alpha.zip']],
    ['fileSize', 'is', 'medium', []],
    ['fileSize', 'is', 'large', []],
    ['fileSize', 'is', 'huge', ['Beta.pdf']],
    ['fileSize', 'is not', 'huge', ['Alpha.zip']],
  ])('filters %s %s %s', (field, operator, value, expected) => {
    expect(names(filterDriveItems(rows, [filter(field, operator, value)]))).toEqual(expected);
  });
});

describe('filterDriveItems', () => {
  const items = toDriveItems(
    [folder('a', 'Alpha')],
    [
      file('1', 'Offer.pdf', { isStarred: true }),
      file('2', 'Photo.png', { fileType: 'image', fileSize: 5 * 1024 * 1024 }),
      file('3', 'Invoice.pdf', { source: 'mail' }),
    ],
    t,
  );

  it('applies every filter the list offers', () => {
    expect(names(filterDriveItems(items, [filter('kind', 'is', 'folder')]))).toEqual(['Alpha']);
    expect(names(filterDriveItems(items, [filter('source', 'is', 'mail')]))).toEqual(['Invoice.pdf']);
    expect(names(filterDriveItems(items, [filter('isStarred', 'is', 'true')]))).toEqual(['Offer.pdf']);
    expect(names(filterDriveItems(items, [filter('name', 'contains', 'O')]))).toEqual(['Offer.pdf', 'Photo.png', 'Invoice.pdf']);
    expect(names(filterDriveItems(items, [filter('fileType', 'is not', 'pdf')]))).toEqual(['Alpha', 'Photo.png']);
  });

  it('leaves folders out of a size filter: they have no size', () => {
    expect(names(filterDriveItems(items, [filter('fileSize', 'is', 'small')]))).toEqual(['Offer.pdf', 'Invoice.pdf']);
    expect(names(filterDriveItems(items, [filter('fileSize', 'is not', 'small')]))).toEqual(['Photo.png']);
  });

  it('ignores a filter that is still being filled in', () => {
    expect(filterDriveItems(items, [filter('kind', '', '')])).toHaveLength(4);
  });
});

describe('what a file allows', () => {
  it('is changed only from Drive, by an editor or owner', () => {
    expect(canChangeDriveFile({ source: 'drive', accessRole: 'owner' })).toBe(true);
    expect(canChangeDriveFile({ source: 'drive', accessRole: 'viewer' })).toBe(false);
    expect(canChangeDriveFile({ source: 'mail', accessRole: undefined })).toBe(false);
  });

  it('previews what has no page of its own', () => {
    expect(opensInPreview(file('1', 'a.pdf'))).toBe(true);
    expect(opensInPreview(file('1', 'a', { isWeldDoc: true }))).toBe(false);
    expect(opensInPreview(file('1', 'a', { navigateTo: '/weldflow/project/p' }))).toBe(false);
    expect(opensInPreview(file('1', 'a.docx', { fileType: 'document' }))).toBe(false);
  });
});

describe('the open folder', () => {
  const finance = { ...folder('a', 'Finance'), accessRole: 'viewer' } as DriveFolder;
  const invoices = { ...folder('a1', 'Invoices', 'a'), accessRole: 'editor' } as DriveFolder;

  it('takes files and folders unless it is only shared to look at', () => {
    expect([undefined, finance, invoices].map(canAddTo)).toEqual([true, false, true]);
    expect(newFolderParentId('a1', invoices)).toBe('a1');
    expect(newFolderParentId('a', finance)).toBeNull();
  });

  it('goes back to the folder around it, or to My Drive when that is not listed', () => {
    expect(parentFolderId(invoices, [finance, invoices])).toBe('a');
    expect(parentFolderId(invoices, [invoices])).toBeNull();
    expect(parentFolderId(finance, [finance, invoices])).toBeNull();
  });
});
