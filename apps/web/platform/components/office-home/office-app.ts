import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { OfficeFile, OfficeFileAction, OfficeFileListLabels, OfficeFileMenuItem } from './office-file-list';

/** The apps whose files are WeldDrive files with a home of their own: WeldDocs, WeldSheets and WeldBoard. The key is the app's path too. */
export type OfficeAppKey = 'welddocs' | 'weldsheets' | 'weldboard';

/** A file of one of them, with where WeldDrive keeps it. */
export interface OfficeAppFile extends OfficeFile {
  /** Its WeldDrive file and the folder that is in (null: My Drive); missing for one kept in the browser. */
  fileId?: string | null;
  folderId?: string | null;
}

/** What this member may do with the listed files; a missing one hides its menu item. */
export interface OfficeFileActions<T> {
  rename?: (file: T, name: string) => void;
  /** To a WeldDrive folder, or with null to My Drive. */
  move?: (file: T, folderId: string | null) => void;
  remove?: (file: T) => void;
  /** Refuses one of these for a file the caller may edit. */
  allows?: (file: T, action: OfficeFileAction) => boolean;
  /** Menu items only this app has. */
  menuItems?: (file: T) => OfficeFileMenuItem[];
  /** The dialogs those open. */
  dialogs?: ReactNode;
}

export interface OfficeAppTexts extends OfficeFileListLabels {
  /** "New document". */
  create: string;
  loadFailed: string;
  retry: string;
}

/**
 * What the shared pages (the list, Shared with me, a folder, Templates) need
 * of an app. Each app makes one, as a constant: its `use…` members are hooks.
 */
export interface OfficeApp<T extends OfficeAppFile = OfficeAppFile> {
  key: OfficeAppKey;
  /** What its permissions are about: `docs:create`. */
  resource: 'docs' | 'sheets' | 'boards';
  /** Before a file's name, where folders are listed too. */
  icon: LucideIcon;
  /** The empty list's picture. */
  illustration: ReactNode;
  useTexts: () => OfficeAppTexts;
  /** Every file, not only the recent ones: a folder and Shared with me pick theirs from it. */
  useEveryFile: () => { data?: T[]; isLoading: boolean; isError: boolean; refetch: () => unknown };
  useActions: () => OfficeFileActions<T>;
  /** Makes an empty file, in a WeldDrive folder or in My Drive, and opens it. */
  useCreateBlank: (folderId?: string) => () => void;
}
