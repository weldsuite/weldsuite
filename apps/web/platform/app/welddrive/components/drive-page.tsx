import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useCreateIntent } from '@/hooks/use-create-intent';
import { useNavigate } from '@tanstack/react-router';
import { useI18n } from '@/lib/i18n/provider';
import {
  Upload,
  LayoutGrid,
  List,
  ChevronLeft,
  ChevronRight,
  Star,
  FolderOpen,
  Folder,
  Search,
  Plus,
  MoreVertical,
  ExternalLink,
  Download,
  Pencil,
  FolderInput,
  Link,
  Trash,
  Trash2,
  Info,
  Copy,
  RotateCcw,
  X,
  FileText,
  FileSpreadsheet,
  FolderPlus,
  FileUp,
  FolderUp,
  Loader2,
  UserPlus,
  type LucideIcon,
  Presentation as PresentationIcon,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { cn } from '@/lib/utils';
import { FilePreviewModal } from './file-preview-modal';
import { CreateFolderDialog } from './create-folder-dialog';
import { DriveRenameDialog } from './drive-rename-dialog';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { MoveToFolderDialog } from './move-to-folder-dialog';
import { SendFileForSignatureItem } from '@/app/weldsign/start/send-for-signature-item';
import { FileDetailPanel } from './file-detail-panel';
import { ShareDialog, type DriveShareTarget } from './share-dialog';
import type { TaskComment } from '@/components/task-detail/task-detail-content';
import { DriveFileCard, DriveRestrictedIcon, canOpenInWeldSheets, downloadFile, fileTypeIcons, sourceBadgeStyles, driveLabelClass, formatFileSize, formatDate } from './drive-file-card';
import { useOpenInWeldSheets } from '@/app/weldsheets/use-sheet-files';
import { canOpenInWeldDocs, useOpenInWeldDocs } from '@/app/welddocs/use-doc-files';
import { canOpenInWeldBoard, useOpenInWeldBoard } from '@/app/weldboard/use-board-open';
import { canOpenInWeldSlides, useOpenInWeldSlides } from '@/app/weldslides/use-slide-files';
import { driveFileToUnified, driveItemLink, driveListParams, driveSourceKey, driveSourceLabel, isUploadedFile } from './drive-utils';
import { copyText } from '@/lib/clipboard';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { DriveFolderCard } from './drive-folder-card';
import { useAllFiles, useDriveFile, useDriveFiles, useDriveFolders, useAllDriveFolders, useStarDriveFile, useUpdateDriveFile, useDeleteDriveFile, useMoveDriveFile, useCreateDriveFile, useCreateDriveFolder, useUpdateDriveFolder, useDeleteDriveFolder, useDriveTrash, useRestoreDriveFile, useRestoreDriveFolder, usePermanentDeleteDriveFile, usePermanentDeleteDriveFolder, useEmptyDriveTrash, useSharedWithMe } from '@/hooks/queries/use-drive-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import { toast } from 'sonner';
import type { UnifiedFile, DriveFolder } from '@/lib/api/domains/welddrive';
import { EntityList, EmptyStateIllustration, type HeaderColumn, type FilterConfig, type ActiveFilter, type SortState } from '@/components/entity-list';
import { FilterPills } from '@/components/entity-list';
import { createDocument } from '@/lib/documents/api';
import { plural } from '@/lib/i18n/plural';
import { getLocale } from '@weldsuite/i18n';

type ViewMode = 'grid' | 'list';

export type DriveView = 'my-drive' | 'all-files' | 'recent' | 'starred' | 'shared' | 'uploads' | 'trash';

export interface DrivePageProps {
  view?: DriveView;
  typeFilter?: string;
  sourceFilter?: string;
  folderId?: string | null;
  /** A shared link (`/welddrive?file=…`): the file to open on arrival. */
  fileId?: string;
  /** Called when the linked file's preview closes, to drop the link from the URL. */
  onFileLinkClosed?: () => void;
}

/** Width the file Details panel takes on the right (FileDetailPanel's default). */
const DETAIL_PANEL_WIDTH = 500;

/** "1 file" / "3 files": picks the plural form for the UI language and fills in {count}. */
function countLabel(count: number, one: string, other: string): string {
  return plural(count, { one, other }, getLocale());
}

// Wrapper to give folders+files a unified shape for EntityList
interface DriveItem {
  id: string;
  kind: 'folder' | 'file';
  name: string;
  fileType: string;
  source: string;
  sourceLabel: string;
  fileSize: number | null;
  createdAt: string;
  isStarred: boolean;
  depth: number;
  _file?: UnifiedFile;
  _folder?: DriveFolder;
}

function toItems(folders: DriveFolder[], files: UnifiedFile[], depth = 0): DriveItem[] {
  const folderItems: DriveItem[] = folders.map(f => ({
    id: `folder-${f.id}`,
    kind: 'folder',
    name: f.name,
    fileType: 'folder',
    source: 'drive',
    sourceLabel: 'Drive',
    fileSize: null,
    createdAt: f.createdAt,
    isStarred: false,
    depth,
    _folder: f,
  }));
  const fileItems: DriveItem[] = files.map(f => ({
    id: `${f.source}-${f.id}`,
    kind: 'file',
    name: f.name,
    fileType: f.fileType,
    source: driveSourceKey(f),
    sourceLabel: f.sourceLabel,
    fileSize: f.fileSize,
    createdAt: f.createdAt,
    isStarred: f.isStarred,
    depth,
    _file: f,
  }));
  return [...folderItems, ...fileItems];
}

function buildTreeItems(
  allFolders: DriveFolder[],
  allFiles: UnifiedFile[],
  expandedFolders: Set<string>,
  parentId: string | null = null,
  depth = 0,
): DriveItem[] {
  const result: DriveItem[] = [];
  const childFolders = allFolders.filter(f => (f.parentId || null) === parentId);
  const childFiles = parentId
    ? allFiles.filter(f => f.folderId === parentId)
    : allFiles.filter(f => !f.folderId);

  for (const folder of childFolders) {
    result.push({
      id: `folder-${folder.id}`,
      kind: 'folder',
      name: folder.name,
      fileType: 'folder',
      source: 'drive',
      sourceLabel: 'Drive',
      fileSize: null,
      createdAt: folder.createdAt,
      isStarred: false,
      depth,
      _folder: folder,
    });
    if (expandedFolders.has(folder.id)) {
      const children = buildTreeItems(allFolders, allFiles, expandedFolders, folder.id, depth + 1);
      if (children.length > 0) {
        result.push(...children);
      } else {
        result.push({
          id: `empty-${folder.id}`,
          kind: 'file',
          name: '',
          fileType: '_empty',
          source: 'drive',
          sourceLabel: '',
          fileSize: null,
          createdAt: '',
          isStarred: false,
          depth: depth + 1,
        });
      }
    }
  }

  for (const file of childFiles) {
    result.push({
      id: `${file.source}-${file.id}`,
      kind: 'file',
      name: file.name,
      fileType: file.fileType,
      source: driveSourceKey(file),
      sourceLabel: file.sourceLabel,
      fileSize: file.fileSize,
      createdAt: file.createdAt,
      isStarred: file.isStarred,
      depth,
      _file: file,
    });
  }

  return result;
}

const MB = 1024 * 1024;

function matchesSizeBucket(size: number, bucket: string): boolean {
  switch (bucket) {
    case 'small': return size < MB;
    case 'medium': return size >= MB && size < 10 * MB;
    case 'large': return size >= 10 * MB && size < 100 * MB;
    case 'huge': return size >= 100 * MB;
    default: return true;
  }
}

function applyNameFilter(items: DriveItem[], operator: string, value: string): DriveItem[] {
  const val = value.toLowerCase();
  switch (operator) {
    case 'contains': return items.filter(i => i.name.toLowerCase().includes(val));
    case 'not contains': return items.filter(i => !i.name.toLowerCase().includes(val));
    case 'is': return items.filter(i => i.name.toLowerCase() === val);
    case 'is not': return items.filter(i => i.name.toLowerCase() !== val);
    default: return items;
  }
}

function applySizeFilter(items: DriveItem[], operator: string, value: string): DriveItem[] {
  if (operator === 'is') return items.filter(i => matchesSizeBucket(i.fileSize ?? 0, value));
  if (operator === 'is not') return items.filter(i => !matchesSizeBucket(i.fileSize ?? 0, value));
  return items;
}

// Applies one active filter (with a non-empty operator and value) to the items
function applyDriveFilter(items: DriveItem[], filter: ActiveFilter): DriveItem[] {
  const { field, operator, value } = filter;
  // "is" keeps the matches, any other operator keeps the non-matches
  const keep = (matches: (i: DriveItem) => boolean) =>
    items.filter(i => matches(i) === (operator === 'is'));

  switch (field) {
    case 'fileType': return keep(i => i.fileType === value);
    case 'source': return keep(i => i.source === value);
    case 'kind': return keep(i => i.kind === value);
    case 'isStarred': {
      const starred = value === 'true';
      return keep(i => i.isStarred === starred);
    }
    case 'name': return applyNameFilter(items, operator, value);
    case 'fileSize': return applySizeFilter(items, operator, value);
    default: return items;
  }
}

// ---------------------------------------------------------------------------
// Row "more" menu
// ---------------------------------------------------------------------------

interface DriveRowMenuActions {
  restoreFileMutation: ReturnType<typeof useRestoreDriveFile>;
  restoreFolderMutation: ReturnType<typeof useRestoreDriveFolder>;
  /** Asks first; the item is deleted for good once the person confirms. */
  onDeletePermanently: (item: DriveItem) => void;
  /** Drops an item the menu acted on from the selection. */
  forgetItem: (id: string) => void;
  openDocument: (id: string) => void;
  onToggleStar: (file: UnifiedFile) => void;
  onRename: (file: UnifiedFile) => void;
  onMoveToFolder: (file: UnifiedFile) => void;
  onCopyLink: (file: UnifiedFile) => void;
  onDeleteFile: (file: UnifiedFile) => void;
  onDetails: (file: UnifiedFile) => void;
  onShare: (file: UnifiedFile) => void;
  onShareFolder: (folder: DriveFolder) => void;
  onRenameFolder: (folder: DriveFolder) => void;
  onDuplicateFolder: (folder: DriveFolder) => void;
  onMoveFolder: (folder: DriveFolder) => void;
  onDeleteFolder: (folder: DriveFolder) => void;
}

interface DriveRowMenuContentProps {
  item: DriveItem;
  isTrashView: boolean;
  actions: DriveRowMenuActions;
  /** "end" under the row's ⋮ button, "start" at the pointer for a right-click. */
  align?: 'start' | 'end';
}

function TrashRowMenuContent({ item, actions, align = 'end' }: Readonly<Omit<DriveRowMenuContentProps, 'isTrashView'>>) {
  const { t } = useI18n();

  const handleRestore = () => {
    if (item.kind === 'file' && item._file) {
      actions.restoreFileMutation.mutate(item._file.id, {
        onSuccess: () => {
          actions.forgetItem(item.id);
          toast.success(t.welddrive.toasts.fileRestored);
        },
        onError: () => toast.error(t.welddrive.toasts.failedToRestoreFile),
      });
    } else if (item.kind === 'folder' && item._folder) {
      actions.restoreFolderMutation.mutate(item._folder.id, {
        onSuccess: () => {
          actions.forgetItem(item.id);
          toast.success(t.welddrive.toasts.folderRestored);
        },
        onError: () => toast.error(t.welddrive.toasts.failedToRestoreFolder),
      });
    }
  };

  const handleDeletePermanently = () => actions.onDeletePermanently(item);

  return (
    <DropdownMenuContent align={align} className="w-48" sideOffset={4}>
      <DropdownMenuItem onClick={handleRestore}>
        <RotateCcw className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.restore}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        className="text-red-600 focus:text-red-600 focus:bg-red-50 dark:focus:bg-red-950"
        onClick={handleDeletePermanently}
      >
        <Trash2 className="h-4 w-4 mr-0.5 text-red-600" />
        {t.welddrive.page.actions.deletePermanently}
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}

function FileRowMenuContent({ file, isStarred, actions, align }: Readonly<{
  file: UnifiedFile;
  isStarred: boolean;
  actions: DriveRowMenuActions;
  align: 'start' | 'end';
}>) {
  const { t } = useI18n();
  // A file from another module (Social, Mail, …) is starred, renamed, moved
  // and deleted there, not in Drive.
  const isDriveFile = file.source === 'drive';
  // A viewer opens and downloads; changing the file is for its owner and editors.
  const canChange = isDriveFile && file.accessRole !== 'viewer';
  const openInSheets = useOpenInWeldSheets();
  const openInDocs = useOpenInWeldDocs();
  const openInBoard = useOpenInWeldBoard();
  const openInSlides = useOpenInWeldSlides();
  return (
    <DropdownMenuContent align={align} className="w-52" sideOffset={4}>
      {file.isWeldDoc && (
        <DropdownMenuItem onClick={() => actions.openDocument(file.id)}>
          <FileText className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.openInWeldDocs}
        </DropdownMenuItem>
      )}
      {openInSheets && canOpenInWeldSheets(file) && (
        <DropdownMenuItem onClick={() => void openInSheets(file)}>
          <FileSpreadsheet className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.openInWeldSheets}
        </DropdownMenuItem>
      )}
      {openInDocs && canOpenInWeldDocs(file) && (
        <DropdownMenuItem onClick={() => void openInDocs(file)}>
          <FileText className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.openInWeldDocs}
        </DropdownMenuItem>
      )}
      {openInBoard && canOpenInWeldBoard(file) && (
        <DropdownMenuItem onClick={() => void openInBoard(file)}>
          <FileText className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.openInWeldBoard}
        </DropdownMenuItem>
      )}
      {openInSlides && canOpenInWeldSlides(file) && (
        <DropdownMenuItem onClick={() => void openInSlides(file)}>
          <PresentationIcon className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.openInWeldSlides}
        </DropdownMenuItem>
      )}
      {!file.isWeldDoc && file.url && (
        <DropdownMenuItem asChild>
          <a href={file.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="h-4 w-4 mr-0.5" />
            {t.welddrive.page.actions.openInNewTab}
          </a>
        </DropdownMenuItem>
      )}
      {!file.isWeldDoc && (file.source === 'drive' || file.url) && (
        <DropdownMenuItem onClick={() => downloadFile(file)}>
          <Download className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.download}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => actions.onDetails(file)}>
        <Info className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.details}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {isDriveFile && (
        <DropdownMenuItem onClick={() => actions.onToggleStar(file)}>
          <Star className={cn("h-4 w-4 mr-0.5", isStarred && "fill-yellow-400 text-yellow-400")} />
          {isStarred ? t.welddrive.page.actions.removeFromStarred : t.welddrive.page.actions.addToStarred}
        </DropdownMenuItem>
      )}
      {canChange && (
        <DropdownMenuItem onClick={() => actions.onRename(file)}>
          <Pencil className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.rename}
        </DropdownMenuItem>
      )}
      {canChange && (
        <DropdownMenuItem onClick={() => actions.onMoveToFolder(file)}>
          <FolderInput className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.moveToFolder}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => actions.onCopyLink(file)}>
        <Link className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.copyLink}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => actions.onShare(file)}>
        <UserPlus className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.share}
      </DropdownMenuItem>
      <SendFileForSignatureItem file={file} iconClassName="h-4 w-4 mr-0.5" />
      {canChange && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-red-600 focus:text-red-600 focus:bg-red-50 dark:focus:bg-red-950"
            onClick={() => actions.onDeleteFile(file)}
          >
            <Trash2 className="h-4 w-4 mr-0.5 text-red-600" />
            {t.welddrive.page.actions.moveToTrash}
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  );
}

