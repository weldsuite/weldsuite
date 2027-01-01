import { useState } from 'react';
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
  Lock,
} from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import type { UnifiedFile } from '@/lib/api/domains/welddrive';
import { useI18n } from '@/lib/i18n/provider';
import { baseLanguage } from '@/lib/i18n/locales';
import { getTranslations } from '@/lib/i18n';
import { getLocale } from '@weldsuite/i18n';
import type { SignedObjectUrls } from '@weldsuite/core-api-client/schemas/storage';
import { WELDSHEET_MIME_TYPE, sheetFileLocaleSchema } from '@weldsuite/app-api-client/schemas/sheets';
import { WELDBOARD_MIME_TYPE } from '@weldsuite/app-api-client/schemas/boards';
import { isImportable } from '@/app/weldsheets/files';
import { apiUrl } from '@/lib/api/public-env';
import { isPrivateStorageUrl } from '@/lib/storage/private-url';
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
    const locale = sheetFileLocaleSchema.safeParse(baseLanguage(getLocale())).data ?? 'en';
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
  /** A click or a tap. */
  onPress: (e: React.MouseEvent) => void;
  /** Space on the focused card. */
  onSelect: (e: React.KeyboardEvent) => void;
  /** A double-click. */
  onDoublePress: () => void;
  /** Enter on the focused card. */
  onOpen: () => void;
  /** Holding a finger on the card (`useTouchItems`). */
  touch?: React.DOMAttributes<HTMLElement>;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** The content of the card's ⋮ menu, the same one the list row has. */
  menu: React.ReactNode;
  /** A second line under the name: the size and date, or when a file in the trash is deleted for good. */
  note?: React.ReactNode;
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
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${Number.parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString(getIntlLocale(getLocale()), { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * On a focused grid card Space selects, as a click does, and Enter opens, as a
 * double-click does. A key pressed on a control inside the card (its ⋮ menu) is
 * left to that control.
 */
export function onCardKeyDown(
  e: React.KeyboardEvent<HTMLElement>,
  actions: { select: (e: React.KeyboardEvent) => void; open: () => void },
) {
  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault();
  if (e.key === 'Enter') actions.open();
  else actions.select(e);
}

/**
 * A row's or card's ⋮ button shows on hover, and also while it has the keyboard
 * focus, while its menu is open, and always on touch screens, which can't hover.
 */
export const HOVER_MENU_BUTTON_CLASS =
  'opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100';

/** The ⋮ button in a grid card's corner, with the item's menu. */
export function DriveCardMenu({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className={cn(
            'ml-auto shrink-0 cursor-pointer rounded-md p-1 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring',
            HOVER_MENU_BUTTON_CLASS,
          )}
          aria-label={t.common.actions.openMenu}
        >
          <MoreVertical className="h-4 w-4 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      {children}
    </DropdownMenu>
  );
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

export function DriveFileCard({ file, isSelected, onPress, onSelect, onDoublePress, onOpen, touch, onContextMenu, menu, note }: Readonly<DriveFileCardProps>) {
  const typeConfig = fileTypeIcons[file.fileType] || fileTypeIcons.file;
  const Icon = typeConfig.icon;
  // The address of a picture this browser can't show (a HEIC photo): the card falls back to the icon.
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const ownUrl = file.fileType === 'image' ? (file.url || file.thumbnailUrl) : null;
  const imageUrl = ownUrl === brokenUrl ? null : ownUrl;

  return (
    // A div acting as a button, not a <button>: the ⋮ menu inside it is a button of its own.
    <div
      role="button"
      tabIndex={0}
      aria-label={file.name}
      aria-pressed={!!isSelected}
      {...touch}
      onClick={(e) => {
        // Menu content is portaled but still bubbles through the React tree: ignore it.
        if (e.currentTarget.contains(e.target as Node)) onPress(e);
      }}
      onDoubleClick={(e) => {
        if (e.currentTarget.contains(e.target as Node)) onDoublePress();
      }}
      onContextMenu={onContextMenu}
      onKeyDown={(e) => onCardKeyDown(e, { select: onSelect, open: onOpen })}
      className={cn(
        "group relative flex flex-col rounded-xl border bg-card text-card-foreground transition-colors text-left w-full aspect-square overflow-hidden cursor-pointer select-none outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        isSelected
          ? 'border-primary bg-primary/5 dark:bg-primary/10'
          : 'border-border/60 hover:border-border',
      )}
    >
      {/* Thumbnail / Preview area */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center p-2 overflow-hidden">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt=""
            draggable={false}
            onError={() => setBrokenUrl(imageUrl)}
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
      <div className="flex items-center gap-1.5 pl-3 pr-2 pt-1 pb-2.5">
        <Icon className={cn('h-3.5 w-3.5 shrink-0', typeConfig.color)} />
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-foreground truncate" title={file.name}>{file.name}</p>
          {note && <p className="truncate leading-4">{note}</p>}
        </div>
        {file.effectiveAccess === 'restricted' && <DriveRestrictedIcon />}
        <DriveCardMenu>{menu}</DriveCardMenu>
      </div>
    </div>
  );
}

// Re-export for use in list view
export { fileTypeIcons, sourceBadgeStyles, driveLabelClass, formatFileSize, formatDate };
