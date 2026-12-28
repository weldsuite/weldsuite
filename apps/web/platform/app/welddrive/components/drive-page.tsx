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
  Eye,
  ChevronRight,
  Star,
  FolderOpen,
  Folder,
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
  UserPlus,
  type LucideIcon,
  Presentation as PresentationIcon,
  PenTool,
  MoreHorizontal,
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
import { DriveFileCard, DriveRestrictedIcon, HOVER_MENU_BUTTON_CLASS, canOpenInWeldSheets, downloadFile, onCardKeyDown, fileTypeIcons, sourceBadgeStyles, driveLabelClass, formatFileSize, formatDate } from './drive-file-card';
import { useOpenInWeldSheets } from '@/app/weldsheets/use-sheet-files';
import { canOpenInWeldDocs, useOpenInWeldDocs } from '@/app/welddocs/use-doc-files';
import { canOpenInWeldBoard, useOpenInWeldBoard } from '@/app/weldboard/use-board-open';
import { canOpenInWeldSlides, useOpenInWeldSlides } from '@/app/weldslides/use-slide-files';
import { driveFileToUnified, driveItemLink, driveListParams, folderColorClass, hasOpenOverlay, isUploadedFile } from './drive-utils';
import { useTouchItems } from './use-touch-items';
import {
  buildDriveTree,
  canAddTo,
  canChangeDriveFile,
  canChangeDriveFolder,
  driveLevel,
  filledFilters,
  filterDriveItems,
  folderAncestors,
  newFolderParentId,
  opensInPreview,
  parentFolderId,
  sortDriveItems,
  toDriveItems,
  type DriveItem,
} from './drive-items';
import { copyText } from '@/lib/clipboard';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { DriveFolderCard } from './drive-folder-card';
import { useAllFiles, useDriveFile, useEveryDriveFile, useAllDriveFolders, useStarDriveFile, useUpdateDriveFile, useDeleteDriveFile, useMoveDriveFile, useDuplicateDriveFolder, useUpdateDriveFolder, useDeleteDriveFolder, useDriveTrash, useRestoreDriveFile, useRestoreDriveFolder, usePermanentDeleteDriveFile, usePermanentDeleteDriveFolder, useEmptyDriveTrash, useSharedWithMe } from '@/hooks/queries/use-drive-queries';
import { useDriveUpload } from './use-drive-upload';
import { isApiError } from '@weldsuite/api-client';
import { toast } from 'sonner';
import type { UnifiedFile, DriveFolder } from '@/lib/api/domains/welddrive';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { EntityList, EmptyStateIllustration, type HeaderColumn, type FilterConfig, type ActiveFilter, type GroupConfig, type SortState } from '@/components/entity-list';
import { createDocument } from '@/lib/documents/api';
import { useCan } from '@weldsuite/permissions/react';
import { useSheetMutations } from '@/app/weldsheets/store/use-sheet-store';
import { useBoardMutations } from '@/app/weldboard/store/use-board-store';
import { plural } from '@/lib/i18n/plural';
import { getLocale } from '@weldsuite/i18n';
import { DRIVE_GRID_CLASS, DriveGridSkeleton } from '../skeletons';

type ViewMode = 'grid' | 'list';

/** The list or grid choice, kept between the views and visits. */
const VIEW_MODE_KEY = 'welddrive:view';

function storedViewMode(): ViewMode {
  try {
    return window.localStorage.getItem(VIEW_MODE_KEY) === 'grid' ? 'grid' : 'list';
  } catch {
    return 'list';
  }
}

/**
 * The columns after the name, for the headings and the cells alike. They keep
 * their width, and step aside one by one when the page gets narrow (a small
 * window, the Details panel open) so the name stays readable. Phones show the
 * essentials under the name instead.
 */
const COLUMN = {
  name: 'min-w-0 flex-1',
  type: 'w-[150px] shrink-0 max-md:hidden @max-[720px]:hidden',
  source: 'w-[130px] shrink-0 max-md:hidden @max-[880px]:hidden',
  size: 'w-[90px] shrink-0 max-md:hidden @max-[560px]:hidden',
  date: 'w-[150px] shrink-0 max-md:hidden',
};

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
  /** Called when another folder opens (null: My Drive), to put it in the URL: the browser's Back then goes up again. */
  onFolderChange?: (folderId: string | null) => void;
}

/** Width the file Details panel takes on the right (FileDetailPanel's default). */
const DETAIL_PANEL_WIDTH = 500;