function FolderRowMenuContent({ folder, actions, align }: Readonly<{
  folder: DriveFolder;
  actions: DriveRowMenuActions;
  align: 'start' | 'end';
}>) {
  const { t } = useI18n();
  // A viewer opens the folder; changing it is for its owner and editors.
  const canChange = folder.accessRole !== 'viewer';
  return (
    <DropdownMenuContent align={align} className="w-48" sideOffset={4}>
      <DropdownMenuItem onClick={() => actions.onShareFolder(folder)}>
        <UserPlus className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.share}
      </DropdownMenuItem>
      {canChange && (
        <DropdownMenuItem onClick={() => actions.onRenameFolder(folder)}>
          <Pencil className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.rename}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => actions.onDuplicateFolder(folder)}>
        <Copy className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.duplicate}
      </DropdownMenuItem>
      {canChange && (
        <>
          <DropdownMenuItem onClick={() => actions.onMoveFolder(folder)}>
            <FolderInput className="h-4 w-4 mr-0.5" />
            {t.welddrive.page.actions.moveToFolder}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-red-600 focus:text-red-600 focus:bg-red-50 dark:focus:bg-red-950"
            onClick={() => actions.onDeleteFolder(folder)}
          >
            <Trash2 className="h-4 w-4 mr-0.5 text-red-600" />
            {t.welddrive.page.actions.moveToTrash}
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenuContent>
  );
}

function DriveRowMenuContent({ item, isTrashView, actions, align = 'end' }: Readonly<DriveRowMenuContentProps>) {
  if (isTrashView) return <TrashRowMenuContent item={item} actions={actions} align={align} />;
  if (item.kind === 'file' && item._file) {
    return <FileRowMenuContent file={item._file} isStarred={item.isStarred} actions={actions} align={align} />;
  }
  if (item.kind === 'folder' && item._folder) {
    return <FolderRowMenuContent folder={item._folder} actions={actions} align={align} />;
  }
  return null;
}

// Right-click menu: the row's own menu, opened at the pointer. The anchor sits
// on <body> so the pointer coordinates apply whatever the page's layout.
function DriveContextMenu({ menu, isTrashView, actions, onClose }: Readonly<{
  menu: { item: DriveItem; x: number; y: number } | null;
  isTrashView: boolean;
  actions: DriveRowMenuActions;
  onClose: () => void;
}>) {
  return (
    <DropdownMenu open={!!menu} onOpenChange={(open) => { if (!open) onClose(); }} modal={false}>
      {createPortal(
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none fixed h-0 w-0"
            style={{ left: menu?.x ?? 0, top: menu?.y ?? 0 }}
          />
        </DropdownMenuTrigger>,
        document.body,
      )}
      {menu && <DriveRowMenuContent item={menu.item} isTrashView={isTrashView} actions={actions} align="start" />}
    </DropdownMenu>
  );
}

// "Modified" column: the auto-delete countdown in the trash, the created date elsewhere
function DriveModifiedCell({ item, isTrashView, compact = false }: Readonly<{ item: DriveItem; isTrashView: boolean; compact?: boolean }>) {
  const { t } = useI18n();
  const deletedAt = item._file?.deletedAt ?? item._folder?.deletedAt;
  if (isTrashView && deletedAt) {
    const daysLeft = Math.max(0, 30 - Math.floor((Date.now() - new Date(deletedAt).getTime()) / 86400000));
    return <span className={cn(compact ? 'text-[11px]' : 'text-sm', 'font-mono text-orange-500')}>{daysLeft === 0 ? t.welddrive.page.trash.deletingSoon : t.welddrive.page.trash.deletesIn.replace('{days}', String(daysLeft))}</span>;
  }
  return <span className={cn(compact ? 'text-[11px]' : 'text-sm', 'tabular-nums')}>{formatDate(item.createdAt)}</span>;
}

type DragGhost = { name: string; iconHtml: string; x: number; y: number };

// Cursor-following preview shown while a file row is dragged
function DriveDragGhost({ ghost }: Readonly<{ ghost: DragGhost | null }>) {
  if (!ghost) return null;

  return (
    <div
      className="fixed z-[9999] pointer-events-none transition-opacity duration-150"
      style={{ left: `${ghost.x}px`, top: `${ghost.y}px` }}
    >
      <div
        className="flex items-center gap-1.5 h-[50px] px-4 bg-white border border-[#dadce0] rounded-xl max-w-[320px] animate-in fade-in zoom-in-95 duration-150"
        style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.08)' }}
      >
        <span className="shrink-0 [&>svg]:h-4 [&>svg]:w-4" dangerouslySetInnerHTML={{ __html: ghost.iconHtml }} />
        <span className="text-sm font-medium text-gray-900 truncate">{ghost.name}</span>
      </div>
    </div>
  );
}

// Overlay shown while files are dragged over the page
function DriveDropOverlay({ visible, hasCurrentFolder }: Readonly<{ visible: boolean; hasCurrentFolder: boolean }>) {
  const { t } = useI18n();
  if (!visible) return null;

  return (
    <div className="absolute inset-0 z-50 bg-primary/5 border-[2.5px] border-dashed border-primary rounded-lg flex items-center justify-center pointer-events-none">
      <div className="flex flex-col items-center gap-2 text-primary">
        <Upload className="h-10 w-10" />
        <p className="text-lg font-semibold">{t.welddrive.page.dragAndDrop.dropFilesToUpload}</p>
        <p className="text-sm text-muted-foreground">{t.welddrive.page.dragAndDrop.dropFilesDescription.replace('{destination}', hasCurrentFolder ? t.welddrive.page.dragAndDrop.currentFolder : t.welddrive.page.dragAndDrop.myDrive)}</p>
      </div>
    </div>
  );
}

type DriveTranslations = ReturnType<typeof useI18n>['t'];

/** Is the open view still loading? Trash renders from its own query; Shared with me from the shares. */
function viewIsLoading(view: DriveView, filesLoading: boolean, sharedLoading: boolean): boolean {
  if (view === 'trash') return false;
  return view === 'shared' ? sharedLoading : filesLoading;
}

