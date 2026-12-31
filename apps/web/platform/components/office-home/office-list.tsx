import { useCallback, useState } from 'react';
import { Folder } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { MoveToFolderDialog } from '@/app/welddrive/components/move-to-folder-dialog';
import type { GroupConfig } from '@/components/entity-list';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import type { DriveFolder } from '@/lib/api/domains/welddrive';
import { useRouter } from '@/lib/router';
import type { OfficeApp, OfficeAppFile } from './office-app';
import { OfficeFileList, type OfficeFileColumn } from './office-file-list';
import { filePath, folderPath } from './paths';

/** A row of the list: a file, or a folder in the folder that is open. */
type Row<T> = T & { folder?: DriveFolder };

const NO_FOLDERS: DriveFolder[] = [];

function folderRow<T extends OfficeAppFile>(folder: DriveFolder): Row<T> {
  return {
    id: folder.id,
    name: folder.name,
    createdAt: Date.parse(folder.createdAt),
    updatedAt: Date.parse(folder.updatedAt),
    // Renaming and deleting a folder is WeldDrive's.
    canEdit: false,
    role: folder.accessRole,
    folder,
    // The list only reads what every file has; the app's own actions and columns skip folders below.
  } as Row<T>;
}

export interface OfficeListProps<T extends OfficeAppFile> {
  app: OfficeApp<T>;
  files: T[];
  /** The files could not be loaded. */
  failed?: boolean;
  onRetry: () => void;
  /** Folders to list before the files. */
  folders?: DriveFolder[];
  /** Said when there is nothing to list; the home page's words when not given. */
  empty?: { title: string; description: string };
  onCreate?: () => void;
  onOpen?: (file: T) => void;
  columns?: OfficeFileColumn<T>[];
  groups?: GroupConfig<T>[];
}

/**
 * An office app's files as the standard list, with what this member may do
 * with them: the home page, Shared with me, and a folder with its folders first.
 */
export function OfficeList<T extends OfficeAppFile>({ app, files, failed = false, onRetry, folders = NO_FOLDERS, empty, onCreate, onOpen, columns, groups }: Readonly<OfficeListProps<T>>) {
  const texts = app.useTexts();
  const preview = usePreviewMode();
  const { push } = useRouter();
  const { rename, move, remove, allows, menuItems, dialogs } = app.useActions();
  const canReadFolders = useCan('folders:read');
  const [moving, setMoving] = useState<Row<T> | null>(null);
  const { key, icon: Icon } = app;

  const open = useCallback(
    (row: Row<T>) => {
      if (row.folder) push(folderPath(key, row.id));
      else if (onOpen) onOpen(row);
      else push(filePath(key, row.id));
    },
    [key, onOpen, push],
  );
  const icon = useCallback((row: Row<T>) => (row.folder ? <Folder /> : <Icon />), [Icon]);
  const items = useCallback((row: Row<T>) => (row.folder ? [] : (menuItems?.(row) ?? [])), [menuItems]);

  if (failed) return <ErrorState message={texts.loadFailed} onRetry={onRetry} retryLabel={texts.retry} className="py-16" />;

  return (
    <>
      <OfficeFileList<Row<T>>
        files={folders.length ? [...folders.map((folder) => folderRow<T>(folder)), ...files] : files}
        labels={empty ? { ...texts, emptyTitle: empty.title, emptyDescription: empty.description } : texts}
        createLabel={texts.create}
        illustration={app.illustration}
        // Only where there are two kinds to tell apart.
        icon={folders.length ? icon : undefined}
        onOpen={open}
        onRename={rename}
        // The preview has no WeldDrive to move to.
        onMove={move && canReadFolders && !preview ? setMoving : undefined}
        onDelete={remove}
        allows={allows}
        menuItems={items}
        columns={columns}
        groups={groups}
        onCreate={onCreate}
        emptyStateClassName="min-h-[360px] py-12"
        deletePermanently={!!preview}
      />
      {moving && (
        <MoveToFolderDialog
          open
          onOpenChange={(next) => !next && setMoving(null)}
          itemName={moving.name || texts.untitled}
          currentFolderId={moving.folderId ?? null}
          onMove={(folderId) => move?.(moving, folderId)}
        />
      )}
      {dialogs}
    </>
  );
}
