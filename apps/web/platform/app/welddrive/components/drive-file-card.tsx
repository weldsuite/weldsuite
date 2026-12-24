import {
  Image,
  FileVideo,
  FileAudio,
  FileText,
  FileSpreadsheet,
  FileCode,
  FileArchive,
  File,
  Mic,
  PenTool,
  Presentation,
  Star,
  MoreVertical,
  ExternalLink,
  Download,
  Pencil,
  FolderInput,
  Link,
  Trash2,
  Info,
  UserPlus,
  Lock,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { UnifiedFile } from '@/lib/api/domains/welddrive';
import { useI18n } from '@/lib/i18n/provider';
import { getTranslations } from '@/lib/i18n';
import { getLocale } from '@weldsuite/i18n';
import type { SignedObjectUrls } from '@weldsuite/core-api-client/schemas/storage';
import { WELDSHEET_MIME_TYPE, sheetFileLocaleSchema } from '@weldsuite/app-api-client/schemas/sheets';
import { WELDBOARD_MIME_TYPE } from '@weldsuite/app-api-client/schemas/boards';
import { isImportable } from '@/app/weldsheets/files';
import { useOpenInWeldSheets } from '@/app/weldsheets/use-sheet-files';
import { canOpenInWeldDocs, useOpenInWeldDocs } from '@/app/welddocs/use-doc-files';
import { canOpenInWeldBoard, useOpenInWeldBoard } from '@/app/weldboard/use-board-open';
import { canOpenInWeldSlides, useOpenInWeldSlides } from '@/app/weldslides/use-slide-files';
import { SendFileForSignatureItem } from '@/app/weldsign/start/send-for-signature-item';
import { apiUrl } from '@/lib/api/public-env';
import { isPrivateStorageUrl } from '@/lib/storage/private-url';
import { copyText } from '@/lib/clipboard';
import { getAuthToken } from '@/lib/auth';
import { getIntlLocale } from '@/lib/i18n/date-locale';

function triggerAnchorDownload(href: string, filename: string, openInNewTab: boolean) {
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  if (openInNewTab) {
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
  }
  document.body.appendChild(a);
  a.click();
  a.remove();
}


/** Read a drive file's bytes through the authenticated /api/files/:id/content endpoint. */
export async function fetchDriveFileContent(id: string, signal?: AbortSignal): Promise<Response> {
  const token = await getAuthToken();
  return fetch(apiUrl(`/api/files/${id}/content`), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal,
  });
}

/** From here on the browser saves a download itself: a blob would hold the whole file in memory first. */
const DIRECT_DOWNLOAD_FROM_BYTES = 50 * 1024 * 1024;
/** Long enough to pause a download and go on with it. */
const DIRECT_DOWNLOAD_TTL_SECONDS = 24 * 60 * 60;

/**
 * A link that saves a private file under its name, without a session: the
 * browser downloads it by itself, and can pause it or go on after a lost
 * connection. Null when the file isn't in the private store.
 */
async function directDownloadUrl(url: string, name: string): Promise<string | null> {
  if (!isPrivateStorageUrl(url)) return null;
  const token = await getAuthToken();
  const res = await fetch(apiUrl('/api/storage/sign'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ files: [url], ttlSeconds: DIRECT_DOWNLOAD_TTL_SECONDS }),
  });
  if (!res.ok) return null;
  const { data } = (await res.json()) as { data: SignedObjectUrls };
  const signed = data[url];
  if (!signed) return null;
  const link = new URL(signed.url, globalThis.location.href);
  link.searchParams.set('download', '1');
  link.searchParams.set('name', name);
  return link.href;
}

/** An Excel or CSV file in WeldDrive, which WeldSheets can make a spreadsheet of. */
export function canOpenInWeldSheets(file: Pick<UnifiedFile, 'name' | 'source' | 'mimeType'>): boolean {
  return file.source === 'drive' && file.mimeType !== WELDSHEET_MIME_TYPE && isImportable(file.name);
}