function getDriveEmptyState(
  t: DriveTranslations,
  view: DriveView,
  isTrashView: boolean,
  onUploadClick: () => void,
) {
  const illustration = (Icon: typeof Trash) => (
    <EmptyStateIllustration>
      <Icon className="h-24 w-24 text-[#e0e0e0] dark:text-white/8" strokeWidth={0.5} />
    </EmptyStateIllustration>
  );

  if (isTrashView) {
    return {
      icon: illustration(Trash),
      title: t.welddrive.page.emptyState.trashEmpty,
      description: t.welddrive.page.emptyState.trashEmptyDescription,
    };
  }
  if (view === 'starred') {
    return {
      icon: illustration(Star),
      title: t.welddrive.page.emptyState.noStarredFiles,
      description: t.welddrive.page.emptyState.noStarredDescription,
    };
  }
  if (view === 'shared') {
    return {
      icon: illustration(UserPlus),
      title: t.welddrive.page.emptyState.nothingShared,
      description: t.welddrive.page.emptyState.nothingSharedDescription,
    };
  }
  return {
    icon: illustration(Folder),
    title: t.welddrive.page.emptyState.noFilesYet,
    description: t.welddrive.page.emptyState.noFilesDescription,
    action: {
      label: t.welddrive.page.uploadFiles,
      onClick: onUploadClick,
    },
  };
}