/** "1 file" / "3 files": picks the plural form for the UI language and fills in {count}. */
function countLabel(count: number, one: string, other: string): string {
  return plural(count, { one, other }, getLocale());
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
  onOpenFile: (file: UnifiedFile) => void;
  onOpenFolder: (folder: DriveFolder) => void;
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
    <DropdownMenuContent align={align} className="min-w-48" sideOffset={4}>
      <DropdownMenuItem onClick={handleRestore}>
        <RotateCcw className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.restore}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        variant="destructive"
        onClick={handleDeletePermanently}
      >
        <Trash2 className="h-4 w-4 mr-0.5" />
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
  const canChange = canChangeDriveFile(file);
  const openInSheets = useOpenInWeldSheets();
  const openInDocs = useOpenInWeldDocs();
  const openInBoard = useOpenInWeldBoard();
  const openInSlides = useOpenInWeldSlides();
  return (
    <DropdownMenuContent align={align} className="min-w-52" sideOffset={4}>
      {!file.isWeldDoc && (
        <DropdownMenuItem onClick={() => actions.onOpenFile(file)}>
          <Eye className="h-4 w-4 mr-0.5" />
          {t.welddrive.page.actions.open}
        </DropdownMenuItem>
      )}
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
            variant="destructive"
            onClick={() => actions.onDeleteFile(file)}
          >
            <Trash2 className="h-4 w-4 mr-0.5" />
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
  const canChange = canChangeDriveFolder(folder);
  return (
    <DropdownMenuContent align={align} className="min-w-48" sideOffset={4}>
      <DropdownMenuItem onClick={() => actions.onOpenFolder(folder)}>
        <FolderOpen className="h-4 w-4 mr-0.5" />
        {t.welddrive.page.actions.open}
      </DropdownMenuItem>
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
            variant="destructive"
            onClick={() => actions.onDeleteFolder(folder)}
          >
            <Trash2 className="h-4 w-4 mr-0.5" />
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

// "Modified" column: the auto-delete countdown in the trash, the date of the last change elsewhere
function DriveModifiedCell({ item, isTrashView, compact = false }: Readonly<{ item: DriveItem; isTrashView: boolean; compact?: boolean }>) {
  const { t } = useI18n();
  if (isTrashView) {
    const daysLeft = Math.max(0, 30 - Math.floor((Date.now() - new Date(item.date).getTime()) / 86400000));
    return <span className={cn(compact ? 'text-[11px]' : 'text-sm', 'whitespace-nowrap tabular-nums text-orange-500')}>{daysLeft === 0 ? t.welddrive.page.trash.deletingSoon : t.welddrive.page.trash.deletesIn.replace('{days}', String(daysLeft))}</span>;
  }
  return <span className={cn(compact ? 'text-[11px]' : 'text-sm', 'tabular-nums')}>{formatDate(item.date)}</span>;
}

/** What a dragged row carries: the ids of the Drive files, joined by commas. */
const DRAGGED_FILES_TYPE = 'application/x-drive-file-id';

const NOTHING_DRAGGED: ReadonlySet<string> = new Set();

/** The Drive files being dragged; none when files come from the computer. */
function draggedFileIds(data: DataTransfer): string[] {
  return data.getData(DRAGGED_FILES_TYPE).split(',').filter(Boolean);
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
        className="flex items-center gap-1.5 h-[50px] px-4 bg-popover border border-border rounded-xl max-w-[320px] shadow-sm animate-in fade-in zoom-in-95 duration-150"
      >
        <span className="shrink-0 [&>svg]:h-4 [&>svg]:w-4" dangerouslySetInnerHTML={{ __html: ghost.iconHtml }} />
        <span className="text-sm font-medium text-popover-foreground truncate">{ghost.name}</span>
      </div>
    </div>
  );
}

// Overlay shown while files are dragged over the page
function DriveDropOverlay({ visible, destination }: Readonly<{ visible: boolean; destination: string }>) {
  const { t } = useI18n();
  if (!visible) return null;

  return (
    <div className="absolute inset-0 z-50 bg-primary/5 border-[2.5px] border-dashed border-primary rounded-lg flex items-center justify-center pointer-events-none">
      <div className="flex flex-col items-center gap-2 text-primary">
        <Upload className="h-10 w-10" />
        <p className="text-lg font-semibold">{t.welddrive.page.dragAndDrop.dropFilesToUpload}</p>
        <p className="text-sm text-muted-foreground">{t.welddrive.page.dragAndDrop.dropFilesDescription.replace('{destination}', destination)}</p>
      </div>
    </div>
  );
}

type DriveTranslations = ReturnType<typeof useI18n>['t'];

function getDriveEmptyState(
  t: DriveTranslations,
  view: DriveView,
  onUploadClick: () => void,
  { inFolder, canAdd }: { inFolder: boolean; canAdd: boolean },
) {
  const illustration = (Icon: typeof Trash) => (
    <EmptyStateIllustration>
      <Icon className="h-24 w-24 text-[#e0e0e0] dark:text-white/8" strokeWidth={0.5} />
    </EmptyStateIllustration>
  );

  if (view === 'trash') {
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
  if (!canAdd) {
    return {
      icon: illustration(Folder),
      title: t.welddrive.page.emptyState.thisFolderIsEmpty,
      description: t.welddrive.page.emptyState.viewOnlyFolder,
    };
  }
  return {
    icon: illustration(Folder),
    title: inFolder ? t.welddrive.page.emptyState.thisFolderIsEmpty : t.welddrive.page.emptyState.noFilesYet,
    description: t.welddrive.page.emptyState.noFilesDescription,
    action: {
      label: t.welddrive.page.uploadFiles,
      onClick: onUploadClick,
    },
  };
}

const PATH_STEP_CLASS =
  'min-w-0 max-w-32 truncate rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring';

/** Where the open folder is: the folder around it and its own name, with the folders further up in a menu. */
function FolderPath({ ancestors, name, onOpen }: Readonly<{ ancestors: DriveFolder[]; name: string; onOpen: (folderId: string) => void }>) {
  const { t } = useI18n();
  const parent = ancestors.at(-1);
  const further = ancestors.slice(0, -1);
  const separator = <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
  return (
    <nav aria-label={t.welddrive.page.path.label} className="mr-2 flex min-w-0 items-center gap-1">
      {parent && (
        // A phone has room for the open folder's own name, and Back to go up.
        <span className="flex min-w-0 items-center gap-1 max-md:hidden">
          {further.length > 0 && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="h-7 w-7 shrink-0 p-0 text-muted-foreground" aria-label={t.welddrive.page.path.more}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-w-72">
                  {further.map(folder => (
                    <DropdownMenuItem key={folder.id} onClick={() => onOpen(folder.id)}>
                      <Folder className="h-4 w-4 mr-0.5" />
                      <span className="truncate">{folder.name}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {separator}
            </>
          )}
          <button type="button" className={PATH_STEP_CLASS} title={parent.name} onClick={() => onOpen(parent.id)}>
            {parent.name}
          </button>
          {separator}
        </span>
      )}
      <span className="max-w-40 truncate text-sm font-medium text-foreground" title={name} aria-current="page">
        {name}
      </span>
    </nav>
  );
}

// Back and where the open folder is, and the list/grid switch
function DriveViewControls({
  inFolder,
  folder,
  ancestors,
  onOpenFolder,
  onBack,
  viewMode,
  onViewModeChange,
}: Readonly<{
  inFolder: boolean;
  folder?: DriveFolder;
  /** The folders it lies in, outermost first. */
  ancestors: DriveFolder[];
  onOpenFolder: (folderId: string) => void;
  onBack: () => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
}>) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-1">
      {inFolder && (
        <>
          <Button
            variant="outline"
            className="h-8 text-sm px-3 shadow-none text-muted-foreground mr-1"
            onClick={onBack}
          >
            <ChevronLeft className="h-4 w-4 -ml-0.5 mr-0.5" />
            {t.welddrive.toolbar.back}
          </Button>
          {folder && <FolderPath ancestors={ancestors} name={folder.name} onOpen={onOpenFolder} />}
        </>
      )}
      <div className="flex items-center border bg-background dark:bg-input/30 dark:border-input rounded-md overflow-hidden shadow-none">
        <Button
          variant="ghost"
          onClick={() => onViewModeChange('list')}
          className={cn(
            "h-[30px] w-8 flex items-center justify-center transition-colors",
            viewMode === 'list'
              ? "bg-accent text-accent-foreground dark:bg-input/50"
              : "text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-input/50"
          )}
          title={t.welddrive.page.listView}
          aria-label={t.welddrive.page.listView}
          aria-pressed={viewMode === 'list'}
        >
          <List className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          onClick={() => onViewModeChange('grid')}
          className={cn(
            "h-[30px] w-8 flex items-center justify-center transition-colors",
            viewMode === 'grid'
              ? "bg-accent text-accent-foreground dark:bg-input/50"
              : "text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-input/50"
          )}
          title={t.welddrive.page.gridView}
          aria-label={t.welddrive.page.gridView}
          aria-pressed={viewMode === 'grid'}
        >
          <LayoutGrid className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

/** The files before and after this one, for the preview's arrows. */
function neighbours(files: UnifiedFile[], file: UnifiedFile | null) {
  const index = files.findIndex(f => f.id === file?.id && f.source === file?.source);
  if (index < 0) return { previous: undefined, next: undefined };
  return { previous: files[index - 1], next: files[index + 1] };
}

/** What the open view shows: its files and folders, and how loading them goes. */
function useDriveViewData(view: DriveView, typeFilter: string, sourceFilter: string) {
  const isTrashView = view === 'trash';
  const showFolders = view === 'my-drive' && !sourceFilter;
  const trashQuery = useDriveTrash(isTrashView);
  const trashData = trashQuery.data;

  // Determine which data source to use based on view
  const useAggregated = view === 'all-files' || view === 'recent' || !!sourceFilter;
  // Trash and Shared with me each have a list of their own.
  const useDriveList = !useAggregated && !isTrashView && view !== 'shared';

  // Query params for the active view. They go into the query key, so they
  // must stay the same object from render to render (Recent's start date is
  // rounded to the day for that reason).
  const listParams = useMemo(
    () => driveListParams(view, { type: typeFilter, source: sourceFilter }),
    [typeFilter, sourceFilter, view],
  );

  const allFilesQuery = useAllFiles(useAggregated ? listParams : undefined);
  const driveFilesQuery = useEveryDriveFile(useDriveList ? listParams : undefined);
  const allFoldersQuery = useAllDriveFolders();
  // Shared with me: what teammates shared with the current user (drive_shares).
  const sharedQuery = useSharedWithMe(view === 'shared');
  const allFolders = useMemo(() => allFoldersQuery.data?.data || [], [allFoldersQuery.data]);

  const activeQuery = useAggregated ? allFilesQuery : driveFilesQuery;
  const rawFiles = useMemo(() => activeQuery.data?.data || [], [activeQuery.data]);
  const folders = useMemo(() => {
    if (isTrashView) return trashData?.folders || [];
    if (view === 'shared') return sharedQuery.data?.folders || [];
    return showFolders ? allFolders : [];
  }, [isTrashView, trashData, view, sharedQuery.data, showFolders, allFolders]);

  // What the open view shows comes from these requests: it is loading until each
  // has answered, and has failed when one did and there is nothing to show instead.
  // A role may read files but not folders: that refusal leaves the files on the page.
  const ownLists: Partial<Record<DriveView, typeof trashQuery | typeof sharedQuery>> = { trash: trashQuery, shared: sharedQuery };
  const viewQueries = [ownLists[view] ?? activeQuery, ...(showFolders ? [allFoldersQuery] : [])];
  const isLoading = viewQueries.some(q => q.isLoading);
  const foldersRefused = isApiError(allFoldersQuery.error) && allFoldersQuery.error.status === 403;
  const failedQueries = viewQueries.filter(q => q.isError && !q.data && !(q === allFoldersQuery && foldersRefused));

  // Apply client-side view filters
  const files = useMemo(() => {
    let result = rawFiles;

    if (view === 'starred') {
      result = result.filter(f => f.isStarred);
    }

    if (view === 'uploads') {
      // Files uploaded to Drive itself, newest first: not the documents,
      // sheets and boards the apps keep in Drive, nor a module's records.
      result = result.filter(isUploadedFile);
      result = [...result].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }

    if (view === 'shared') {
      // Newest share first, as the API orders them.
      return sharedQuery.data?.files || [];
    }

    if (view === 'trash') {
      // Trash returns raw rows; map them to the list shape (field names differ)
      return (trashData?.files || []).map(driveFileToUnified);
    }

    return result;
  }, [rawFiles, view, trashData, sharedQuery.data]);

  return { isTrashView, showFolders, allFolders, folders, files, rawFiles, isLoading, failedQueries };
}

export function DrivePage({ view = 'my-drive', typeFilter, sourceFilter, folderId: initialFolderId, fileId: linkedFileId, onFileLinkClosed, onFolderChange }: Readonly<DrivePageProps>) {
  const navigate = useNavigate();
  const { t } = useI18n();

  const [viewMode, setViewMode] = useState<ViewMode>(storedViewMode);
  const chooseViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_KEY, mode);
    } catch {
      // Private mode or a full store: the choice then lasts until the next visit.
    }
  }, []);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(initialFolderId || null);
  const sidebarView: DriveView = view;
  const activeTypeFilter = typeFilter || '';
  const activeSourceFilter = sourceFilter || '';
  const [previewFile, setPreviewFile] = useState<UnifiedFile | null>(null);
  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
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
  const [confirmTrashSelection, setConfirmTrashSelection] = useState(false);
  // The trash row the person chose "Delete permanently" on, until they confirm.
  const [purgeItem, setPurgeItem] = useState<DriveItem | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastSelectedIdRef = useRef<string | null>(null);
  const { isTouchRef, heldRef, hold, touchProps } = useTouchItems();
  // The current lists, for the handlers that outlive a render (a drag, a shift-click)
  const sortedItemsRef = useRef<DriveItem[]>([]);
  const rawFilesRef = useRef<UnifiedFile[]>([]);
  const allFoldersRef = useRef<DriveFolder[]>([]);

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

  // Escape to deselect, unless it closes something on top of the list first
  const previewOpen = !!previewFile;
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || previewOpen || hasOpenOverlay()) return;
      clearSelection();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [clearSelection, previewOpen]);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<DragGhost | null>(null);
  const [draggingIds, setDraggingIds] = useState<ReadonlySet<string>>(NOTHING_DRAGGED);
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
  const duplicateFolderMutation = useDuplicateDriveFolder();
  const updateFolderMutation = useUpdateDriveFolder();
  const deleteFolderMutation = useDeleteDriveFolder();
  const restoreFileMutation = useRestoreDriveFile();
  const restoreFolderMutation = useRestoreDriveFolder();
  const permanentDeleteFileMutation = usePermanentDeleteDriveFile();
  const permanentDeleteFolderMutation = usePermanentDeleteDriveFolder();
  const emptyTrashMutation = useEmptyDriveTrash();

  const { isTrashView, showFolders, allFolders, folders, files, rawFiles, isLoading, failedQueries } =
    useDriveViewData(sidebarView, activeTypeFilter, activeSourceFilter);
  rawFilesRef.current = rawFiles;
  allFoldersRef.current = allFolders;

  // Sync folder from URL, also when the browser's Back or Forward changed it
  useEffect(() => {
    setCurrentFolderId(initialFolderId || null);
    clearSelection();
  }, [initialFolderId, clearSelection]);

  const currentFolder = allFolders.find(f => f.id === currentFolderId);
  // A folder someone shared to look at takes no files, folders or documents from here.
  const canAddHere = canAddTo(currentFolder);

  // Page-level drag-and-drop
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounter = useRef(0);

  const handlePageDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current++;
    if (!isTrashView && canAddHere && e.dataTransfer.types.includes('Files')) {
      setIsDraggingOver(true);
    }
  }, [isTrashView, canAddHere]);

  const handlePageDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current--;
    if (dragCounter.current <= 0) {
      dragCounter.current = 0;
      setIsDraggingOver(false);
    }
  }, []);

  const handlePageDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
  }, []);

  const uploadFiles = useDriveUpload(currentFolderId);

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

  const moveDraggedFiles = useCallback(async (fileIds: string[], folderId: string | null) => {
    // Dropped where it already is: nothing to move, nothing to announce.
    const ids = fileIds.filter(id => {
      const file = rawFilesRef.current.find(f => f.id === id && f.source === 'drive');
      return !file || (file.folderId ?? null) !== folderId;
    });
    if (ids.length === 0) return;
    const folder = allFoldersRef.current.find(f => f.id === folderId);
    const toasts = t.welddrive.toasts;
    const results = await Promise.allSettled(ids.map(id => moveMutation.mutateAsync({ id, folderId })));
    const failed = results.filter(r => r.status === 'rejected').length;
    if (failed < ids.length) {
      toast.success(folder ? toasts.movedToFolder.replace('{folderName}', folder.name) : toasts.movedToMyDrive);
    }
    if (failed > 0) {
      toast.error(ids.length === 1 ? toasts.failedToMoveFile : countLabel(failed, toasts.itemFailed, toasts.itemsFailed));
    }
  }, [moveMutation, t]);

  const handlePageDrop = useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    dragCounter.current = 0;
    setIsDraggingOver(false);
    if (isTrashView) return;

    // Files dragged out of a folder land in the folder the page shows
    const fileIds = draggedFileIds(e.dataTransfer);
    if (fileIds.length > 0) {
      if (showFolders && canAddHere) void moveDraggedFiles(fileIds, currentFolderId);
      return;
    }
    if (!canAddHere) {
      toast.error(t.welddrive.page.emptyState.viewOnlyFolder);
      return;
    }

    await uploadFiles(Array.from(e.dataTransfer.files));
  }, [isTrashView, canAddHere, showFolders, currentFolderId, uploadFiles, moveDraggedFiles, t]);

  // Listen for create-folder event from sidebar
  useEffect(() => {
    const handler = () => setShowCreateFolder(true);
    window.addEventListener('welddrive:create-folder', handler);
    return () => window.removeEventListener('welddrive:create-folder', handler);
  }, []);
  useCreateIntent(() => setShowCreateFolder(true), { kind: 'folder' });

  const query = searchQuery.trim().toLowerCase();
  // A search or a filter looks through the whole of WeldDrive, not only the open folder.
  const isNarrowed = query !== '' || filledFilters(activeFilters).length > 0;
  const items = useMemo(() => {
    if (showFolders && !isNarrowed && viewMode === 'list') {
      return buildDriveTree({ folders, files, expanded: expandedFolders }, t, sortState, currentFolderId);
    }
    const level = showFolders && !isNarrowed ? driveLevel(folders, files, currentFolderId) : { folders, files };
    const found = toDriveItems(level.folders, level.files, t).filter(i => i.name.toLowerCase().includes(query));
    return sortDriveItems(filterDriveItems(found, activeFilters), sortState);
  }, [showFolders, isNarrowed, viewMode, folders, files, expandedFolders, t, sortState, currentFolderId, query, activeFilters]);

  // The preview and Details panel keep the file they opened with; show the
  // list's current copy of it so a star or rename shows up there too.
  const latestFile = useCallback(
    (file: UnifiedFile | null) =>
      file ? (files.find(f => f.id === file.id && f.source === file.source) ?? file) : null,
    [files],
  );
  const currentPreviewFile = useMemo(() => latestFile(previewFile), [latestFile, previewFile]);
  const currentDetailFile = useMemo(() => latestFile(detailFile), [latestFile, detailFile]);

  const handleFolderOpen = useCallback((folderId: string) => {
    // A shared folder opens in My Drive, where its contents are listed.
    if (sidebarView === 'shared') {
      navigate({ to: '/welddrive', search: { folderId } });
      return;
    }
    setCurrentFolderId(folderId);
    onFolderChange?.(folderId);
    // The folder opens from a search too: show what is in it, not the matches.
    setSearchQuery('');
    setActiveFilters([]);
    clearSelection();
  }, [sidebarView, navigate, onFolderChange, clearSelection]);

  const handleNavigateUp = () => {
    const folderId = parentFolderId(currentFolder, allFolders);
    setCurrentFolderId(folderId);
    onFolderChange?.(folderId);
    clearSelection();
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

  // A spreadsheet or board is kept by its own app, and opens there.
  const canCreateSheets = useCan('sheets:create');
  const canCreateBoards = useCan('boards:create');
  const { create: createSheet } = useSheetMutations();
  const { create: createBoard } = useBoardMutations();
  const handleCreateSpreadsheet = async () => {
    if (createSheet.isPending) return;
    const names = t.weldsheets.home;
    try {
      const sheet = await createSheet.mutateAsync({ name: names.untitled, firstTabName: names.firstTab, folderId: currentFolderId });
      void navigate({ to: '/weldsheets/$sheetId', params: { sheetId: sheet.id } });
    } catch {
      toast.error(t.welddrive.toasts.failedToCreateSpreadsheet);
    }
  };
  const handleCreateBoard = async () => {
    if (createBoard.isPending) return;
    // The mutation reports a failure itself; there is nothing to open then.
    const board = await createBoard.mutateAsync({ name: t.weldboard.home.untitled, folderId: currentFolderId }).catch(() => null);
    if (board) void navigate({ to: '/weldboard/$boardId', params: { boardId: board.id } });
  };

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


  const toggleSelected = useCallback((item: DriveItem) => {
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
  }, []);

  const handleItemClick = useCallback((item: DriveItem, e: React.MouseEvent | React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey) {
      toggleSelected(item);
    } else if (e.shiftKey && lastSelectedIdRef.current) {
      // Range select
      const list = sortedItemsRef.current;
      const lastIdx = list.findIndex(i => i.id === lastSelectedIdRef.current);
      const curIdx = list.findIndex(i => i.id === item.id);
      if (lastIdx >= 0 && curIdx >= 0) {
        const start = Math.min(lastIdx, curIdx);
        const end = Math.max(lastIdx, curIdx);
        const rangeIds = list.slice(start, end + 1).filter(i => i.kind !== 'empty').map(i => i.id);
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
  }, [toggleSelected]);

  /** What is in the trash can be put back, not opened; its files can still be looked at. */
  const canOpen = useCallback(
    (item: DriveItem) => !isTrashView || (!!item._file && opensInPreview(item._file)),
    [isTrashView],
  );

  const handleItemOpen = useCallback((item: DriveItem) => {
    if (!canOpen(item)) return;
    if (item._folder) {
      // The list unfolds a folder in place; the grid, and a shared folder, go into it.
      if (viewMode === 'list' && showFolders && !isNarrowed) toggleFolderExpanded(item._folder.id);
      else handleFolderOpen(item._folder.id);
    } else if (item._file) {
      handleFileClick(item._file);
    }
  }, [canOpen, viewMode, showFolders, isNarrowed, toggleFolderExpanded, handleFolderOpen, handleFileClick]);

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

  const handleSort = useCallback((columnId: string) => {
    setSortState(prev => {
      if (prev?.columnId === columnId) {
        if (prev.direction === 'asc') return { columnId, direction: 'desc' as const };
        return null;
      }
      return { columnId, direction: 'asc' as const };
    });
  }, []);

  sortedItemsRef.current = items;

  // Drop ids that left the list (restored, trashed, deleted, filtered out): the
  // selection bar must only count what is still there.
  useEffect(() => {
    setSelectedIds(prev => {
      if (prev.size === 0) return prev;
      const present = new Set(items.map(i => i.id));
      const next = new Set([...prev].filter(id => present.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  // Header columns
  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'name', header: t.welddrive.page.columns.name, width: COLUMN.name, sortable: true },
    { id: 'fileType', header: t.welddrive.page.columns.type, width: COLUMN.type, sortable: true },
    { id: 'source', header: t.welddrive.page.columns.source, width: COLUMN.source, sortable: true },
    { id: 'fileSize', header: t.welddrive.page.columns.size, width: COLUMN.size, sortable: true },
    { id: 'date', header: isTrashView ? t.welddrive.page.columns.deletesIn : t.welddrive.page.columns.modified, width: COLUMN.date, sortable: true },
  ], [t, isTrashView]);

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
        // Neither the preview nor the Details panel stays open on a file that is gone.
        handleClosePreview();
        setDetailFile(open => (open?.id === deleteFile.id ? null : open));
      },
      onError: () => toast.error(t.welddrive.toasts.failedToMoveToTrash),
    });
  }, [deleteFile, deleteMutation, handleClosePreview, t]);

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
    const toasts = t.welddrive.toasts;
    // Copying what is in it can take a while.
    const progress = toast.loading(toasts.duplicatingFolder.replace('{name}', folder.name));
    duplicateFolderMutation.mutate(
      { id: folder.id, name: t.welddrive.folderActions.copyNameSuffix.replace('{name}', folder.name) },
      {
        onSuccess: ({ failed }) => {
          toast.success(toasts.folderDuplicated);
          if (failed > 0) toast.warning(countLabel(failed, toasts.itemNotCopied, toasts.itemsNotCopied));
        },
        onError: () => toast.error(toasts.failedToDuplicateFolder),
        onSettled: () => toast.dismiss(progress),
      },
    );
  }, [duplicateFolderMutation, t]);

  // Handlers and mutations used by the per-row "more" menu
  const rowMenuActions = useMemo<DriveRowMenuActions>(() => ({
    restoreFileMutation,
    restoreFolderMutation,
    onDeletePermanently: setPurgeItem,
    forgetItem,
    openDocument,
    onOpenFile: handleFileClick,
    onOpenFolder: (folder) => handleFolderOpen(folder.id),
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
    handleFileClick,
    handleFolderOpen,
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
    // Holding a finger on a row selects it; it doesn't pick the row up.
    if (isTouchRef.current) {
      e.preventDefault();
      return;
    }

    // Dragging one of the selected files takes the others along.
    const selected = selectedIds.has(item.id)
      ? sortedItemsRef.current.filter(i => selectedIds.has(i.id) && i._file && canChangeDriveFile(i._file))
      : [item];
    e.dataTransfer.setData(DRAGGED_FILES_TYPE, selected.map(i => i._file!.id).join(','));
    e.dataTransfer.effectAllowed = 'move';

    // Hide native drag ghost
    if (emptyImg.current) {
      e.dataTransfer.setDragImage(emptyImg.current, 0, 0);
    }

    // Get icon HTML from the row
    const row = e.currentTarget as HTMLElement;
    const iconEl = row.querySelector('[data-drag-handle] svg:not([data-drag-exclude])');
    const iconHtml = iconEl ? iconEl.outerHTML : '';
    const name = selected.length > 1
      ? t.welddrive.page.selection.selected.replace('{count}', String(selected.length))
      : item.name;
    setDragGhost({ name, iconHtml, x: e.clientX, y: e.clientY });
    setDraggingIds(new Set(selected.map(i => i.id)));
  }, [selectedIds, isTouchRef, t]);

  /** Can the dragged thing be dropped on this row: a folder the caller may add to. */
  const isDropTarget = (item: DriveItem) => !isTrashView && !!item._folder && canChangeDriveFolder(item._folder);

  // Drop a dragged drive file, or files from the computer, onto a folder row
  const handleRowDrop = (item: DriveItem, e: React.DragEvent<HTMLDivElement>) => {
    const folder = item._folder;
    if (!folder || !isDropTarget(item)) return;

    e.preventDefault();
    e.stopPropagation();
    setDragOverFolderId(null);
    // The page under the row doesn't see this drop: put its overlay away here.
    dragCounter.current = 0;
    setIsDraggingOver(false);
    const fileIds = draggedFileIds(e.dataTransfer);
    if (fileIds.length > 0) void moveDraggedFiles(fileIds, folder.id);
    else void uploadFiles(Array.from(e.dataTransfer.files), folder.id);
  };

  // Right-click a row: select it (unless it is part of the selection) and
  // open its menu at the pointer.
  const handleRowContextMenu = useCallback((item: DriveItem, e: React.MouseEvent) => {
    e.preventDefault();
    // Android sends a right-click for a finger that is held down, and then stops reporting the finger.
    if (isTouchRef.current) {
      hold(() => toggleSelected(item));
      return;
    }
    if (!selectedIds.has(item.id)) {
      setSelectedIds(new Set([item.id]));
      lastSelectedIdRef.current = item.id;
    }
    setContextMenu({ item, x: e.clientX, y: e.clientY });
  }, [selectedIds, isTouchRef, hold, toggleSelected]);

  // A click selects; a tap opens, or changes the selection while there is one.
  const handleItemPress = (item: DriveItem, e: React.MouseEvent) => {
    if (!isTouchRef.current) handleItemClick(item, e);
    else if (heldRef.current) heldRef.current = false;
    else if (selectedIds.size > 0 || !canOpen(item)) toggleSelected(item);
    else handleItemOpen(item);
  };

  // Two quick taps are two taps, each handled above; the browser reports a double-click for them as well.
  const handleItemDoublePress = (item: DriveItem) => {
    if (!isTouchRef.current) handleItemOpen(item);
  };

  const itemMenu = (item: DriveItem) => (
    <DriveRowMenuContent item={item} isTrashView={isTrashView} actions={rowMenuActions} />
  );

  // The second line of a card: when it is deleted for good, or a file's size and date.
  const cardNote = (item: DriveItem) => {
    if (isTrashView) return <DriveModifiedCell item={item} isTrashView compact />;
    if (!item._file) return undefined;
    const facts = [formatFileSize(item.fileSize), formatDate(item.date)].filter(Boolean);
    return <span className="text-[11px] tabular-nums text-muted-foreground">{facts.join(' · ')}</span>;
  };

  // One folder or file in the grid
  const renderCard = (item: DriveItem) => {
    const card = {
      isSelected: selectedIds.has(item.id),
      onPress: (e: React.MouseEvent) => handleItemPress(item, e),
      onSelect: (e: React.KeyboardEvent) => handleItemClick(item, e),
      onDoublePress: () => handleItemDoublePress(item),
      onOpen: () => handleItemOpen(item),
      touch: touchProps(() => toggleSelected(item)),
      onContextMenu: (e: React.MouseEvent) => handleRowContextMenu(item, e),
      menu: itemMenu(item),
      note: cardNote(item),
    };
    if (item._folder) return <DriveFolderCard key={item.id} folder={item._folder} {...card} />;
    if (item._file) return <DriveFileCard key={item.id} file={item._file} {...card} />;
    return null;
  };

  // One folder or file in the list
  const renderRow = (item: DriveItem) => {
    const indent = item.depth * 24;
    if (item.kind === 'empty') {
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
    // Only My Drive lists what is in a folder; elsewhere there is nothing to unfold.
    const canExpand = isFolder && showFolders && !isNarrowed;
    const isExpanded = canExpand && !!item._folder && expandedFolders.has(item._folder.id);
    const FolderIcon = isExpanded ? FolderOpen : Folder;
    const FileIcon = isFolder ? FolderIcon : (typeConfig.icon);
    const badgeClass = sourceBadgeStyles[item.source] || sourceBadgeStyles.drive;

    const isDragOver = isFolder && item._folder && dragOverFolderId === item._folder.id;
    const isBeingDragged = draggingIds.has(item.id);

    const isSelected = selectedIds.has(item.id);

    let rowStateClass = 'hover:bg-gray-50 dark:hover:bg-secondary/50';
    if (isDragOver) rowStateClass = 'bg-primary/10 border-primary/30';
    else if (isSelected) rowStateClass = 'bg-primary/8 dark:bg-primary/15';

    return (
      // A div acting as a button, not a <button>: the ⋮ menu inside it is a button of its own.
      <div
        role="button"
        tabIndex={0}
        aria-label={item.name}
        aria-pressed={isSelected}
        aria-expanded={canExpand ? isExpanded : undefined}
        key={item.id}
        {...touchProps(() => toggleSelected(item))}
        onKeyDown={(e) => onCardKeyDown(e, { select: (key) => handleItemClick(item, key), open: () => handleItemOpen(item) })}
        onClick={(e) => {
          // Menu content is portaled but still bubbles through the React tree: ignore it.
          if (!e.currentTarget.contains(e.target as Node)) return;
          handleItemPress(item, e);
        }}
        onDoubleClick={(e) => {
          if (e.currentTarget.contains(e.target as Node)) handleItemDoublePress(item);
        }}
        onContextMenu={(e) => handleRowContextMenu(item, e)}
        draggable={!isTrashView && !!item._file && canChangeDriveFile(item._file)}
        onDragStart={(e) => handleRowDragStart(item, e)}
        onDrag={(e) => {
          if (e.clientX > 0 || e.clientY > 0) {
            setDragGhost(prev => prev ? { ...prev, x: e.clientX, y: e.clientY } : null);
          }
        }}
        onDragEnd={() => {
          setDragGhost(null);
          setDraggingIds(NOTHING_DRAGGED);
        }}
        onDragOver={(e) => {
          if (item._folder && isDropTarget(item)) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = e.dataTransfer.types.includes('Files') ? 'copy' : 'move';
            setDragOverFolderId(item._folder.id);
          }
        }}
        onDragLeave={(e) => {
          // Moving onto something inside the row is not leaving it.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragOverFolderId(open => (open === item._folder?.id ? null : open));
          }
        }}
        onDrop={(e) => handleRowDrop(item, e)}
        className={cn(
          // select-none: a double-click opens the item instead of selecting a word
          'flex items-center gap-4 px-4 cursor-pointer select-none border-b border-gray-200/70 dark:border-border group transition-all duration-200',
          'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          rowStateClass,
          isBeingDragged && 'opacity-40 bg-muted/30',
        )}
        style={{ height: '51px' }}
      >
        {/* Name */}
        <div data-drag-handle className={cn(COLUMN.name, 'flex items-center gap-1.5')} style={{ paddingLeft: `${indent}px` }}>
          {canExpand && (
            <ChevronRight
              data-drag-exclude
              className={cn(
                'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
                isExpanded && 'rotate-90',
              )}
            />
          )}
          <FileIcon className={cn('h-4 w-4 shrink-0', isFolder ? folderColorClass(item._folder?.color) : typeConfig.color)} />
          <div className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1">
              <span className="text-sm font-medium truncate text-gray-900 dark:text-foreground" title={item.name}>
                {item.name}
              </span>
              {(item._file?.effectiveAccess ?? item._folder?.effectiveAccess) === 'restricted' && <DriveRestrictedIcon />}
            </span>
            {/* Phones: the Type/Source/Size/Modified columns are hidden, so the
                essentials move to a second line under the name. */}
            <span className="flex min-w-0 items-center gap-1.5 truncate text-muted-foreground md:hidden">
              {item.fileSize !== null && (
                <span className="text-[11px] tabular-nums">{formatFileSize(item.fileSize)}</span>
              )}
              <DriveModifiedCell item={item} isTrashView={isTrashView} compact />
            </span>
          </div>
          {item.isStarred && (
            <Star data-drag-exclude className="h-3.5 w-3.5 text-yellow-400 fill-yellow-400 shrink-0" />
          )}
        </div>

        {/* Type */}
        <div className={cn(COLUMN.type, 'truncate text-sm text-muted-foreground')} title={item.typeLabel}>
          {item.typeLabel}
        </div>

        {/* Source */}
        <div className={cn(COLUMN.source, 'flex')}>
          {item._file && (
            <span className={cn('max-w-full', driveLabelClass, badgeClass)} title={item.sourceLabel}>
              <span className="truncate">{item.sourceLabel}</span>
            </span>
          )}
        </div>

        {/* Size */}
        <div className={cn(COLUMN.size, 'text-sm text-muted-foreground tabular-nums')}>
          {item.fileSize !== null ? formatFileSize(item.fileSize) : '—'}
        </div>

        {/* Modified / Auto-delete countdown */}
        <div className={cn(COLUMN.date, 'text-sm text-muted-foreground')}>
          <DriveModifiedCell item={item} isTrashView={isTrashView} />
        </div>

        {/* Actions */}
        <div className="w-[40px] shrink-0 flex items-center justify-center">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                className={cn('h-8 w-8 p-0 rounded-md hover:bg-muted', HOVER_MENU_BUTTON_CLASS)}
                aria-label={t.common.actions.openMenu}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <MoreVertical className="h-4 w-4 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            {itemMenu(item)}
          </DropdownMenu>
        </div>
      </div>
    );
  };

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
          // The label is hidden below md, where the button is just a "+".
          aria-label={t.welddrive.page.newButton}
        >
          <Plus className="h-4 w-4 md:mr-0.5" />
          <span className="hidden md:inline">{t.welddrive.page.newButton}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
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
        {canCreateSheets && (
          <DropdownMenuItem onClick={() => void handleCreateSpreadsheet()} data-testid="welddrive-new-sheet-btn">
            <FileSpreadsheet className="h-4 w-4 mr-0.5 text-green-500" />
            {t.welddrive.page.newSpreadsheet}
          </DropdownMenuItem>
        )}
        {canCreateBoards && (
          <DropdownMenuItem onClick={() => void handleCreateBoard()} data-testid="welddrive-new-board-btn">
            <PenTool className="h-4 w-4 mr-0.5 text-violet-500" />
            {t.welddrive.page.newWhiteboard}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const noResultsState = {
    title: t.welddrive.page.emptyState.noFilesFound,
    description: t.welddrive.page.emptyState.noFilesFoundDescription,
  };

  const trashHasItems = isTrashView && files.length + folders.length > 0;
  const emptyTrashButton = trashHasItems && (
    <Button
      variant="outline"
      className="h-8 text-sm px-3 shadow-none text-red-600 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950"
      onClick={() => setConfirmEmptyTrash(true)}
      // The label is hidden below md, where the button is just the bin.
      aria-label={t.welddrive.page.emptyTrash}
    >
      <Trash2 className="h-4 w-4 md:mr-1" />
      <span className="hidden md:inline">{t.welddrive.page.emptyTrash}</span>
    </Button>
  );
  const actionButtons = isTrashView ? emptyTrashButton : canAddHere && newMenu;

  // Resolve selected items to their underlying files (for the action bar)
  const selectedFiles = useMemo(() => {
    if (selectedIds.size === 0) return [];
    return items
      .filter(i => selectedIds.has(i.id) && i.kind === 'file' && i._file)
      .map(i => i._file!);
  }, [selectedIds, items]);

  const selectedFolders = useMemo(() => {
    if (selectedIds.size === 0) return [];
    return items
      .filter(i => selectedIds.has(i.id) && i.kind === 'folder' && i._folder)
      .map(i => i._folder!);
  }, [selectedIds, items]);

  /** Runs one change per selected item, then says how many went through and how many didn't. */
  const runForEach = useCallback(async (changes: Promise<unknown>[], one: string, many: string) => {
    const results = await Promise.allSettled(changes);
    const failed = results.filter(r => r.status === 'rejected').length;
    const done = results.length - failed;
    if (done > 0) toast.success(countLabel(done, one, many));
    if (failed > 0) toast.error(countLabel(failed, t.welddrive.toasts.itemFailed, t.welddrive.toasts.itemsFailed));
  }, [t]);

  // A single file or folder asks first, so a selection does too.
  const askBulkDelete = useCallback(() => {
    if (selectedFiles.some(canChangeDriveFile) || selectedFolders.length > 0) setConfirmTrashSelection(true);
    else toast.error(t.welddrive.toasts.onlyDriveItemsDeleted);
  }, [selectedFiles, selectedFolders, t]);

  const handleBulkDelete = useCallback(() => {
    setConfirmTrashSelection(false);
    const driveFiles = selectedFiles.filter(canChangeDriveFile);
    void runForEach(
      [
        ...driveFiles.map(f => deleteMutation.mutateAsync(f.id)),
        ...selectedFolders.map(f => deleteFolderMutation.mutateAsync(f.id)),
      ],
      t.welddrive.toasts.itemMovedToTrash,
      t.welddrive.toasts.itemsMovedToTrash,
    );
    setDetailFile(open => (driveFiles.some(f => f.id === open?.id) ? null : open));
    // A file from another module (Social, Mail, …) is deleted there: say why
    // it stayed instead of leaving it behind without a word.
    const kept = selectedFiles.length - driveFiles.length;
    if (kept > 0) {
      toast.warning(countLabel(kept, t.welddrive.toasts.otherModuleItemKept, t.welddrive.toasts.otherModuleItemsKept));
    }
    clearSelection();
  }, [selectedFiles, selectedFolders, deleteMutation, deleteFolderMutation, runForEach, clearSelection, t]);

  // Stars what isn't starred yet; when everything is, takes the stars away.
  const handleBulkStar = useCallback(() => {
    const driveFiles = selectedFiles.filter(f => f.source === 'drive');
    const unstarred = driveFiles.filter(f => !f.isStarred);
    const toasts = t.welddrive.toasts;
    if (unstarred.length > 0) {
      void runForEach(unstarred.map(f => starMutation.mutateAsync(f.id)), toasts.fileStarred, toasts.filesStarred);
    } else {
      void runForEach(driveFiles.map(f => starMutation.mutateAsync(f.id)), toasts.fileUnstarred, toasts.filesUnstarred);
    }
  }, [selectedFiles, starMutation, runForEach, t]);

  const handleBulkRestore = useCallback(() => {
    void runForEach(
      [
        ...selectedFiles.map(f => restoreFileMutation.mutateAsync(f.id)),
        ...selectedFolders.map(f => restoreFolderMutation.mutateAsync(f.id)),
      ],
      t.welddrive.toasts.itemRestored,
      t.welddrive.toasts.itemsRestored,
    );
    clearSelection();
  }, [selectedFiles, selectedFolders, restoreFileMutation, restoreFolderMutation, runForEach, clearSelection, t]);

  const handleBulkDeletePermanently = useCallback(() => {
    void runForEach(
      [
        ...selectedFiles.map(f => permanentDeleteFileMutation.mutateAsync(f.id)),
        ...selectedFolders.map(f => permanentDeleteFolderMutation.mutateAsync(f.id)),
      ],
      t.welddrive.toasts.itemPermanentlyDeleted,
      t.welddrive.toasts.itemsPermanentlyDeleted,
    );
    clearSelection();
    setConfirmPurgeSelection(false);
  }, [selectedFiles, selectedFolders, permanentDeleteFileMutation, permanentDeleteFolderMutation, runForEach, clearSelection, t]);

  // The preview steps through the files of the open list that have a preview
  const previewFiles = useMemo(
    () => items.flatMap(i => (i._file && opensInPreview(i._file) ? [i._file] : [])),
    [items],
  );
  const { previous: previousFile, next: nextFile } = neighbours(previewFiles, previewFile);

  // The grid is the same list with cards for rows, so both have one toolbar,
  // search, filters and empty states.
  const hasFolderItems = items.some(i => i.kind === 'folder');
  const gridSection = (title: string, cards: React.ReactNode) => (
    <div
      role="presentation"
      className="px-4 pt-4 last:pb-4"
      onClick={(e) => {
        const target = e.target as Element;
        if (e.currentTarget.contains(target) && !target.closest('[role="button"]')) clearSelection();
      }}
    >
      {title && <p className="text-xs font-medium text-muted-foreground mb-3">{title}</p>}
      <div className={DRIVE_GRID_CLASS}>{cards}</div>
    </div>
  );
  const gridGroups: GroupConfig<DriveItem>[] = [
    {
      id: 'folders',
      label: '',
      sortOrder: 0,
      filter: i => i.kind === 'folder',
      renderItems: cards => gridSection(t.welddrive.page.gridSections.folders, cards),
    },
    {
      id: 'files',
      label: '',
      sortOrder: 1,
      filter: i => i.kind === 'file',
      renderItems: cards => gridSection(hasFolderItems ? t.welddrive.page.gridSections.files : '', cards),
    },
  ];
  const clearOnBackdrop = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) clearSelection();
  };

  const dropFolderId = dragOverFolderId ?? currentFolderId;
  const dropDestination = allFolders.find(f => f.id === dropFolderId)?.name
    ?? (dropFolderId ? t.welddrive.page.dragAndDrop.currentFolder : t.welddrive.page.dragAndDrop.myDrive);

  let content: React.ReactNode;
  if (failedQueries.length > 0) {
    content = (
      <div className="p-4">
        <ErrorState onRetry={() => failedQueries.forEach(q => void q.refetch())} />
      </div>
    );
  } else if (isLoading && viewMode === 'grid') {
    content = <DriveGridSkeleton />;
  } else {
    content = (
      <EntityList<DriveItem>
        items={items}
        isLoading={isLoading}
        error={null}
        {...(viewMode === 'grid' ? { groups: gridGroups, renderRow: renderCard } : { headerColumns, renderRow })}
        filters={filterConfigs}
        maxFilters={5}
        activeFilters={activeFilters}
        onFiltersChange={setActiveFilters}
        searchPlaceholder={t.welddrive.page.searchPlaceholder}
        searchFields={['name']}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        sortState={sortState}
        onSort={handleSort}
        topBarClassName="pt-2 pb-2"
        leftActionButtons={
          <DriveViewControls
            inFolder={!!currentFolderId}
            folder={currentFolder}
            ancestors={folderAncestors(currentFolder, allFolders)}
            onOpenFolder={handleFolderOpen}
            onBack={handleNavigateUp}
            viewMode={viewMode}
            onViewModeChange={chooseViewMode}
          />
        }
        actionButtons={actionButtons}
        emptyState={getDriveEmptyState(t, sidebarView, handleUploadClick, { inFolder: !!currentFolderId, canAdd: canAddHere })}
        noResultsState={noResultsState}
      />
    );
  }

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
      className={cn(
        'flex-1 flex flex-col min-w-0 h-full relative',
        // Wide screens have the room to keep the list next to the Details panel instead of under it.
        detailFile && 'xl:pr-[500px]',
      )}
      onClick={clearOnBackdrop}
      onDragEnter={handlePageDragEnter}
      onDragLeave={handlePageDragLeave}
      onDragOver={handlePageDragOver}
      onDrop={handlePageDrop}
    >
      {/* Custom drag ghost */}
      <DriveDragGhost ghost={dragGhost} />

      {/* Drag overlay */}
      <DriveDropOverlay visible={isDraggingOver} destination={dropDestination} />
      <div
        role="presentation"
        className={cn(
          '@container flex min-h-0 flex-1 flex-col',
          // Room to scroll the last rows out from under the selection bar
          selectedIds.size > 0 && '[&>div]:pb-20',
        )}
        onClick={clearOnBackdrop}
      >
        {content}
      </div>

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
        onDescriptionChange={currentDetailFile && canChangeDriveFile(currentDetailFile) ? handleDescriptionChange : undefined}
      />

      {/* Modals */}
      <FilePreviewModal
        file={currentPreviewFile}
        open={!!previewFile}
        onClose={handleClosePreview}
        readOnly={isTrashView}
        onPrevious={previousFile && (() => setPreviewFile(previousFile))}
        onNext={nextFile && (() => setPreviewFile(nextFile))}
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
              handleClosePreview();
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
        open={confirmTrashSelection}
        onOpenChange={setConfirmTrashSelection}
        title={t.welddrive.confirmDialog.moveToTrash.title}
        description={countLabel(
          selectedFiles.filter(canChangeDriveFile).length + selectedFolders.length,
          t.welddrive.confirmDialog.moveToTrash.descriptionOne,
          t.welddrive.confirmDialog.moveToTrash.descriptionMany,
        )}
        confirmLabel={t.welddrive.confirmDialog.moveToTrash.confirmLabel}
        variant="destructive"
        onConfirm={handleBulkDelete}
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
        open={confirmEmptyTrash}
        onOpenChange={setConfirmEmptyTrash}
        title={t.welddrive.page.emptyTrash}
        description={t.welddrive.page.trash.confirmEmptyTitle}
        confirmLabel={t.welddrive.page.emptyTrash}
        variant="destructive"
        loading={emptyTrashMutation.isPending}
        onConfirm={() => emptyTrashMutation.mutate(undefined, {
          onSuccess: () => {
            clearSelection();
            setConfirmEmptyTrash(false);
            toast.success(t.welddrive.toasts.trashEmptied);
          },
          onError: () => toast.error(t.welddrive.toasts.failedToEmptyTrash),
        })}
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
        parentId={newFolderParentId(currentFolderId, currentFolder)}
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
        actions={rowMenuActions}
        onDownload={handleBulkDownload}
        onStar={handleBulkStar}
        onDelete={askBulkDelete}
        onRestore={handleBulkRestore}
        onDeletePermanently={() => setConfirmPurgeSelection(true)}
        onClear={clearSelection}
      />
    </div>
  );
}

