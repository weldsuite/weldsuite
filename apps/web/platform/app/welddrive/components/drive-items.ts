import type { ActiveFilter, SortState } from '@/components/entity-list';
import type { DriveFolder, UnifiedFile } from '@/lib/api/domains/welddrive';
import type { useI18n } from '@/lib/i18n/provider';
import { driveSourceKey, driveSourceLabel, fileKindLabel } from './drive-utils';

type DriveTranslations = ReturnType<typeof useI18n>['t'];

/** A folder or file in the shape the list and the grid render, or the line under an open empty folder. */
export interface DriveItem {
  id: string;
  kind: 'folder' | 'file' | 'empty';
  name: string;
  fileType: string;
  typeLabel: string;
  source: string;
  sourceLabel: string;
  fileSize: number | null;
  /** The last column's date: when the item last changed, or when it was deleted (trash). */
  date: string;
  isStarred: boolean;
  depth: number;
  _file?: UnifiedFile;
  _folder?: DriveFolder;
}

export function folderItem(folder: DriveFolder, t: DriveTranslations, depth = 0): DriveItem {
  return {
    id: `folder-${folder.id}`,
    kind: 'folder',
    name: folder.name,
    fileType: 'folder',
    typeLabel: t.welddrive.common.folder,
    source: 'drive',
    sourceLabel: '',
    fileSize: null,
    date: folder.deletedAt ?? folder.updatedAt ?? folder.createdAt,
    isStarred: false,
    depth,
    _folder: folder,
  };
}

export function fileItem(file: UnifiedFile, t: DriveTranslations, depth = 0): DriveItem {
  return {
    id: `${file.source}-${file.id}`,
    kind: 'file',
    name: file.name,
    fileType: file.fileType,
    typeLabel: fileKindLabel(file, t),
    source: driveSourceKey(file),
    sourceLabel: driveSourceLabel(file, t),
    fileSize: file.fileSize,
    date: file.deletedAt ?? file.updatedAt ?? file.createdAt,
    isStarred: file.isStarred,
    depth,
    _file: file,
  };
}

/** Folders and files as one flat list, folders first. */
export function toDriveItems(folders: DriveFolder[], files: UnifiedFile[], t: DriveTranslations): DriveItem[] {
  return [...folders.map((f) => folderItem(f, t)), ...files.map((f) => fileItem(f, t))];
}

function emptyFolderItem(folderId: string, depth: number): DriveItem {
  return {
    id: `empty-${folderId}`,
    kind: 'empty',
    name: '',
    fileType: '',
    typeLabel: '',
    source: '',
    sourceLabel: '',
    fileSize: null,
    date: '',
    isStarred: false,
    depth,
  };
}

function compareBy(columnId: string, a: DriveItem, b: DriveItem): number {
  switch (columnId) {
    case 'name':
      return a.name.localeCompare(b.name, undefined, { numeric: true });
    case 'fileType':
      return a.typeLabel.localeCompare(b.typeLabel);
    case 'source':
      return a.sourceLabel.localeCompare(b.sourceLabel);
    case 'fileSize':
      return (a.fileSize ?? 0) - (b.fileSize ?? 0);
    case 'date':
      return new Date(a.date).getTime() - new Date(b.date).getTime();
    default:
      return 0;
  }
}

/** `items` in the order of the clicked column, folders before files; no column keeps the order as is. */
export function sortDriveItems(items: DriveItem[], sort: SortState | null): DriveItem[] {
  if (!sort) return items;
  const direction = sort.direction === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
    return compareBy(sort.columnId, a, b) * direction;
  });
}

/**
 * What lies directly in the folder `parentId` (null: My Drive). An item whose
 * own folder isn't listed, because the caller can't open that folder, shows in
 * My Drive rather than nowhere.
 */
export function driveLevel(
  folders: DriveFolder[],
  files: UnifiedFile[],
  parentId: string | null,
): { folders: DriveFolder[]; files: UnifiedFile[] } {
  const known = new Set(folders.map((f) => f.id));
  const parentOf = (id: string | null | undefined) => (id && known.has(id) ? id : null);
  // An open folder that isn't listed itself (a link to one) still shows its own contents.
  const isIn = (id: string | null | undefined) =>
    parentId && !known.has(parentId) ? id === parentId : parentOf(id) === parentId;
  return {
    folders: folders.filter((f) => isIn(f.parentId)),
    files: files.filter((f) => isIn(f.folderId)),
  };
}