export function DrivePage({ view = 'my-drive', typeFilter, sourceFilter, folderId: initialFolderId, fileId: linkedFileId, onFileLinkClosed }: Readonly<DrivePageProps>) {
  const navigate = useNavigate();
  const { t } = useI18n();

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(initialFolderId || null);
  const sidebarView: DriveView = view;
  const activeTypeFilter = typeFilter || '';
  const activeSourceFilter = sourceFilter || '';
  const [previewFile, setPreviewFile] = useState<UnifiedFile | null>(null);
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [page, setPage] = useState(1);
  const [sortState, setSortState] = useState<SortState | null>(null);
  const [renameFile, setRenameFile] = useState<UnifiedFile | null>(null);
  const [detailFile, setDetailFile] = useState<UnifiedFile | null>(null);
  const [deleteFile, setDeleteFile] = useState<UnifiedFile | null>(null);
  const [moveFile, setMoveFile] = useState<UnifiedFile | null>(null);
  const [renameFolder, setRenameFolder] = useState<DriveFolder | null>(null);
  const [deleteFolder, setDeleteFolder] = useState<DriveFolder | null>(null);
  const [moveFolder, setMoveFolder] = useState<DriveFolder | null>(null);
  const [shareTarget, setShareTarget] = useState<DriveShareTarget | null>(null);
  const handleShareFile = useCallback((file: UnifiedFile) => setShareTarget({ kind: 'file', file }), []);
  const handleShareFolder = useCallback((folder: DriveFolder) => setShareTarget({ kind: 'folder', folder }), []);
  const [contextMenu, setContextMenu] = useState<{ item: DriveItem; x: number; y: number } | null>(null);
  const [confirmPurgeSelection, setConfirmPurgeSelection] = useState(false);
  // The trash row the person chose "Delete permanently" on, until they confirm.
  const [purgeItem, setPurgeItem] = useState<DriveItem | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [fileComments, setFileComments] = useState<Record<string, TaskComment[]>>({});
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastSelectedIdRef = useRef<string | null>(null);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
  }, []);

  const forgetItem = useCallback((id: string) => {
    setSelectedIds(prev => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  // Escape to deselect
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearSelection();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [clearSelection]);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<DragGhost | null>(null);
  const [draggingFileId, setDraggingFileId] = useState<string | null>(null);
  const emptyImg = useRef<HTMLImageElement | null>(null);

  // Create a 1x1 transparent image to hide native drag ghost
  useEffect(() => {
    const img = new Image();
    img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    emptyImg.current = img;
  }, []);

  // Mutations
  const starMutation = useStarDriveFile();
  const updateMutation = useUpdateDriveFile();
  const deleteMutation = useDeleteDriveFile();
  const moveMutation = useMoveDriveFile();
  const createFolderMutation = useCreateDriveFolder();
  const updateFolderMutation = useUpdateDriveFolder();
  const deleteFolderMutation = useDeleteDriveFolder();
  const restoreFileMutation = useRestoreDriveFile();
  const restoreFolderMutation = useRestoreDriveFolder();
  const permanentDeleteFileMutation = usePermanentDeleteDriveFile();
  const permanentDeleteFolderMutation = usePermanentDeleteDriveFolder();
  const emptyTrashMutation = useEmptyDriveTrash();

  const isTrashView = sidebarView === 'trash';
  const { data: trashData } = useDriveTrash();

  // Sync folder from URL
  useEffect(() => {
    setCurrentFolderId(initialFolderId || null);
  }, [initialFolderId]);

  // Page-level drag-and-drop
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounter = useRef(0);
  const createFileMutation = useCreateDriveFile();
  const { uploadFile } = useFileUpload({ folder: 'drive' });

  const handlePageDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingOver(true);
    }
  }, []);

  const handlePageDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current--;
    if (dragCounter.current === 0) {
      setIsDraggingOver(false);
    }
  }, []);

  const handlePageDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const guessFileType = (mimeType: string) => {
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType === 'application/pdf') return 'pdf';
    if (mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType.includes('csv')) return 'spreadsheet';
    if (mimeType.includes('presentation') || mimeType.includes('powerpoint')) return 'presentation';
    if (mimeType.includes('document') || mimeType.includes('word')) return 'document';
    if (mimeType.includes('zip') || mimeType.includes('rar') || mimeType.includes('tar')) return 'archive';
    return 'file';
  };

  const uploadFiles = useCallback(async (files: File[]) => {
    if (files.length === 0) return;

    // One toast for the batch: "Uploading…" turns into the result once done.
    const toastId = toast.loading(countLabel(files.length, t.welddrive.toasts.uploadingOne, t.welddrive.toasts.uploadingMany));
    let uploaded = 0;

    for (const file of files) {
      try {
        const result = await uploadFile(file);
        if (!result) {
          toast.error(t.welddrive.toasts.uploadFailed.replace('{name}', file.name));
        } else {
          await createFileMutation.mutateAsync({
            fileName: result.fileName || file.name,
            originalName: file.name,
            mimeType: result.mimeType || file.type,
            fileSize: result.fileSize || file.size,
            fileType: guessFileType(file.type),
            storagePath: result.fileKey || '',
            fileKey: result.fileKey,
            url: result.url,
            folderId: currentFolderId || undefined,
          });
          uploaded++;
        }
      } catch {
        toast.error(t.welddrive.toasts.uploadFailed.replace('{name}', file.name));
      }
    }
    if (uploaded > 0) {
      toast.success(countLabel(uploaded, t.welddrive.toasts.uploadedOne, t.welddrive.toasts.uploadedMany), { id: toastId });
    } else {
      toast.dismiss(toastId);
    }
  }, [uploadFile, createFileMutation, currentFolderId, t]);

  const handleUploadClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFolderUploadClick = useCallback(() => {
    folderInputRef.current?.click();
  }, []);

  const handleFileInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    void uploadFiles(files);
  }, [uploadFiles]);

  const handlePageDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current = 0;
    setIsDraggingOver(false);

    // Internal file drag — move to root (out of folder)
    const fileId = e.dataTransfer.getData('application/x-drive-file-id');
    if (fileId) {
      moveMutation.mutate({ id: fileId, folderId: null }, {
        onSuccess: () => toast.success(t.welddrive.toasts.movedToMyDrive),
        onError: () => toast.error(t.welddrive.toasts.failedToMoveFile),
      });
      return;
    }

    await uploadFiles(Array.from(e.dataTransfer.files));
  }, [uploadFiles, moveMutation, t]);

  // Listen for create-folder event from sidebar
  useEffect(() => {
    const handler = () => setShowCreateFolder(true);
    window.addEventListener('welddrive:create-folder', handler);
    return () => window.removeEventListener('welddrive:create-folder', handler);
  }, []);
  useCreateIntent(() => setShowCreateFolder(true), { kind: 'folder' });

  // Determine which data source to use based on view
  const useAggregated = sidebarView === 'all-files' || sidebarView === 'recent' || !!activeSourceFilter;
  const showFolders = sidebarView === 'my-drive' && !activeSourceFilter;

  // Query params for the active view. They go into the query key, so they
  // must stay the same object from render to render (Recent's start date is
  // rounded to the day for that reason).
  const listParams = useMemo(
    () => driveListParams(sidebarView, { page, type: activeTypeFilter, source: activeSourceFilter }),
    [page, activeTypeFilter, activeSourceFilter, sidebarView],
  );

  const allFilesQuery = useAllFiles(useAggregated ? listParams : undefined);
  const driveFilesQuery = useDriveFiles(!useAggregated ? listParams : undefined);
  const foldersQuery = useDriveFolders(showFolders ? currentFolderId : undefined);
  const allFoldersQuery = useAllDriveFolders();
  // Shared with me: what teammates shared with the current user (drive_shares).
  const sharedQuery = useSharedWithMe(sidebarView === 'shared');
  const allFolders = useMemo(() => allFoldersQuery.data?.data || [], [allFoldersQuery.data]);

  const activeQuery = useAggregated ? allFilesQuery : driveFilesQuery;
  const rawFiles = useMemo(() => activeQuery.data?.data || [], [activeQuery.data]);
  const nonTrashFolders = useMemo(
    () => (showFolders ? foldersQuery.data?.data : []) || [],
    [showFolders, foldersQuery.data]
  );
  const folders = useMemo(() => {
    if (isTrashView) return trashData?.folders || [];
    if (sidebarView === 'shared') return sharedQuery.data?.folders || [];
    return nonTrashFolders;
  }, [isTrashView, trashData, sidebarView, sharedQuery.data, nonTrashFolders]);
  const isLoading = viewIsLoading(sidebarView, activeQuery.isLoading, sharedQuery.isLoading);

  // Apply client-side view filters
  const files = useMemo(() => {
    let result = rawFiles;

    if (sidebarView === 'starred') {
      result = result.filter(f => f.isStarred);
    }

    if (sidebarView === 'uploads') {
      // Files uploaded to Drive itself, newest first: not the documents,
      // sheets and boards the apps keep in Drive, nor a module's records.
      result = result.filter(isUploadedFile);
      result = [...result].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }

    if (sidebarView === 'shared') {
      // Newest share first, as the API orders them.
      return sharedQuery.data?.files || [];
    }

    if (sidebarView === 'trash') {
      // Trash returns raw rows; map them to the list shape (field names differ)
      return (trashData?.files || []).map(driveFileToUnified);
    }

    return result;
  }, [rawFiles, sidebarView, trashData, sharedQuery.data]);

  const query = searchQuery.trim().toLowerCase();
  const items = useMemo(() => {
    if (query) {
      // Search the whole drive, not only the folder level that is open.
      const searchFolders = showFolders ? allFolders : folders;
      return toItems(
        searchFolders.filter(f => f.name.toLowerCase().includes(query)),
        files.filter(f => f.name.toLowerCase().includes(query)),
      );
    }
    if (showFolders && allFolders.length > 0) {
      return buildTreeItems(allFolders, files, expandedFolders, currentFolderId);
    }
    return toItems(folders, files);
  }, [query, folders, files, allFolders, expandedFolders, showFolders, currentFolderId]);

  // The preview and Details panel keep the file they opened with; show the
  // list's current copy of it so a star or rename shows up there too.
  const latestFile = useCallback(
    (file: UnifiedFile | null) =>
      file ? (files.find(f => f.id === file.id && f.source === file.source) ?? file) : null,
    [files],
  );
  const currentPreviewFile = useMemo(() => latestFile(previewFile), [latestFile, previewFile]);
  const currentDetailFile = useMemo(() => latestFile(detailFile), [latestFile, detailFile]);

  const handleFolderOpen = (folderId: string) => {
    // A shared folder opens in My Drive, where its contents are listed.
    if (sidebarView === 'shared') {
      navigate({ to: '/welddrive', search: { folderId } });
      return;
    }
    setCurrentFolderId(folderId);
    clearSelection();
    setPage(1);
  };

  const handleNavigateUp = () => {
    setCurrentFolderId(null);
    clearSelection();
    setPage(1);
  };

  // Open a native document inline (full-screen route), replacing the old
  // external-app launch.
  const openDocument = useCallback(
    (id: string) => navigate({ to: '/documents/$fileId', params: { fileId: id } }),
    [navigate],
  );

  // Create a standalone drive document and open it inline.
  const handleCreateDocument = useCallback(async () => {
    try {
      const id = await createDocument({
        name: t.welddrive.page.untitledDocument,
        folderId: currentFolderId,
      });
      navigate({ to: '/documents/$fileId', params: { fileId: id } });
    } catch {
      toast.error(t.welddrive.toasts.failedToCreateDocument);
    }
  }, [currentFolderId, navigate, t]);

  const handleFileClick = useCallback((file: UnifiedFile) => {
    if (file.isWeldDoc) {
      openDocument(file.id);
    } else if (file.navigateTo) {
      navigate({ to: file.navigateTo });
    } else if (file.fileType === 'document') {
      // Native or uploaded documents (no module-specific route) open in the
      // inline editor; the DOCX load fallback imports uploaded .docx on open.
      openDocument(file.id);
    } else {
      setPreviewFile(file);
    }
  }, [openDocument, navigate]);

  const linkedFileQuery = useDriveFile(linkedFileId);
  const openedLinkRef = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedFileId) {
      openedLinkRef.current = null;
      return;
    }
    const row = linkedFileQuery.data?.data;
    if (!row || openedLinkRef.current === linkedFileId) return;
    openedLinkRef.current = linkedFileId;
    if (row.folderId) setCurrentFolderId(row.folderId);
    handleFileClick(driveFileToUnified(row));
  }, [linkedFileId, linkedFileQuery.data, handleFileClick]);
  useEffect(() => {
    if (!linkedFileId || !linkedFileQuery.isError || openedLinkRef.current === linkedFileId) return;
    openedLinkRef.current = linkedFileId;
    toast.error(t.welddrive.toasts.linkedFileNotFound);
    onFileLinkClosed?.();
  }, [linkedFileId, linkedFileQuery.isError, onFileLinkClosed, t]);

  const handleClosePreview = useCallback(() => {
    setPreviewFile(null);
    if (linkedFileId) onFileLinkClosed?.();
  }, [linkedFileId, onFileLinkClosed]);

  const toggleFolderExpanded = useCallback((folderId: string) => {
    setExpandedFolders(prev => {
      const next = new Set(prev);
      if (next.has(folderId)) {
        next.delete(folderId);
      } else {
        next.add(folderId);
      }
      return next;
    });
  }, []);

  const sortedItemsRef = useRef<DriveItem[]>([]);

  const handleItemClick = useCallback((item: DriveItem, e: React.MouseEvent) => {
    if (e.ctrlKey || e.metaKey) {
      // Toggle individual item
      setSelectedIds(prev => {
        const next = new Set(prev);
        if (next.has(item.id)) {
          next.delete(item.id);
        } else {
          next.add(item.id);
        }
        return next;
      });
      lastSelectedIdRef.current = item.id;
    } else if (e.shiftKey && lastSelectedIdRef.current) {
      // Range select
      const list = sortedItemsRef.current;
      const lastIdx = list.findIndex(i => i.id === lastSelectedIdRef.current);
      const curIdx = list.findIndex(i => i.id === item.id);
      if (lastIdx >= 0 && curIdx >= 0) {
        const start = Math.min(lastIdx, curIdx);
        const end = Math.max(lastIdx, curIdx);
        const rangeIds = list.slice(start, end + 1).map(i => i.id);
        setSelectedIds(prev => {
          const next = new Set(prev);
          rangeIds.forEach(id => next.add(id));
          return next;
        });
      }
    } else {
      // Simple click — select only this item
      setSelectedIds(new Set([item.id]));
      lastSelectedIdRef.current = item.id;
    }
  }, []);

  const handleItemDoubleClick = useCallback((item: DriveItem) => {
    if (item.kind === 'folder' && item._folder && sidebarView === 'shared') {
      navigate({ to: '/welddrive', search: { folderId: item._folder.id } });
    } else if (item.kind === 'folder' && item._folder) {
      toggleFolderExpanded(item._folder.id);
    } else if (item._file) {
      handleFileClick(item._file);
    }
  }, [sidebarView, navigate, toggleFolderExpanded, handleFileClick]);

  // Filter configs
  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'fileType',
      label: t.welddrive.page.filters.type,
      options: [
        { value: 'image', label: t.welddrive.page.filters.fileTypes.images },
        { value: 'video', label: t.welddrive.page.filters.fileTypes.videos },
        { value: 'audio', label: t.welddrive.page.filters.fileTypes.audio },
        { value: 'pdf', label: t.welddrive.page.filters.fileTypes.pdfs },
        { value: 'document', label: t.welddrive.page.filters.fileTypes.documents },
        { value: 'rich-document', label: t.welddrive.page.filters.fileTypes.richDocuments },
        { value: 'spreadsheet', label: t.welddrive.page.filters.fileTypes.spreadsheets },
        { value: 'presentation', label: t.welddrive.page.filters.fileTypes.presentations },
        { value: 'recording', label: t.welddrive.page.filters.fileTypes.recordings },
        { value: 'whiteboard', label: t.welddrive.page.filters.fileTypes.whiteboards },
        { value: 'archive', label: t.welddrive.page.filters.fileTypes.archives },
        { value: 'code', label: t.welddrive.page.filters.fileTypes.code },
        { value: 'folder', label: t.welddrive.page.filters.fileTypes.folders },
        { value: 'file', label: t.welddrive.page.filters.fileTypes.other },
      ],
    },
    {
      field: 'source',
      label: t.welddrive.page.filters.source,
      options: [
        { value: 'drive', label: t.welddrive.page.filters.sources.myDrive },
        { value: 'projects', label: t.welddrive.page.filters.sources.projects },
        { value: 'documents', label: t.welddrive.page.filters.sources.documents },
        { value: 'whiteboards', label: t.welddrive.page.filters.sources.whiteboards },
        { value: 'mail', label: t.welddrive.page.filters.sources.mail },
        { value: 'voip', label: t.welddrive.page.filters.sources.voip },
        { value: 'meetings', label: t.welddrive.page.filters.sources.meetings },
        { value: 'social', label: t.welddrive.page.filters.sources.social },
      ],
    },
    {
      field: 'kind',
      label: t.welddrive.page.filters.kind,
      options: [
        { value: 'file', label: t.welddrive.page.filters.kinds.files },
        { value: 'folder', label: t.welddrive.page.filters.kinds.folders },
      ],
    },
    {
      field: 'isStarred',
      label: t.welddrive.page.filters.starred,
      filterType: 'boolean' as const,
      options: [
        { value: 'true', label: t.welddrive.page.filters.starredOptions.starred },
        { value: 'false', label: t.welddrive.page.filters.starredOptions.notStarred },
      ],
    },
    {
      field: 'name',
      label: t.welddrive.page.filters.name,
      filterType: 'text' as const,
      options: [],
    },
    {
      field: 'fileSize',
      label: t.welddrive.page.filters.size,
      options: [
        { value: 'small', label: t.welddrive.page.filters.sizes.small },
        { value: 'medium', label: t.welddrive.page.filters.sizes.medium },
        { value: 'large', label: t.welddrive.page.filters.sizes.large },
        { value: 'huge', label: t.welddrive.page.filters.sizes.huge },
      ],
    },
  ], [t]);

  const applyFilters = useCallback((allItems: DriveItem[], activeFilters: ActiveFilter[]) => {
    let result = allItems;
    activeFilters.forEach(filter => {
      if (!filter.operator || !filter.value) return;
      result = applyDriveFilter(result, filter);
    });
    return result;
  }, []);

  const handleSort = useCallback((columnId: string) => {
    setSortState(prev => {
      if (prev?.columnId === columnId) {
        if (prev.direction === 'asc') return { columnId, direction: 'desc' as const };
        return null;
      }
      return { columnId, direction: 'asc' as const };
    });
  }, []);

  const sortedItems = useMemo(() => {
    if (!sortState) return items;
    const { columnId, direction } = sortState;
    const dir = direction === 'asc' ? 1 : -1;
    return [...items].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      switch (columnId) {
        case 'name':
          return a.name.localeCompare(b.name) * dir;
        case 'fileType':
          return a.fileType.localeCompare(b.fileType) * dir;
        case 'source':
          return a.source.localeCompare(b.source) * dir;
        case 'fileSize':
          return ((a.fileSize ?? 0) - (b.fileSize ?? 0)) * dir;
        case 'createdAt':
          return (new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()) * dir;
        default:
          return 0;
      }
    });
  }, [items, sortState]);
  sortedItemsRef.current = sortedItems;

  // Drop ids that left the list (restored, trashed, deleted, filtered out): the
  // selection bar must only count what is still there.
  useEffect(() => {
    setSelectedIds(prev => {
      if (prev.size === 0) return prev;
      const present = new Set(sortedItems.map(i => i.id));
      const next = new Set([...prev].filter(id => present.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [sortedItems]);

  // Header columns
  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'name', header: t.welddrive.page.columns.name, width: 'min-w-[200px] flex-1', sortable: true },
    { id: 'fileType', header: t.welddrive.page.columns.type, width: 'w-[120px]', sortable: true },
    { id: 'source', header: t.welddrive.page.columns.source, width: 'w-[140px]', sortable: true },
    { id: 'fileSize', header: t.welddrive.page.columns.size, width: 'w-[100px]', sortable: true },
    { id: 'createdAt', header: isTrashView ? t.welddrive.page.columns.deletesIn : t.welddrive.page.columns.modified, width: 'w-[130px]', sortable: true },
  ], [t, isTrashView]);

  // View toggle (same pattern as My Tasks list/pipeline toggle)
  const viewToggle = (
    <div className="flex items-center gap-1">
      {currentFolderId && (
        <Button
          variant="outline"
          className="h-8 text-sm px-3 shadow-none text-muted-foreground mr-1"
          onClick={handleNavigateUp}
        >
          <ChevronLeft className="h-4 w-4 -ml-0.5 mr-0.5" />
          {t.welddrive.toolbar.back}
        </Button>
      )}
      <div className="flex items-center border bg-background dark:bg-input/30 dark:border-input rounded-md overflow-hidden shadow-none">
        <Button
          variant="ghost"
          onClick={() => setViewMode('list')}
          className={cn(
            "h-[30px] w-8 flex items-center justify-center transition-colors",
            viewMode === 'list'
              ? "bg-accent text-accent-foreground dark:bg-input/50"
              : "text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-input/50"
          )}
          title={t.welddrive.page.listView}
        >
          <List className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          onClick={() => setViewMode('grid')}
          className={cn(
            "h-[30px] w-8 flex items-center justify-center transition-colors",
            viewMode === 'grid'
              ? "bg-accent text-accent-foreground dark:bg-input/50"
              : "text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-input/50"
          )}
          title={t.welddrive.page.gridView}
        >
          <LayoutGrid className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );

  // File action handlers for preview modal
  const handleToggleStar = useCallback((file: UnifiedFile) => {
    if (file.source !== 'drive') {
      toast.error(t.welddrive.toasts.onlyDriveFilesStarred);
      return;
    }
    starMutation.mutate(file.id, {
      onSuccess: () => toast.success(file.isStarred ? t.welddrive.toasts.unstarred : t.welddrive.toasts.starToggled),
      onError: () => toast.error(t.welddrive.toasts.failedToUpdateStar),
    });
  }, [starMutation, t]);

  const handleRename = useCallback((file: UnifiedFile) => {
    if (file.source !== 'drive') {
      toast.error(t.welddrive.toasts.onlyDriveFilesRenamed);
      return;
    }
    setRenameFile(file);
  }, [t]);

  // The rename dialog shows a failure (e.g. the name is taken) itself.
  const handleRenameSubmit = useCallback(async (newName: string) => {
    if (!renameFile) return;
    await updateMutation.mutateAsync({ id: renameFile.id, fileName: newName });
    toast.success(t.welddrive.toasts.fileRenamed);
  }, [renameFile, updateMutation, t]);

  const handleRenameFolderSubmit = useCallback(async (newName: string) => {
    if (!renameFolder) return;
    await updateFolderMutation.mutateAsync({ id: renameFolder.id, name: newName });
    toast.success(t.welddrive.toasts.folderRenamed);
  }, [renameFolder, updateFolderMutation, t]);

  const handleMoveFolderSubmit = useCallback((parentId: string | null) => {
    if (!moveFolder) return;
    updateFolderMutation.mutate({ id: moveFolder.id, parentId }, {
      onSuccess: () => toast.success(t.welddrive.toasts.folderMoved),
      onError: () => toast.error(t.welddrive.toasts.failedToMoveFolder),
    });
  }, [moveFolder, updateFolderMutation, t]);

  const handleDescriptionChange = useCallback((description: string) => {
    if (!detailFile) return;
    updateMutation.mutate({ id: detailFile.id, description: description || null }, {
      onError: () => toast.error(t.welddrive.toasts.failedToSaveDescription),
    });
  }, [detailFile, updateMutation, t]);

  const handleMoveToFolder = useCallback((file: UnifiedFile) => {
    if (file.source !== 'drive') {
      toast.error(t.welddrive.toasts.onlyDriveFilesMoved);
      return;
    }
    setMoveFile(file);
  }, [t]);

  // The in-app link to the item, never the raw storage URL.
  const handleCopyLink = useCallback((file: UnifiedFile) => {
    const link = driveItemLink(file);
    if (!link) {
      toast.error(t.welddrive.toasts.failedToCopyLink);
      return;
    }
    copyText(link, () => toast.success(t.welddrive.toasts.linkCopied));
  }, [t]);

  const handleDeleteFile = useCallback((file: UnifiedFile) => {
    if (file.source !== 'drive') {
      toast.error(t.welddrive.toasts.onlyDriveFilesDeleted);
      return;
    }
    setDeleteFile(file);
  }, [t]);

  const handleDeleteConfirm = useCallback(() => {
    if (!deleteFile) return;
    deleteMutation.mutate(deleteFile.id, {
      onSuccess: () => {
        toast.success(t.welddrive.toasts.movedToTrash);
        setDeleteFile(null);
        setPreviewFile(null);
      },
      onError: () => toast.error(t.welddrive.toasts.failedToMoveToTrash),
    });
  }, [deleteFile, deleteMutation, t]);

  const handlePurgeItemConfirm = useCallback(() => {
    const item = purgeItem;
    if (!item) return;
    const finish = (message: string) => {
      forgetItem(item.id);
      setPurgeItem(null);
      toast.success(message);
    };
    if (item.kind === 'file' && item._file) {
      permanentDeleteFileMutation.mutate(item._file.id, {
        onSuccess: () => finish(t.welddrive.toasts.filePermanentlyDeleted),
        onError: () => toast.error(t.welddrive.toasts.failedToDeleteFile),
      });
    } else if (item.kind === 'folder' && item._folder) {
      permanentDeleteFolderMutation.mutate(item._folder.id, {
        onSuccess: () => finish(t.welddrive.toasts.folderPermanentlyDeleted),
        onError: () => toast.error(t.welddrive.toasts.failedToDeleteFolder),
      });
    }
  }, [purgeItem, forgetItem, permanentDeleteFileMutation, permanentDeleteFolderMutation, t]);

  const handleDuplicateFolder = useCallback((folder: DriveFolder) => {
    createFolderMutation.mutate(
      { name: t.welddrive.folderActions.copyNameSuffix.replace('{name}', folder.name), parentId: folder.parentId || undefined, color: folder.color || undefined },
      {
        onSuccess: () => toast.success(t.welddrive.toasts.folderDuplicated),
        onError: () => toast.error(t.welddrive.toasts.failedToDuplicateFolder),
      }
    );
  }, [createFolderMutation, t]);

  // Handlers and mutations used by the per-row "more" menu
  const rowMenuActions = useMemo<DriveRowMenuActions>(() => ({
    restoreFileMutation,
    restoreFolderMutation,
    onDeletePermanently: setPurgeItem,
    forgetItem,
    openDocument,
    onToggleStar: handleToggleStar,
    onRename: handleRename,
    onMoveToFolder: handleMoveToFolder,
    onCopyLink: handleCopyLink,
    onDeleteFile: handleDeleteFile,
    onDetails: setDetailFile,
    onShare: handleShareFile,
    onShareFolder: handleShareFolder,
    onRenameFolder: setRenameFolder,
    onDuplicateFolder: handleDuplicateFolder,
    onMoveFolder: setMoveFolder,
    onDeleteFolder: setDeleteFolder,
  }), [
    restoreFileMutation,
    restoreFolderMutation,
    forgetItem,
    openDocument,
    handleToggleStar,
    handleRename,
    handleMoveToFolder,
    handleCopyLink,
    handleDeleteFile,
    handleShareFile,
    handleShareFolder,
    handleDuplicateFolder,
  ]);

  // Start dragging a drive file row: hide the native ghost and show the custom one
  const handleRowDragStart = useCallback((item: DriveItem, e: React.DragEvent<HTMLDivElement>) => {
    if (item.kind === 'folder' || !item._file) return;

    e.dataTransfer.setData('application/x-drive-file-id', item._file.id);
    e.dataTransfer.effectAllowed = 'move';

    // Hide native drag ghost
    if (emptyImg.current) {
      e.dataTransfer.setDragImage(emptyImg.current, 0, 0);
    }

    // Get icon HTML from the row
    const row = e.currentTarget as HTMLElement;
    const iconEl = row.querySelector('[data-drag-handle] svg:not([data-drag-exclude])');
    const iconHtml = iconEl ? iconEl.outerHTML : '';
    setDragGhost({ name: item.name, iconHtml, x: e.clientX, y: e.clientY });
    setDraggingFileId(item._file.id);
  }, []);

  // Drop a dragged drive file onto a folder row
  const handleRowDrop = useCallback((item: DriveItem, e: React.DragEvent<HTMLDivElement>) => {
    const folder = item._folder;
    if (item.kind !== 'folder' || !folder) return;

    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    const fileId = e.dataTransfer.getData('application/x-drive-file-id');
    if (fileId) {
      moveMutation.mutate({ id: fileId, folderId: folder.id }, {
        onSuccess: () => toast.success(t.welddrive.toasts.movedToFolder.replace('{folderName}', folder.name)),
        onError: () => toast.error(t.welddrive.toasts.failedToMoveFile),
      });
    }
  }, [moveMutation, t]);

  // Right-click a row: select it (unless it is part of the selection) and
  // open its menu at the pointer.
  const handleRowContextMenu = useCallback((item: DriveItem, e: React.MouseEvent) => {
    e.preventDefault();
    if (!selectedIds.has(item.id)) {
      setSelectedIds(new Set([item.id]));
      lastSelectedIdRef.current = item.id;
    }
    setContextMenu({ item, x: e.clientX, y: e.clientY });
  }, [selectedIds]);

  // Render row for list view
  const renderRow = useCallback((item: DriveItem) => {
    // Empty folder placeholder
    if (item.fileType === '_empty') {
      const indent = item.depth * 24;
      return (
        <div
          key={item.id}
          className="flex items-center px-4 border-b border-gray-200/70 dark:border-border"
          style={{ paddingLeft: `${indent + 16 + 24}px`, height: '51px' }}
        >
          <span className="text-[13px] text-muted-foreground">{t.welddrive.page.emptyState.thisFolderIsEmpty}</span>
        </div>
      );
    }

    const typeConfig = fileTypeIcons[item.fileType] || fileTypeIcons.file;
    const isFolder = item.kind === 'folder';
    const isExpanded = isFolder && item._folder ? expandedFolders.has(item._folder.id) : false;
    const FolderIcon = isExpanded ? FolderOpen : Folder;
    const FileIcon = isFolder ? FolderIcon : (typeConfig.icon);
    const badgeClass = sourceBadgeStyles[item.source] || sourceBadgeStyles.drive;
    const indent = item.depth * 24;

    const isDragOver = isFolder && item._folder && dragOverFolderId === item._folder.id;
    const isBeingDragged = !isFolder && item._file && draggingFileId === item._file.id;

    const isSelected = selectedIds.has(item.id);

    let rowStateClass = 'hover:bg-gray-50 dark:hover:bg-secondary/50';
    if (isDragOver) rowStateClass = 'bg-primary/10 border-primary/30';
    else if (isSelected) rowStateClass = 'bg-primary/8 dark:bg-primary/15';

    return (
      <div
        role="presentation"
        key={item.id}
        onClick={(e) => {
          // Menu content is portaled but still bubbles through the React tree: ignore it.
          if (!e.currentTarget.contains(e.target as Node)) return;
          handleItemClick(item, e);
        }}
        onDoubleClick={() => handleItemDoubleClick(item)}
        onContextMenu={(e) => handleRowContextMenu(item, e)}
        draggable={!isFolder && item._file?.source === 'drive'}
        onDragStart={(e) => handleRowDragStart(item, e)}
        onDrag={(e) => {
          if (e.clientX > 0 || e.clientY > 0) {
            setDragGhost(prev => prev ? { ...prev, x: e.clientX, y: e.clientY } : null);
          }
        }}
        onDragEnd={() => {
          setDragGhost(null);
          setDraggingFileId(null);
        }}
        onDragOver={(e) => {
          if (isFolder && item._folder) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            setDragOverFolderId(item._folder.id);
          }
        }}
        onDragLeave={(e) => {
          if (isFolder && item._folder) {
            e.stopPropagation();
            setDragOverFolderId(null);
          }
        }}
        onDrop={(e) => handleRowDrop(item, e)}
        className={cn(
          // select-none: a double-click opens the item instead of selecting a word
          'flex items-center gap-4 px-4 cursor-pointer select-none border-b border-gray-200/70 dark:border-border group transition-all duration-200',
          rowStateClass,
          isBeingDragged && 'opacity-40 bg-muted/30',
        )}
        style={{ height: '51px' }}
      >
        {/* Name */}
        <div data-drag-handle className="min-w-[200px] max-md:min-w-0 flex-1 flex items-center gap-1.5" style={{ paddingLeft: `${indent}px` }}>
          {isFolder && (
            <ChevronRight
              data-drag-exclude
              className={cn(
                'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
                isExpanded && 'rotate-90',
              )}
            />
          )}
          <FileIcon className={cn('h-4 w-4 shrink-0', isFolder ? 'text-blue-500' : typeConfig.color)} />
          <div className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1">
              <span className="text-sm font-medium truncate text-gray-900 dark:text-foreground">
                {item.name}
              </span>
              {(item._file?.effectiveAccess ?? item._folder?.effectiveAccess) === 'restricted' && <DriveRestrictedIcon />}
            </span>
            {/* Phones: the Type/Source/Size/Modified columns are hidden, so the
                essentials move to a second line under the name. */}
            <span className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground md:hidden">
              {item.fileSize ? (
                <span className="font-mono text-[11px] tabular-nums">{formatFileSize(item.fileSize)}</span>
              ) : null}
              <DriveModifiedCell item={item} isTrashView={isTrashView} compact />
            </span>
          </div>
          {item.isStarred && (
            <Star data-drag-exclude className="h-3.5 w-3.5 text-yellow-400 fill-yellow-400 shrink-0" />
          )}
        </div>

        {/* Type */}
        <div className="w-[120px] max-md:hidden">
          <span className="text-sm text-muted-foreground capitalize">{item.fileType}</span>
        </div>

        {/* Source */}
        <div className="w-[140px] max-md:hidden">
          {item.kind === 'file' && item._file && (
            <span className={cn('-translate-y-[1.5px]', driveLabelClass, badgeClass)}>
              {driveSourceLabel(item._file, t)}
            </span>
          )}
        </div>

        {/* Size */}
        <div className="w-[100px] max-md:hidden">
          <span className="text-sm font-mono text-muted-foreground tabular-nums">
            {item.fileSize ? formatFileSize(item.fileSize) : '—'}
          </span>
        </div>

        {/* Modified / Auto-delete countdown */}
        <div className="w-[130px] max-md:hidden">
          <DriveModifiedCell item={item} isTrashView={isTrashView} />
        </div>

        {/* Actions */}
        <div className="w-[40px] flex items-center justify-center">
          <div className="opacity-0 group-hover:opacity-100 transition-opacity">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="p-1 rounded-md hover:bg-muted"
                  aria-label={t.common.actions.openMenu}
                  onClick={(e) => e.stopPropagation()}
                >
                  <MoreVertical className="h-4 w-4 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DriveRowMenuContent item={item} isTrashView={isTrashView} actions={rowMenuActions} />
            </DropdownMenu>
          </div>
        </div>
      </div>
    );
  }, [handleItemClick, handleItemDoubleClick, handleRowContextMenu, handleRowDragStart, handleRowDrop, selectedIds, expandedFolders, dragOverFolderId, draggingFileId, isTrashView, rowMenuActions, t]);

  // Google-Drive-style "New" menu: a single primary button that opens a
  // dropdown with create + upload actions. Reused by both the list (EntityList)
  // and grid views so the entry point is identical everywhere.
  const newMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="sm"
          className="h-8 bg-primary text-primary-foreground hover:bg-primary/90"
          data-testid="welddrive-new-btn"
        >
          <Plus className="h-4 w-4 md:mr-0.5" />
          <span className="hidden md:inline">{t.welddrive.page.newButton}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {showFolders && (
          <>
            <DropdownMenuItem onClick={() => setShowCreateFolder(true)} data-testid="welddrive-new-folder-btn">
              <FolderPlus className="h-4 w-4 mr-0.5" />
              {t.welddrive.page.newFolder}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onClick={handleUploadClick} data-testid="welddrive-file-upload-btn">
          <FileUp className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.fileUpload}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={handleFolderUploadClick} data-testid="welddrive-folder-upload-btn">
          <FolderUp className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.folderUpload}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={handleCreateDocument} data-testid="welddrive-new-doc-btn">
          <FileText className="h-4 w-4 mr-0.5 text-blue-500" />
          {t.welddrive.page.newDocument}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const noResultsState = isTrashView
    ? {
        title: t.welddrive.page.emptyState.noItemsInTrash,
        description: t.welddrive.page.emptyState.noItemsInTrashDescription,
      }
    : {
        title: t.welddrive.page.emptyState.noFilesFound,
        description: t.welddrive.page.emptyState.noFilesFoundDescription,
      };

  const actionButtons = isTrashView ? (
    <Button
      variant="outline"
      className="hidden md:flex h-8 text-sm px-3 shadow-none text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950"
      onClick={() => {
        if (confirm(t.welddrive.page.trash.confirmEmptyTitle)) {
          emptyTrashMutation.mutate(undefined, {
            onSuccess: () => toast.success(t.welddrive.toasts.trashEmptied),
            onError: () => toast.error(t.welddrive.toasts.failedToEmptyTrash),
          });
        }
      }}
    >
      <Trash2 className="h-4 w-4 mr-1" />
      {t.welddrive.page.emptyTrash}
    </Button>
  ) : (
    newMenu
  );

  // Resolve selected items to their underlying files (for the action bar)
  const selectedFiles = useMemo(() => {
    if (selectedIds.size === 0) return [];
    return sortedItems
      .filter(i => selectedIds.has(i.id) && i.kind === 'file' && i._file)
      .map(i => i._file!);
  }, [selectedIds, sortedItems]);

  const selectedFolders = useMemo(() => {
    if (selectedIds.size === 0) return [];
    return sortedItems
      .filter(i => selectedIds.has(i.id) && i.kind === 'folder' && i._folder)
      .map(i => i._folder!);
  }, [selectedIds, sortedItems]);

  const handleBulkDelete = useCallback(() => {
    const driveFiles = selectedFiles.filter(f => f.source === 'drive');
    const driveFolders = selectedFolders;
    if (driveFiles.length === 0 && driveFolders.length === 0) {
      toast.error(t.welddrive.toasts.onlyDriveItemsDeleted);
      return;
    }
    const count = driveFiles.length + driveFolders.length;
    driveFiles.forEach(f => deleteMutation.mutate(f.id));
    driveFolders.forEach(f => deleteFolderMutation.mutate(f.id));
    toast.success(t.welddrive.toasts.itemsMovedToTrash.replace('{count}', String(count)).replace('{plural}', count > 1 ? 's' : ''));
    // A file from another module (Social, Mail, …) is deleted there: say why
    // it stayed instead of leaving it behind without a word.
    const kept = selectedFiles.length - driveFiles.length;
    if (kept > 0) {
      toast.warning(countLabel(kept, t.welddrive.toasts.otherModuleItemKept, t.welddrive.toasts.otherModuleItemsKept));
    }
    clearSelection();
  }, [selectedFiles, selectedFolders, deleteMutation, deleteFolderMutation, clearSelection, t]);

  const handleBulkStar = useCallback(() => {
    const driveFiles = selectedFiles.filter(f => f.source === 'drive');
    driveFiles.forEach(f => starMutation.mutate(f.id));
    toast.success(t.welddrive.toasts.filesStarred.replace('{count}', String(driveFiles.length)).replace('{plural}', driveFiles.length > 1 ? 's' : ''));
  }, [selectedFiles, starMutation, t]);

  const handleBulkRestore = useCallback(() => {
    const count = selectedFiles.length + selectedFolders.length;
    if (count === 0) return;
    selectedFiles.forEach(f => restoreFileMutation.mutate(f.id));
    selectedFolders.forEach(f => restoreFolderMutation.mutate(f.id));
    toast.success(countLabel(count, t.welddrive.toasts.itemRestored, t.welddrive.toasts.itemsRestored));
    clearSelection();
  }, [selectedFiles, selectedFolders, restoreFileMutation, restoreFolderMutation, clearSelection, t]);

  const handleBulkDeletePermanently = useCallback(() => {
    const count = selectedFiles.length + selectedFolders.length;
    if (count === 0) return;
    selectedFiles.forEach(f => permanentDeleteFileMutation.mutate(f.id));
    selectedFolders.forEach(f => permanentDeleteFolderMutation.mutate(f.id));
    toast.success(countLabel(count, t.welddrive.toasts.itemPermanentlyDeleted, t.welddrive.toasts.itemsPermanentlyDeleted));
    clearSelection();
    setConfirmPurgeSelection(false);
  }, [selectedFiles, selectedFolders, permanentDeleteFileMutation, permanentDeleteFolderMutation, clearSelection, t]);

  // Search and filtering in the grid look across the whole drive, like the list.
  const levelFiles = useMemo(
    () => (showFolders ? files.filter(f => (f.folderId ?? null) === currentFolderId) : files),
    [showFolders, files, currentFolderId],
  );

  const handleBulkDownload = useCallback(() => {
    const downloadable = selectedFiles.filter(f => f.source === 'drive' || f.url);
    const skipped = selectedFiles.length - downloadable.length;
    if (downloadable.length === 0) {
      toast.error(t.welddrive.toasts.noDownloadUrl);
      return;
    }
    if (skipped > 0) {
      toast.warning(t.welddrive.toasts.someFilesNoUrl.replace('{count}', String(skipped)));
    }
    downloadable.forEach(f => { void downloadFile(f); });
  }, [selectedFiles, t]);

  return (
    <div
      role="presentation"
      className="flex-1 flex flex-col min-w-0 h-full relative"
      onClick={(e) => { if (e.target === e.currentTarget) clearSelection(); }}
      onDragEnter={handlePageDragEnter}
      onDragLeave={handlePageDragLeave}
      onDragOver={handlePageDragOver}
      onDrop={handlePageDrop}
    >
      {/* Custom drag ghost */}
      <DriveDragGhost ghost={dragGhost} />

      {/* Drag overlay */}
      <DriveDropOverlay visible={isDraggingOver} hasCurrentFolder={!!currentFolderId} />
      {viewMode === 'list' ? (
        <EntityList<DriveItem>
          items={sortedItems}
          isLoading={isLoading}
          error={null}
          headerColumns={headerColumns}
          filters={filterConfigs}
          maxFilters={5}
          applyFilters={applyFilters}
          renderRow={renderRow}
          searchPlaceholder={t.welddrive.page.searchPlaceholder}
          searchFields={['name']}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          sortState={sortState}
          onSort={handleSort}
          topBarClassName="pt-2 pb-2"
          stickyOffset={-16}
          leftActionButtons={viewToggle}
          actionButtons={actionButtons}
          emptyState={getDriveEmptyState(t, sidebarView, isTrashView, handleUploadClick)}
          noResultsState={noResultsState}
        />
      ) : (
        <DriveGridView
          folders={folders}
          files={levelFiles}
          searchFolders={showFolders ? allFolders : folders}
          searchFiles={files}
          isLoading={isLoading}
          filterConfigs={filterConfigs}
          viewToggle={viewToggle}
          newMenu={newMenu}
          selectedIds={selectedIds}
          onSelect={(id, e) => {
            if (e.ctrlKey || e.metaKey) {
              setSelectedIds(prev => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id); else next.add(id);
                return next;
              });
            } else {
              setSelectedIds(new Set([id]));
            }
            lastSelectedIdRef.current = id;
          }}
          onClearSelection={clearSelection}
          onFolderOpen={handleFolderOpen}
          onFileClick={handleFileClick}
          onUploadClick={handleUploadClick}
          onToggleStar={handleToggleStar}
          onRename={handleRename}
          onMoveToFolder={handleMoveToFolder}
          onCopyLink={handleCopyLink}
          onDelete={handleDeleteFile}
          onDetails={(file) => setDetailFile(file)}
          onShare={handleShareFile}
          onShareFolder={handleShareFolder}
          onRenameFolder={(f) => setRenameFolder(f)}
          onDuplicateFolder={handleDuplicateFolder}
          onMoveFolder={setMoveFolder}
          onDeleteFolder={(f) => setDeleteFolder(f)}
        />
      )}

      <DriveContextMenu
        menu={contextMenu}
        isTrashView={isTrashView}
        actions={rowMenuActions}
        onClose={() => setContextMenu(null)}
      />

      {/* Detail Panel */}
      <FileDetailPanel
        file={currentDetailFile}
        isOpen={!!detailFile}
        onClose={() => setDetailFile(null)}
        onToggleStar={handleToggleStar}
        onRename={handleRename}
        onMoveToFolder={handleMoveToFolder}
        onCopyLink={handleCopyLink}
        onDelete={handleDeleteFile}
        onPreview={(file) => setPreviewFile(file)}
        onShare={handleShareFile}
        description={currentDetailFile?.description ?? ''}
        onDescriptionChange={currentDetailFile?.source === 'drive' ? handleDescriptionChange : undefined}
        comments={detailFile ? (fileComments[detailFile.id] || []) : []}
        onAddComment={(content) => {
          if (!detailFile) return;
          const newComment: TaskComment = {
            id: Date.now().toString(),
            content,
            authorId: 'current-user',
            authorName: 'You',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          setFileComments(prev => ({
            ...prev,
            [detailFile.id]: [...(prev[detailFile.id] || []), newComment],
          }));
        }}
        onUpdateComment={(commentId, content) => {
          if (!detailFile) return;
          setFileComments(prev => ({
            ...prev,
            [detailFile.id]: (prev[detailFile.id] || []).map(c =>
              c.id === commentId ? { ...c, content } : c
            ),
          }));
        }}
        onDeleteComment={(commentId) => {
          if (!detailFile) return;
          setFileComments(prev => ({
            ...prev,
            [detailFile.id]: (prev[detailFile.id] || []).filter(c => c.id !== commentId),
          }));
        }}
        currentUserId="current-user"
      />

      {/* Modals */}
      <FilePreviewModal
        file={currentPreviewFile}
        open={!!previewFile}
        onClose={handleClosePreview}
        onToggleStar={handleToggleStar}
        onRename={handleRename}
        onMoveToFolder={handleMoveToFolder}
        onCopyLink={handleCopyLink}
        onDelete={handleDeleteFile}
        onShare={handleShareFile}
      />

      <ShareDialog target={shareTarget} onOpenChange={(open) => { if (!open) setShareTarget(null); }} />

      <DriveRenameDialog
        open={!!renameFile}
        onOpenChange={(open) => { if (!open) setRenameFile(null); }}
        currentName={renameFile?.name || ''}
        onRename={handleRenameSubmit}
        title={t.welddrive.confirmDialog.renameFile.title}
        keepExtension
      />

      <MoveToFolderDialog
        open={!!moveFile}
        onOpenChange={(open) => { if (!open) setMoveFile(null); }}
        itemName={moveFile?.name || ''}
        currentFolderId={moveFile?.folderId || null}
        onMove={(folderId) => {
          if (!moveFile) return;
          moveMutation.mutate({ id: moveFile.id, folderId }, {
            onSuccess: () => {
              toast.success(t.welddrive.toasts.fileMoved);
              setMoveFile(null);
              setPreviewFile(null);
            },
            onError: () => toast.error(t.welddrive.toasts.failedToMoveFileMutation),
          });
        }}
      />

      <ConfirmDialog
        open={!!deleteFile}
        onOpenChange={(open) => { if (!open) setDeleteFile(null); }}
        title={t.welddrive.confirmDialog.moveToTrash.title}
        description={t.welddrive.confirmDialog.moveToTrash.description.replace('{name}', deleteFile?.name ?? '')}
        confirmLabel={t.welddrive.confirmDialog.moveToTrash.confirmLabel}
        variant="destructive"
        onConfirm={handleDeleteConfirm}
      />

      <DriveRenameDialog
        open={!!renameFolder}
        onOpenChange={(open) => { if (!open) setRenameFolder(null); }}
        currentName={renameFolder?.name || ''}
        onRename={handleRenameFolderSubmit}
        title={t.welddrive.confirmDialog.renameFolder.title}
      />

      <MoveToFolderDialog
        open={!!moveFolder}
        onOpenChange={(open) => { if (!open) setMoveFolder(null); }}
        itemName={moveFolder?.name || ''}
        currentFolderId={moveFolder?.parentId || null}
        movingFolderId={moveFolder?.id}
        onMove={handleMoveFolderSubmit}
      />

      <ConfirmDialog
        open={confirmPurgeSelection}
        onOpenChange={setConfirmPurgeSelection}
        title={t.welddrive.confirmDialog.deletePermanently.title}
        description={countLabel(
          selectedFiles.length + selectedFolders.length,
          t.welddrive.confirmDialog.deletePermanently.descriptionOne,
          t.welddrive.confirmDialog.deletePermanently.descriptionMany,
        )}
        confirmLabel={t.welddrive.confirmDialog.deletePermanently.confirmLabel}
        variant="destructive"
        onConfirm={handleBulkDeletePermanently}
      />

      <ConfirmDialog
        open={!!purgeItem}
        onOpenChange={(open) => { if (!open) setPurgeItem(null); }}
        title={t.welddrive.confirmDialog.deletePermanently.title}
        description={t.welddrive.confirmDialog.deletePermanently.descriptionOne}
        confirmLabel={t.welddrive.confirmDialog.deletePermanently.confirmLabel}
        variant="destructive"
        // A second click while the delete runs would send it twice (the second 404s).
        loading={permanentDeleteFileMutation.isPending || permanentDeleteFolderMutation.isPending}
        onConfirm={handlePurgeItemConfirm}
      />

      <ConfirmDialog
        open={!!deleteFolder}
        onOpenChange={(open) => { if (!open) setDeleteFolder(null); }}
        title={t.welddrive.confirmDialog.moveToTrash.title}
        description={t.welddrive.confirmDialog.moveToTrash.description.replace('{name}', deleteFolder?.name ?? '')}
        confirmLabel={t.welddrive.confirmDialog.moveToTrash.confirmLabel}
        variant="destructive"
        onConfirm={() => {
          if (!deleteFolder) return;
          deleteFolderMutation.mutate(deleteFolder.id, {
            onSuccess: () => {
              toast.success(t.welddrive.toasts.movedToTrash);
              setDeleteFolder(null);
            },
            onError: () => toast.error(t.welddrive.toasts.failedToMoveToTrash),
          });
        }}
      />

      <CreateFolderDialog
        open={showCreateFolder}
        onOpenChange={setShowCreateFolder}
        parentId={currentFolderId}
      />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
      />

      {/* Folder upload — `webkitdirectory` lets the browser pick a whole folder.
          These directory-picker attributes aren't in React's input typings, so
          they're spread via a cast. */}
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleFileInputChange}
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      />

      {/* Selection action bar */}
      <DriveSelectionBar
        selectedCount={selectedFiles.length + selectedFolders.length}
        selectedFiles={selectedFiles}
        selectedFolders={selectedFolders}
        isTrashView={isTrashView}
        previewOpen={!!previewFile}
        detailPanelOpen={!!detailFile}
        onRename={handleRename}
        onDetails={setDetailFile}
        onShare={handleShareFile}
        onDownload={handleBulkDownload}
        onStar={handleBulkStar}
        onMove={handleMoveToFolder}
        onDelete={handleBulkDelete}
        onRestore={handleBulkRestore}
        onDeletePermanently={() => setConfirmPurgeSelection(true)}
        onClear={clearSelection}
      />
    </div>
  );
}