/** A second click within this time makes a double-click. */
const DOUBLE_CLICK_MS = 500;

/**
 * False for the length of a double-click after the selection bar appeared. The
 * bar comes up over the rows at the bottom of the list on the first click of a
 * double-click on one of them, and the second click then hit one of its buttons.
 */
function useTakesClicks(shown: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setReady(true), DOUBLE_CLICK_MS);
    return () => {
      clearTimeout(timer);
      setReady(false);
    };
  }, [shown]);
  return ready;
}

// Floating action bar shown while one or more items are selected
function DriveSelectionBar({
  selectedCount,
  selectedFiles,
  selectedFolders,
  isTrashView,
  previewOpen,
  detailPanelOpen,
  actions,
  onDownload,
  onStar,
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
  /** What the item's own menu does, for one selected file or folder. */
  actions: DriveRowMenuActions;
  onDownload: () => void;
  onStar: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onDeletePermanently: () => void;
  onClear: () => void;
}>) {
  const { t } = useI18n();
  const shown = selectedCount > 0 && !previewOpen;
  const takesClicks = useTakesClicks(shown);
  if (!shown) return null;

  return (
    <div
      className={cn(
        // A container, so the buttons drop their labels when the bar is short of room.
        '@container pointer-events-none absolute bottom-6 left-0 z-40 flex justify-center px-2',
        // Below xl the Details panel lies over the list and leaves no room for the bar.
        detailPanelOpen && 'max-xl:hidden',
      )}
      style={{ right: detailPanelOpen ? DETAIL_PANEL_WIDTH : 0 }}
    >
      <div
        className={cn(
          'flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-border bg-background px-2 py-1.5 shadow-lg [&>*]:shrink-0',
          'animate-in slide-in-from-bottom-4 fade-in duration-200',
          takesClicks && 'pointer-events-auto',
        )}
      >
        <span className="text-sm font-medium text-foreground px-2 tabular-nums whitespace-nowrap">
          <span aria-hidden="true" className="@min-[480px]:hidden">{selectedCount}</span>
          <span className="@max-[480px]:sr-only">
            {t.welddrive.page.selection.selected.replace('{count}', String(selectedCount))}
          </span>
        </span>
        <div className="w-px h-5 bg-border mx-1" />
        {isTrashView ? (
          <>
            <SelectionBarButton icon={RotateCcw} label={t.welddrive.page.actions.restore} onClick={onRestore} />
            <SelectionBarButton icon={Trash2} label={t.welddrive.page.actions.deletePermanently} danger onClick={onDeletePermanently} />
          </>
        ) : (
          <DriveSelectionFileActions
            selectedFiles={selectedFiles}
            selectedFolders={selectedFolders}
            actions={actions}
            onDownload={onDownload}
            onStar={onStar}
            onDelete={onDelete}
          />
        )}
        <div className="w-px h-5 bg-border mx-1" />
        <Button variant="ghost" size="sm" className="h-8 w-8 px-0 text-muted-foreground" onClick={onClear} aria-label={t.welddrive.page.clearSelection}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

/** One button of the selection bar. Short of room it shows its icon only; the label then names it for tooltips and screen readers. */
function SelectionBarButton({ icon: Icon, label, danger, onClick }: Readonly<{
  icon: LucideIcon;
  label: string;
  danger?: boolean;
  onClick: () => void;
}>) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(
        'h-8 w-8 px-0 text-muted-foreground @min-[980px]:w-auto @min-[980px]:px-2.5',
        danger && 'hover:text-destructive hover:bg-destructive/10',
      )}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <Icon className="h-4 w-4 @min-[980px]:mr-0.5" />
      <span className="@max-[980px]:hidden">{label}</span>
    </Button>
  );
}