/** The spreadsheet a WeldSheets drive file stands for (it opens at /weldsheets/<id>), or null. */
export function weldsheetIdOf(file: Partial<Pick<UnifiedFile, 'mimeType' | 'navigateTo'>>): string | null {
  if (file.mimeType !== WELDSHEET_MIME_TYPE) return null;
  return /^\/weldsheets\/([^/?#]+)/.exec(file.navigateTo ?? '')?.[1] ?? null;
}

/** The board a WeldBoard drive file stands for (it opens at /weldboard/<id> or on its project's whiteboard tab), or null. */
export function weldboardIdOf(file: Partial<Pick<UnifiedFile, 'mimeType' | 'navigateTo'>>): string | null {
  if (file.mimeType !== WELDBOARD_MIME_TYPE) return null;
  return /^\/(?:weldboard|weldflow\/project\/[^/]+\/whiteboard)\/([^/?#]+)/.exec(file.navigateTo ?? '')?.[1] ?? null;
}

/**
 * A WeldBoard board keeps its content in its room, not in the drive file: it
 * downloads as WeldBoard's own JSON (which imports back as a board).
 */
async function downloadBoard(boardId: string, name: string): Promise<void> {
  const t = getTranslations('welddrive');
  try {
    const token = await getAuthToken();
    const res = await fetch(apiUrl(`/api/boards/${boardId}/snapshot`), { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { data } = (await res.json()) as { data: { snapshot: unknown } };
    const blob = new Blob([JSON.stringify({ kind: 'weldboard', name, snapshot: data.snapshot })], { type: 'application/json' });
    const blobUrl = URL.createObjectURL(blob);
    triggerAnchorDownload(blobUrl, `${name}.weldboard.json`, false);
    URL.revokeObjectURL(blobUrl);
  } catch (err) {
    console.error('[downloadFile] board export failed', err);
    toast.error(t.toasts.failedToDownloadFile);
  }
}

/**
 * A WeldSheets spreadsheet keeps its content in its own store, not in the
 * drive file: it downloads as an .xlsx that sheets-api writes.
 */
async function downloadSpreadsheet(sheetId: string, name: string): Promise<void> {
  const t = getTranslations('welddrive');
  try {
    const token = await getAuthToken();
    const locale = sheetFileLocaleSchema.safeParse(getLocale()).data ?? 'en';
    const res = await fetch(apiUrl(`/api/sheets/${sheetId}/export?format=xlsx&locale=${locale}`), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blobUrl = URL.createObjectURL(await res.blob());
    triggerAnchorDownload(blobUrl, /\.xlsx$/i.test(name) ? name : `${name}.xlsx`, false);
    URL.revokeObjectURL(blobUrl);
  } catch (err) {
    console.error('[downloadFile] spreadsheet export failed', err);
    toast.error(t.toasts.failedToDownloadFile);
  }
}

/** A file in WeldDrive itself: a large one through a signed link, any other through its own route. */
async function downloadDriveFile(
  file: Pick<UnifiedFile, 'id' | 'name' | 'url'> & Partial<Pick<UnifiedFile, 'fileSize'>>,
): Promise<void> {
  const t = getTranslations('welddrive');
  try {
    const isLarge = (file.fileSize ?? 0) > DIRECT_DOWNLOAD_FROM_BYTES;
    const link = file.url && isLarge ? await directDownloadUrl(file.url, file.name) : null;
    if (link) {
      triggerAnchorDownload(link, file.name, false);
      return;
    }
    const token = await getAuthToken();
    const res = await fetch(apiUrl(`/api/files/${file.id}/content?download=1`), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (res.status === 404) {
      toast.error(t.toasts.noSavedContent);
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blobUrl = URL.createObjectURL(await res.blob());
    triggerAnchorDownload(blobUrl, file.name, false);
    URL.revokeObjectURL(blobUrl);
  } catch (err) {
    console.error('[downloadFile] drive download failed', err);
    toast.error(t.toasts.failedToDownloadFile);
  }
}

/**
 * Download a UnifiedFile. Drive-source files (rows in the `files` table —
 * including WeldFlow documents/sheets stored as .docx/.xlsx in R2) stream
 * through the authenticated /api/files/:id/content endpoint, which:
 *   • respects tenant auth + RBAC instead of exposing public R2 paths
 *   • sets Content-Disposition so the browser saves with the correct name
 *   • returns a clear 404 when the R2 object hasn't been written yet
 *     (a freshly-created doc that's never been edited+saved)
 *
 * A large one goes straight to disk through a signed link instead.
 *
 * Other sources (mail attachments, voip recordings, etc.) keep their direct
 * URLs because they live in different tables / buckets.
 */
export async function downloadFile(
  file: Pick<UnifiedFile, 'id' | 'name' | 'url' | 'source'> & Partial<Pick<UnifiedFile, 'mimeType' | 'navigateTo' | 'fileSize'>>,
): Promise<void> {
  const t = getTranslations('welddrive');
  const sheetId = weldsheetIdOf(file);
  if (sheetId) return downloadSpreadsheet(sheetId, file.name);
  const boardId = weldboardIdOf(file);
  if (boardId) return downloadBoard(boardId, file.name);
  if (file.source === 'drive') return downloadDriveFile(file);

  // Non-drive sources have a direct URL on the file row.
  if (!file.url) {
    toast.error(t.toasts.fileHasNoDownloadUrl);
    return;
  }
  try {
    // A private-bucket URL reads with the files cookie, so send credentials
    // to it; the public bucket domain must not get them (its CORS is `*`).
    const response = await fetch(file.url, isPrivateStorageUrl(file.url) ? { credentials: 'include' } : undefined);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    const blobUrl = URL.createObjectURL(blob);
    triggerAnchorDownload(blobUrl, file.name, false);
    URL.revokeObjectURL(blobUrl);
  } catch {
    triggerAnchorDownload(file.url, file.name, true);
  }
}

interface DriveFileCardProps {
  file: UnifiedFile;
  isSelected?: boolean;
  /** A click, or Enter / Space on the focused card. */
  onClick: (e: React.MouseEvent | React.KeyboardEvent) => void;
  onDoubleClick?: () => void;
  onToggleStar?: (file: UnifiedFile) => void;
  onRename?: (file: UnifiedFile) => void;
  onMoveToFolder?: (file: UnifiedFile) => void;
  onCopyLink?: (file: UnifiedFile) => void;
  onDelete?: (file: UnifiedFile) => void;
  onDetails?: (file: UnifiedFile) => void;
  onShare?: (file: UnifiedFile) => void;
}

const fileTypeIcons: Record<string, { icon: React.ComponentType<{ className?: string }>; color: string }> = {
  image: { icon: Image, color: 'text-red-500' },
  video: { icon: FileVideo, color: 'text-purple-500' },
  audio: { icon: FileAudio, color: 'text-yellow-500' },
  pdf: { icon: FileText, color: 'text-red-600' },
  document: { icon: FileText, color: 'text-blue-500' },
  'rich-document': { icon: FileText, color: 'text-blue-500' },
  spreadsheet: { icon: FileSpreadsheet, color: 'text-green-500' },
  presentation: { icon: Presentation, color: 'text-orange-500' },
  recording: { icon: Mic, color: 'text-amber-500' },
  whiteboard: { icon: PenTool, color: 'text-violet-500' },
  archive: { icon: FileArchive, color: 'text-gray-500' },
  code: { icon: FileCode, color: 'text-cyan-500' },
  file: { icon: File, color: 'text-gray-400' },
};

const sourceBadgeStyles: Record<string, string> = {
  drive: 'text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950',
  projects: 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950',
  documents: 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950',
  whiteboards: 'text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950',
  mail: 'text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950',
  voip: 'text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950',
  meetings: 'text-orange-600 dark:text-orange-400 bg-orange-50 dark:bg-orange-950',
  social: 'text-pink-600 dark:text-pink-400 bg-pink-50 dark:bg-pink-950',
};

const driveLabelClass = 'inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none';

function formatFileSize(bytes: number | null): string {
  if (bytes === null || bytes === undefined) return '';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${Number.parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString(getIntlLocale(getLocale()), { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * Enter or Space on a focused grid card acts as a click, as on a button. A key
 * pressed on a control inside the card (its ⋮ menu) is left to that control.
 */
export function onCardKeyDown(e: React.KeyboardEvent<HTMLElement>, activate: (e: React.KeyboardEvent) => void) {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  activate(e);
}

/** Marks an item only its owner and the people it is shared with can open. */
export function DriveRestrictedIcon() {
  const { t } = useI18n();
  return (
    <span title={t.welddrive.share.restrictedBadge} className="shrink-0 inline-flex">
      <Lock className="h-3 w-3 text-muted-foreground" aria-label={t.welddrive.share.restrictedBadge} />
    </span>
  );
}

export function DriveFileCard({ file, isSelected, onClick, onDoubleClick, onToggleStar, onRename, onMoveToFolder, onCopyLink, onDelete, onDetails, onShare }: Readonly<DriveFileCardProps>) {
  const { t } = useI18n();
  const typeConfig = fileTypeIcons[file.fileType] || fileTypeIcons.file;
  const Icon = typeConfig.icon;
  const isImage = file.fileType === 'image' && (file.thumbnailUrl || file.url);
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
    // A div acting as a button, not a <button>: the ⋮ menu inside it is a button of its own.
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={(e) => onCardKeyDown(e, onClick)}
      className={cn(
        "group relative flex flex-col rounded-xl border bg-card text-card-foreground transition-colors text-left w-[241px] h-[241px] overflow-hidden cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        isSelected
          ? 'border-primary bg-primary/5 dark:bg-primary/10'
          : 'border-border/60 hover:border-border',
      )}
    >
      {/* Thumbnail / Preview area */}
      <div className="relative flex-1 min-h-0 bg-card flex items-center justify-center p-2 overflow-hidden">
        {isImage ? (
          <img
            src={file.url || file.thumbnailUrl!}
            alt={file.name}
            className="w-full h-full object-cover object-top rounded-[6px]"
          />
        ) : (
          <Icon className={cn('h-10 w-10 opacity-30', typeConfig.color)} />
        )}
        {file.isStarred && (
          <div className="absolute top-2.5 right-2.5">
            <Star className="h-3.5 w-3.5 fill-yellow-400 text-yellow-400" />
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center gap-1.5 px-3 pt-1 pb-3">
        <Icon className={cn('h-3.5 w-3.5 shrink-0', typeConfig.color)} />
        <span className="text-[13px] font-medium text-foreground truncate min-w-0" title={file.name}>{file.name}</span>
        {file.effectiveAccess === 'restricted' && <DriveRestrictedIcon />}
        <div className="shrink-0 ml-auto opacity-0 group-hover:opacity-100 transition-opacity">
          <DropdownMenu>
            <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
              <button type="button" className="p-0.5 rounded-md hover:bg-muted cursor-pointer" aria-label={t.common.actions.openMenu}>
                <MoreVertical className="h-4 w-4 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52" sideOffset={4} onClick={(e) => e.stopPropagation()}>
              {file.url && (
                <DropdownMenuItem asChild>
                  <a href={file.url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-4 w-4 mr-0.5" />
                    {t.welddrive.page.actions.openInNewTab}
                  </a>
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
                  <PenTool className="h-4 w-4 mr-0.5" />
                  {t.welddrive.page.actions.openInWeldBoard}
                </DropdownMenuItem>
              )}
              {openInSlides && canOpenInWeldSlides(file) && (
                <DropdownMenuItem onClick={() => void openInSlides(file)}>
                  <Presentation className="h-4 w-4 mr-0.5" />
                  {t.welddrive.page.actions.openInWeldSlides}
                </DropdownMenuItem>
              )}
              {(file.source === 'drive' || file.url) && (
                <DropdownMenuItem onClick={() => downloadFile(file)}>
                  <Download className="h-4 w-4 mr-0.5" />
                  {t.welddrive.page.actions.download}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => onDetails?.(file)}>
                <Info className="h-4 w-4 mr-0.5" />
                {t.welddrive.page.actions.details}
              </DropdownMenuItem>
              {onShare && (
                <DropdownMenuItem onClick={() => onShare(file)}>
                  <UserPlus className="h-4 w-4 mr-0.5" />
                  {t.welddrive.page.actions.share}
                </DropdownMenuItem>
              )}
              <SendFileForSignatureItem file={file} iconClassName="h-4 w-4 mr-0.5" />
              <DropdownMenuSeparator />
              {isDriveFile && (
                <DropdownMenuItem onClick={() => onToggleStar?.(file)}>
                  <Star className={cn("h-4 w-4 mr-0.5", file.isStarred && "fill-yellow-400 text-yellow-400")} />
                  {file.isStarred ? t.welddrive.page.actions.removeFromStarred : t.welddrive.page.actions.addToStarred}
                </DropdownMenuItem>
              )}
              {canChange && (
                <DropdownMenuItem onClick={() => onRename?.(file)}>
                  <Pencil className="h-4 w-4 mr-0.5" />
                  {t.welddrive.page.actions.rename}
                </DropdownMenuItem>
              )}
              {canChange && (
                <DropdownMenuItem onClick={() => onMoveToFolder?.(file)}>
                  <FolderInput className="h-4 w-4 mr-0.5" />
                  {t.welddrive.page.actions.moveToFolder}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => {
                if (onCopyLink) {
                  onCopyLink(file);
                } else if (file.url) {
                  copyText(file.url);
                }
              }}>
                <Link className="h-4 w-4 mr-0.5" />
                {t.welddrive.page.actions.copyLink}
              </DropdownMenuItem>
              {canChange && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="text-red-600 focus:text-red-600 focus:bg-red-50 dark:focus:bg-red-950"
                    onClick={() => onDelete?.(file)}
                  >
                    <Trash2 className="h-4 w-4 mr-0.5 text-red-600" />
                    {t.welddrive.page.actions.moveToTrash}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  );
}

// Re-export for use in list view
export { fileTypeIcons, sourceBadgeStyles, driveLabelClass, formatFileSize, formatDate };