// Floating action bar shown while one or more items are selected
function DriveSelectionBar({
  selectedCount,
  selectedFiles,
  selectedFolders,
  isTrashView,
  previewOpen,
  detailPanelOpen,
  onRename,
  onDetails,
  onShare,
  onDownload,
  onStar,
  onMove,
  onDelete,
  onRestore,
  onDeletePermanently,
  onClear,
}: Readonly<{
  selectedCount: number;
  selectedFiles: UnifiedFile[];
  selectedFolders: DriveFolder[];
  isTrashView: boolean;
  /** The bar would sit on top of the preview: hidden while it is open. */
  previewOpen: boolean;
  /** The bar centres in the space left of the Details panel while it is open. */
  detailPanelOpen: boolean;
  onRename: (file: UnifiedFile) => void;
  onDetails: (file: UnifiedFile) => void;
  onShare: (file: UnifiedFile) => void;
  onDownload: () => void;
  onStar: () => void;
  onMove: (file: UnifiedFile) => void;
  onDelete: () => void;
  onRestore: () => void;
  onDeletePermanently: () => void;
  onClear: () => void;
}>) {
  const { t } = useI18n();
  if (selectedCount === 0 || previewOpen) return null;
  const reservedRight = detailPanelOpen ? DETAIL_PANEL_WIDTH : 0;
  // Next to the Details panel the labelled buttons don't fit: the ones past
  // the edge scrolled out of sight under the panel. Icons only, then.
  const compact = detailPanelOpen;

  return (
    <div
      className={cn(
        'absolute bottom-6 -translate-x-1/2 z-50 animate-in slide-in-from-bottom-4 fade-in duration-200',
        // On phones the Details panel covers the page: no bar on top of it.
        detailPanelOpen && 'max-md:hidden',
      )}
      style={{
        left: reservedRight > 0 ? `calc((100% - ${reservedRight}px) / 2)` : '50%',
        maxWidth: `calc(100% - ${reservedRight}px - 2rem)`,
      }}
    >
      <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-border bg-background px-2 py-1.5 shadow-lg [&>*]:shrink-0">
        <span className="text-sm font-medium text-foreground px-2 tabular-nums whitespace-nowrap">
          {t.welddrive.page.selection.selected.replace('{count}', String(selectedCount))}
        </span>
        <div className="w-px h-5 bg-border mx-1" />
        {isTrashView ? (
          <>
            <SelectionBarButton icon={RotateCcw} label={t.welddrive.page.actions.restore} compact={compact} onClick={onRestore} />
            <SelectionBarButton icon={Trash2} label={t.welddrive.page.actions.deletePermanently} compact={compact} danger onClick={onDeletePermanently} />
          </>
        ) : (
          <DriveSelectionFileActions
            selectedFiles={selectedFiles}
            selectedFolders={selectedFolders}
            compact={compact}
            onRename={onRename}
            onDetails={onDetails}
            onShare={onShare}
            onDownload={onDownload}
            onStar={onStar}
            onMove={onMove}
            onDelete={onDelete}
          />
        )}
        <div className="w-px h-5 bg-border mx-1" />
        <Button variant="ghost" size="sm" className="h-8 px-2.5 text-muted-foreground" onClick={onClear} aria-label={t.welddrive.page.clearSelection}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

/** One button of the selection bar; `compact` shows its icon only, the label then names it for tooltips and screen readers. */
function SelectionBarButton({ icon: Icon, label, compact, danger, onClick }: Readonly<{
  icon: LucideIcon;
  label: string;
  compact: boolean;
  danger?: boolean;
  onClick: () => void;
}>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn('h-8 px-2.5 text-muted-foreground', danger && 'hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40')}
      onClick={onClick}
      aria-label={compact ? label : undefined}
      title={compact ? label : undefined}
    >
      <Icon className={cn('h-4 w-4', !compact && 'mr-0.5')} />
      {!compact && label}
    </Button>
  );
}

