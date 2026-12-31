import { describe, expect, it } from 'vitest';
import type { SharedWithMe } from '@weldsuite/core-api-client/schemas/drive-shares';
import { folderTrail, sharedFiles, subfolders, topFolders } from './folders';
import type { OfficeAppFile } from './office-app';
import { folderIdOf, folderPath } from './paths';

const folder = (id: string, name: string, parentId: string | null = null) => ({ id, name, parentId });
const folders = [folder('f_team', 'Team'), folder('f_clients', 'Clients'), folder('f_acme', 'Acme', 'f_clients'), folder('f_2026', '2026', 'f_acme'), folder('f_loose', 'Shared bit', 'f_hidden')];
const names = (list: { name: string }[]) => list.map((f) => f.name);
const file = (id: string, folderId: string | null = null): OfficeAppFile => ({ id, name: id, createdAt: 0, updatedAt: 0, canEdit: true, fileId: `file_${id}`, folderId });

describe('an office app’s folders', () => {
  it('lists the outermost folders by name, one whose parent is hidden included', () => {
    expect(names(topFolders(folders))).toEqual(['Clients', 'Shared bit', 'Team']);
    expect(names(subfolders(folders, 'f_clients'))).toEqual(['Acme']);
  });

  it('knows the way to a folder, and stops at a loop', () => {
    expect(names(folderTrail(folders, 'f_2026'))).toEqual(['Clients', 'Acme', '2026']);
    expect(folderTrail(folders, 'f_gone')).toEqual([]);
    expect(folderTrail([folder('a', 'A', 'b'), folder('b', 'B', 'a')], 'a')).toHaveLength(2);
  });

  it('reads the folder from its own path, in a workspace too', () => {
    expect(folderIdOf('weldsheets', `/w/acme${folderPath('weldsheets', 'f_1')}`)).toBe('f_1');
    expect(folderIdOf('welddocs', '/welddocs/doc_1')).toBeNull();
    expect(folderIdOf('welddocs', '/weldsheets/folders/f_1')).toBeNull();
  });

  it('counts a file as shared by itself or by a folder around it', () => {
    const shared = { files: [{ id: 'file_one' }], folders: [{ id: 'f_clients' }] } as unknown as SharedWithMe;
    const files = [file('one'), file('two'), file('three', 'f_clients'), file('four', 'f_2026'), file('five', 'f_team')];
    expect(sharedFiles(files, shared, folders).map((d) => d.id)).toEqual(['one', 'three', 'four']);
  });
});