// The selection bar's actions outside the trash
function DriveSelectionFileActions({
  selectedFiles,
  selectedFolders,
  actions,
  onDownload,
  onStar,
  onDelete,
}: Readonly<{
  selectedFiles: UnifiedFile[];
  selectedFolders: DriveFolder[];
  actions: DriveRowMenuActions;
  onDownload: () => void;
  onStar: () => void;
  onDelete: () => void;
}>) {
  const { t } = useI18n();
  const labels = t.welddrive.page.selection;
  const onlyOne = selectedFiles.length + selectedFolders.length === 1;
  const file = onlyOne ? selectedFiles[0] : undefined;
  const folder = onlyOne ? selectedFolders[0] : undefined;
  const driveFiles = selectedFiles.filter(f => f.source === 'drive');
  // What a viewer selected, or a file of another module, can't be renamed or
  // moved from here; the bar only offers what the item's own menu does.
  const canChangeAll = driveFiles.every(canChangeDriveFile) && selectedFolders.every(canChangeDriveFolder);
  const canDelete = canChangeAll && driveFiles.length + selectedFolders.length > 0;
  const canChangeOne = canDelete && onlyOne;
  const allStarred = driveFiles.length > 0 && driveFiles.every(f => f.isStarred);
  /** One action for the selected file or folder, whichever it is. */
  const forOne = (onFile: (file: UnifiedFile) => void, onFolder: (folder: DriveFolder) => void) => () => {
    if (file) onFile(file);
    else if (folder) onFolder(folder);
  };
  return (
    <>
      {canChangeOne && (
        <SelectionBarButton icon={Pencil} label={labels.rename} onClick={forOne(actions.onRename, actions.onRenameFolder)} />
      )}
      {file && <SelectionBarButton icon={Info} label={labels.details} onClick={() => actions.onDetails(file)} />}
      {onlyOne && <SelectionBarButton icon={UserPlus} label={labels.share} onClick={forOne(actions.onShare, actions.onShareFolder)} />}
      {selectedFiles.length > 0 && selectedFolders.length === 0 && (
        <SelectionBarButton icon={Download} label={labels.download} onClick={onDownload} />
      )}
      {driveFiles.length > 0 && selectedFolders.length === 0 && (
        <SelectionBarButton
          icon={Star}
          label={allStarred ? t.welddrive.page.actions.removeFromStarred : labels.star}
          onClick={onStar}
        />
      )}
      {canChangeOne && (
        <SelectionBarButton icon={FolderInput} label={labels.move} onClick={forOne(actions.onMoveToFolder, actions.onMoveFolder)} />
      )}
      {canDelete && <SelectionBarButton icon={Trash2} label={labels.delete} danger onClick={onDelete} />}
    </>
  );
}