// The selection bar's actions outside the trash
function DriveSelectionFileActions({
  selectedFiles,
  selectedFolders,
  compact,
  onRename,
  onDetails,
  onShare,
  onDownload,
  onStar,
  onMove,
  onDelete,
}: Readonly<{
  selectedFiles: UnifiedFile[];
  selectedFolders: DriveFolder[];
  compact: boolean;
  onRename: (file: UnifiedFile) => void;
  onDetails: (file: UnifiedFile) => void;
  onShare: (file: UnifiedFile) => void;
  onDownload: () => void;
  onStar: () => void;
  onMove: (file: UnifiedFile) => void;
  onDelete: () => void;
}>) {
  const { t } = useI18n();
  const labels = t.welddrive.page.selection;
  return (
    <>
      {selectedFiles.length === 1 && selectedFolders.length === 0 && (
        <>
          <SelectionBarButton icon={Pencil} label={labels.rename} compact={compact} onClick={() => onRename(selectedFiles[0])} />
          <SelectionBarButton icon={Info} label={labels.details} compact={compact} onClick={() => onDetails(selectedFiles[0])} />
          <SelectionBarButton icon={UserPlus} label={labels.share} compact={compact} onClick={() => onShare(selectedFiles[0])} />
        </>
      )}
      {selectedFiles.length > 0 && selectedFolders.length === 0 && (
        <>
          <SelectionBarButton icon={Download} label={labels.download} compact={compact} onClick={onDownload} />
          <SelectionBarButton icon={Star} label={labels.star} compact={compact} onClick={onStar} />
        </>
      )}
      {(selectedFiles.some(f => f.source === 'drive') || selectedFolders.length > 0) && (
        <>
          {selectedFiles.length === 1 && selectedFolders.length === 0 && (
            <SelectionBarButton icon={FolderInput} label={labels.move} compact={compact} onClick={() => onMove(selectedFiles[0])} />
          )}
          <SelectionBarButton icon={Trash2} label={labels.delete} compact={compact} danger onClick={onDelete} />
        </>
      )}
    </>
  );
}