/** The list view of a folder level, with the contents of each expanded folder under its row. */
export function buildDriveTree(
  source: { folders: DriveFolder[]; files: UnifiedFile[]; expanded: ReadonlySet<string> },
  t: DriveTranslations,
  sort: SortState | null,
  parentId: string | null = null,
  depth = 0,
): DriveItem[] {
  const level = driveLevel(source.folders, source.files, parentId);
  // Sorted per level: a sort of the finished list would pull folders away from their contents.
  const items = sortDriveItems(
    [...level.folders.map((f) => folderItem(f, t, depth)), ...level.files.map((f) => fileItem(f, t, depth))],
    sort,
  );
  return items.flatMap((item) => {
    if (!item._folder || !source.expanded.has(item._folder.id)) return [item];
    const children = buildDriveTree(source, t, sort, item._folder.id, depth + 1);
    return [item, ...(children.length > 0 ? children : [emptyFolderItem(item._folder.id, depth + 1)])];
  });
}

const MB = 1024 * 1024;

function matchesSizeBucket(size: number, bucket: string): boolean {
  switch (bucket) {
    case 'small':
      return size < MB;
    case 'medium':
      return size >= MB && size < 10 * MB;
    case 'large':
      return size >= 10 * MB && size < 100 * MB;
    case 'huge':
      return size >= 100 * MB;
    default:
      return true;
  }
}

function matchesName(name: string, operator: string, value: string): boolean {
  const candidate = name.toLowerCase();
  const wanted = value.toLowerCase();
  switch (operator) {
    case 'contains':
      return candidate.includes(wanted);
    case 'not contains':
      return !candidate.includes(wanted);
    case 'is':
      return candidate === wanted;
    case 'is not':
      return candidate !== wanted;
    default:
      return true;
  }
}

function matchesFilter(item: DriveItem, { field, operator, value }: ActiveFilter): boolean {
  // "is" keeps the matches, any other operator keeps the non-matches
  const keep = (matches: boolean) => matches === (operator === 'is');
  switch (field) {
    case 'fileType':
      return keep(item.fileType === value);
    case 'source':
      return keep(item.source === value);
    case 'kind':
      return keep(item.kind === value);
    case 'isStarred':
      return keep(item.isStarred === (value === 'true'));
    case 'name':
      return matchesName(item.name, operator, value);
    case 'fileSize':
      // A folder has no size: neither small nor huge.
      return item.fileSize !== null && keep(matchesSizeBucket(item.fileSize, value));
    default:
      return true;
  }
}

/** The filters that are filled in far enough to narrow the list. */
export function filledFilters(filters: ActiveFilter[]): ActiveFilter[] {
  return filters.filter((f) => f.operator && f.value);
}

export function filterDriveItems(items: DriveItem[], filters: ActiveFilter[]): DriveItem[] {
  const filled = filledFilters(filters);
  return filled.length === 0 ? items : items.filter((item) => filled.every((f) => matchesFilter(item, f)));
}

/** Renaming, moving and trashing: a Drive file (other apps' files change there) the caller is more than a viewer of. */
export function canChangeDriveFile(file: Pick<UnifiedFile, 'source' | 'accessRole'>): boolean {
  return file.source === 'drive' && file.accessRole !== 'viewer';
}

export function canChangeDriveFolder(folder: Pick<DriveFolder, 'accessRole'>): boolean {
  return folder.accessRole !== 'viewer';
}

/** May the caller add files and folders here: in My Drive (no folder), and in a folder they may change. */
export function canAddTo(folder: Pick<DriveFolder, 'accessRole'> | undefined): boolean {
  return !folder || canChangeDriveFolder(folder);
}

/** Where a new folder goes: into the open folder, or into My Drive (null) when that one is only shared to look at. */
export function newFolderParentId(openFolderId: string | null, openFolder: DriveFolder | undefined): string | null {
  return canAddTo(openFolder) ? openFolderId : null;
}

/** The folder Back goes to: the one around `folder`, or My Drive (null) when that isn't listed. */
export function parentFolderId(folder: DriveFolder | undefined, folders: DriveFolder[]): string | null {
  return folders.find((f) => f.id === folder?.parentId)?.id ?? null;
}

/** The folders `folder` lies in, outermost first (without `folder` itself). */
export function folderAncestors(folder: DriveFolder | undefined, folders: DriveFolder[]): DriveFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: DriveFolder[] = [];
  let next = byId.get(folder?.parentId ?? '');
  while (next && next.id !== folder?.id && !path.includes(next)) {
    path.unshift(next);
    next = byId.get(next.parentId ?? '');
  }
  return path;
}

/** Does opening the file show the preview? Documents and other apps' records open in their own page. */
export function opensInPreview(file: Pick<UnifiedFile, 'isWeldDoc' | 'navigateTo' | 'fileType'>): boolean {
  return !file.isWeldDoc && !file.navigateTo && file.fileType !== 'document';
}
