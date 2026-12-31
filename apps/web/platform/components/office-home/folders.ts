import type { DriveFolder } from '@/lib/api/domains/welddrive';
import type { SharedWithMe } from '@weldsuite/core-api-client/schemas/drive-shares';
import type { OfficeAppFile } from './office-app';

type Folder = Pick<DriveFolder, 'id' | 'name' | 'parentId'>;

const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name);

/** The WeldDrive folders with no folder around them that this person can see, by name. */
export function topFolders<T extends Folder>(folders: T[]): T[] {
  const ids = new Set(folders.map((f) => f.id));
  return folders.filter((f) => !f.parentId || !ids.has(f.parentId)).sort(byName);
}

/** The folders directly in `id`, by name. */
export function subfolders<T extends Folder>(folders: T[], id: string): T[] {
  return folders.filter((f) => f.parentId === id).sort(byName);
}

/** `id` and the folders around it, outermost first; empty for a folder this person can't see. */
export function folderTrail<T extends Folder>(folders: T[], id: string | null): T[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const trail: T[] = [];
  let next = id ? byId.get(id) : undefined;
  while (next && !trail.includes(next)) {
    trail.unshift(next);
    next = next.parentId ? byId.get(next.parentId) : undefined;
  }
  return trail;
}

/** The files someone shared with this person: on their own, or by the folder they are in. */
export function sharedFiles<T extends OfficeAppFile>(files: T[], shared: SharedWithMe, folders: Folder[]): T[] {
  const ids = new Set(shared.files.map((f) => f.id));
  const sharedFolders = new Set(shared.folders.map((f) => f.id));
  const inShared = (folderId: string) => sharedFolders.has(folderId) || folderTrail(folders, folderId).some((f) => sharedFolders.has(f.id));
  return files.filter((file) => (!!file.fileId && ids.has(file.fileId)) || (!!file.folderId && inShared(file.folderId)));
}