// Grid view with its own toolbar (same pattern as MyTasksPipeline)
function DriveGridView({
  folders,
  files,
  searchFolders,
  searchFiles,
  isLoading,
  filterConfigs,
  viewToggle,
  selectedIds,
  newMenu,
  onSelect,
  onClearSelection,
  onFolderOpen,
  onFileClick,
  onUploadClick,
  onToggleStar,
  onRename,
  onMoveToFolder,
  onCopyLink,
  onDelete,
  onDetails,
  onShare,
  onShareFolder,
  onRenameFolder,
  onDuplicateFolder,
  onMoveFolder,
  onDeleteFolder,
}: Readonly<{
  /** The open folder level. */
  folders: DriveFolder[];
  files: UnifiedFile[];
  /** Everything a search looks through (the whole drive). */
  searchFolders: DriveFolder[];
  searchFiles: UnifiedFile[];
  isLoading: boolean;
  filterConfigs: FilterConfig[];
  viewToggle: React.ReactNode;
  newMenu: React.ReactNode;
  selectedIds: Set<string>;
  onSelect: (id: string, e: React.MouseEvent | React.KeyboardEvent) => void;
  onClearSelection: () => void;
  onFolderOpen: (folderId: string) => void;
  onFileClick: (file: UnifiedFile) => void;
  onUploadClick: () => void;
  onToggleStar: (file: UnifiedFile) => void;
  onRename: (file: UnifiedFile) => void;
  onMoveToFolder: (file: UnifiedFile) => void;
  onCopyLink: (file: UnifiedFile) => void;
  onDelete: (file: UnifiedFile) => void;
  onDetails: (file: UnifiedFile) => void;
  onShare: (file: UnifiedFile) => void;
  onShareFolder?: (folder: DriveFolder) => void;
  onRenameFolder?: (folder: DriveFolder) => void;
  onDuplicateFolder?: (folder: DriveFolder) => void;
  onMoveFolder?: (folder: DriveFolder) => void;
  onDeleteFolder?: (folder: DriveFolder) => void;
}>) {
  const { t } = useI18n();
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  // Filter files based on active filters and search
  const filteredFiles = useMemo(() => {
    let result = files;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = searchFiles.filter(f => f.name.toLowerCase().includes(q));
    }

    activeFilters.forEach(filter => {
      if (!filter.operator || !filter.value) return;
      if (filter.field === 'fileType') {
        result = filter.operator === 'is'
          ? result.filter(f => f.fileType === filter.value)
          : result.filter(f => f.fileType !== filter.value);
      } else if (filter.field === 'source') {
        result = filter.operator === 'is'
          ? result.filter(f => f.source === filter.value)
          : result.filter(f => f.source !== filter.value);
      }
    });

    return result;
  }, [files, searchFiles, searchQuery, activeFilters]);

  const filteredFolders = useMemo(() => {
    if (!searchQuery) return folders;
    const q = searchQuery.toLowerCase();
    return searchFolders.filter(f => f.name.toLowerCase().includes(q));
  }, [folders, searchFolders, searchQuery]);

  const isEmpty = filteredFiles.length === 0 && filteredFolders.length === 0;

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* Toolbar — matches EntityList top bar */}
      <div className="flex items-center justify-between px-3 md:px-4 h-[53px] border-b border-border pt-2 pb-2">
        <div className="hidden md:flex items-center gap-2">
          <FilterPills
            filters={activeFilters}
            filterConfigs={filterConfigs}
            maxFilters={5}
            onFiltersChange={setActiveFilters}
          />
          {viewToggle}
        </div>

        <div className="flex items-center gap-2">
          {/* Search */}
          <div className="relative hidden md:flex items-center">
            <div className={cn(
              "flex items-center transition-all duration-200 ease-out",
              searchOpen ? "w-48" : "w-8"
            )}>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "h-8 w-8 p-0 flex-shrink-0 transition-opacity duration-200",
                  searchOpen && "opacity-0 pointer-events-none absolute"
                )}
                onClick={() => setSearchOpen(true)}
              >
                <Search className="h-4 w-4" />
              </Button>
              <div className={cn(
                "relative transition-all duration-200 ease-out",
                searchOpen ? "opacity-100 w-48" : "opacity-0 w-0 pointer-events-none"
              )}>
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <input
                  type="text"
                  placeholder={t.welddrive.page.searchPlaceholder}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onBlur={() => !searchQuery && setSearchOpen(false)}
                  className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none"
                />
              </div>
            </div>
          </div>

          {newMenu}
        </div>
      </div>

      {/* Grid content */}
      {isLoading && (
        <div className="flex-1 flex items-center justify-center gap-2 p-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          <span className="text-sm text-muted-foreground">{t.welddrive.page.loading}</span>
        </div>
      )}
      {!isLoading && isEmpty && (
        <div className="flex-1 flex flex-col items-center justify-center p-12 text-center">
          <EmptyStateIllustration>
            <svg width="120" height="140" viewBox="0 0 120 140" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ transform: 'perspective(600px) rotateY(-6deg) rotateX(4deg)' }}>
              <rect x="16" y="22" width="80" height="100" rx="6" className="fill-white dark:fill-white/[0.03]" />
              <rect x="16" y="22" width="80" height="100" rx="6" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
              <path d="M56 62L56 82M46 72L66 72" className="stroke-gray-300 dark:stroke-white/20" strokeWidth="2" strokeLinecap="round" />
              <rect x="30" y="42" width="52" height="8" rx="4" className="fill-gray-100 dark:fill-white/10" />
            </svg>
          </EmptyStateIllustration>
          <h3 className="text-[15px] font-semibold text-foreground mb-1.5">{t.welddrive.page.emptyState.noFilesYet}</h3>
          <p className="text-sm text-muted-foreground mb-5">{t.welddrive.page.emptyState.noFilesDescription}</p>
          <Button size="sm" onClick={onUploadClick}>
            <Plus className="h-4 w-4 mr-0.5" />
            {t.welddrive.page.uploadFiles}
          </Button>
        </div>
      )}
      {!isLoading && !isEmpty && (
        <div className="flex-1 overflow-auto">
          <div className="relative min-h-full p-4">
            {/* Backdrop: clicking empty space clears the selection. The content sits above it
                and only lets its own buttons (the cards) receive pointer events. */}
            <button
              type="button"
              tabIndex={-1}
              aria-label={t.welddrive.page.clearSelection}
              className="absolute inset-0 cursor-default"
              onClick={onClearSelection}
            />
            <div className="pointer-events-none relative [&_button]:pointer-events-auto">
              {filteredFolders.length > 0 && (
                <div className="mb-6">
                  <p className="text-xs font-medium text-muted-foreground mb-3 px-1">{t.welddrive.page.gridSections.folders}</p>
                  <div className="grid grid-cols-[repeat(auto-fill,241px)] gap-4">
                    {filteredFolders.map((folder) => (
                      <DriveFolderCard
                        key={folder.id}
                        folder={folder}
                        isSelected={selectedIds.has(`folder-${folder.id}`)}
                        onClick={(e) => onSelect(`folder-${folder.id}`, e)}
                        onDoubleClick={() => onFolderOpen(folder.id)}
                        onRename={onRenameFolder}
                        onDuplicate={onDuplicateFolder}
                        onMove={onMoveFolder}
                        onDelete={onDeleteFolder}
                        onShare={onShareFolder}
                      />
                    ))}
                  </div>
                </div>
              )}

              {filteredFiles.length > 0 && (
                <div>
                  {filteredFolders.length > 0 && (
                    <p className="text-xs font-medium text-muted-foreground mb-3 px-1">{t.welddrive.page.gridSections.files}</p>
                  )}
                  <div className="grid grid-cols-[repeat(auto-fill,241px)] gap-4">
                    {filteredFiles.map((file) => (
                      <DriveFileCard
                        key={`${file.source}-${file.id}`}
                        file={file}
                        isSelected={selectedIds.has(`${file.source}-${file.id}`)}
                        onClick={(e) => onSelect(`${file.source}-${file.id}`, e)}
                        onDoubleClick={() => onFileClick(file)}
                        onToggleStar={onToggleStar}
                        onRename={onRename}
                        onMoveToFolder={onMoveToFolder}
                        onCopyLink={onCopyLink}
                        onDelete={onDelete}
                        onDetails={onDetails}
                        onShare={onShare}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
