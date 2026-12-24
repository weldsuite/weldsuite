import type { DriveFile, DriveFilesParams, UnifiedFile } from '@/lib/api/domains/welddrive';
import type { useI18n } from '@/lib/i18n/provider';
import { toPublicPath } from '@/lib/workspace-url-rewrite';

type DriveTranslations = ReturnType<typeof useI18n>['t'];

/** Drive files a module stores for one of its records (WeldFlow sheets and documents). */
const PROJECT_ENTITY_TYPES = new Set(['project', 'project_document']);

/**
 * Where a file comes from, for its Source badge: a WeldFlow sheet or document
 * kept in Drive counts as the project's, not as an upload to My Drive.
 */
export function driveSourceKey(file: Pick<UnifiedFile, 'source' | 'entityType'>): string {
  if (file.source === 'drive' && file.entityType && PROJECT_ENTITY_TYPES.has(file.entityType)) return 'projects';
  return file.source;
}

/** The Source badge text, the same in every view (My Drive, Uploads, Trash, …). */
export function driveSourceLabel(
  file: Pick<UnifiedFile, 'source' | 'sourceLabel' | 'entityType'>,
  t: DriveTranslations,
): string {
  const sources = t.welddrive.page.filters.sources;
  const key = driveSourceKey(file);
  if (key === 'drive') return sources.myDrive;
  return (sources as Record<string, string>)[key] ?? file.sourceLabel;
}

/** The most one uploaded file may be: the server's cap (`MAX_UPLOAD_BYTES`, `rust/modules/core-files/src/storage/upload.rs`). */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

/** A file someone uploaded to Drive itself, as opposed to one a module keeps for a record. */
export function isDriveUpload(file: Pick<UnifiedFile, 'source' | 'entityType'>): boolean {
  return file.source === 'drive' && !file.entityType;
}

/** Editor routes of the apps that keep their documents in Drive (WeldSheets, WeldDocs, WeldBoard, WeldSlides). */
const APP_DOCUMENT_ROUTES = ['/weldsheets/', '/welddocs/', '/weldboard/', '/weldslides/'];

/**
 * A file someone uploaded to Drive, for the Uploads view. Documents the apps
 * create (a WeldDocs document, a WeldSheets spreadsheet, a WeldBoard board)
 * are Drive rows too, but nobody uploaded them: they open in their editor.
 */
export function isUploadedFile(
  file: Pick<UnifiedFile, 'source' | 'entityType' | 'isWeldDoc' | 'navigateTo'>,
): boolean {
  if (!isDriveUpload(file)) return false;
  if (file.isWeldDoc) return false;
  return !APP_DOCUMENT_ROUTES.some((route) => file.navigateTo?.startsWith(route));
}

/**
 * The in-app link to an item, for "Copy link" and Share: it opens the file
 * where clicking it in the list does (its editor or module page, else the
 * WeldDrive preview), instead of handing out the raw storage URL.
 */
export function driveItemLink(
  file: Pick<UnifiedFile, 'id' | 'source' | 'isWeldDoc' | 'navigateTo' | 'url'>,
): string | null {
  // In-app links name the workspace (`/w/acme/…`), so a teammate in several opens the right one.
  const inApp = (path: string) => `${window.location.origin}${toPublicPath(path)}`;
  if (file.isWeldDoc) return inApp(`/documents/${encodeURIComponent(file.id)}`);
  // A drive file with a module route (a WeldFlow sheet) opens there, not in the preview.
  if (file.navigateTo) return inApp(file.navigateTo);
  if (file.source === 'drive') return inApp(`/welddrive?file=${encodeURIComponent(file.id)}`);
  return file.url;
}

/** A raw `files` row (trash, a shared link) in the shape the Drive views render. */
export function driveFileToUnified(f: DriveFile): UnifiedFile {
  const description = f.metadata?.description;
  return {
    id: f.id,
    name: f.fileName,
    fileType: f.fileType || 'file',
    mimeType: f.mimeType,
    fileSize: f.fileSize,
    url: f.url,
    thumbnailUrl: f.thumbnailUrl,
    source: 'drive',
    sourceLabel: '',
    navigateTo: null,
    folderId: f.folderId,
    isStarred: f.isStarred,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    uploadedById: f.uploadedById,
    deletedAt: f.deletedAt,
    isWeldDoc: f.metadata?.welddoc === true,
    entityType: f.entityType,
    description: typeof description === 'string' ? description : null,
  };
}

/** How many days back the Recent view lists files. */
const RECENT_DAYS = 30;

/**
 * Where the Recent view starts: local midnight, `RECENT_DAYS` days ago.
 * Rounded to the day on purpose: it goes into the query key, and a timestamp
 * to the millisecond made a new key, so a new request, on every render, and
 * the view never finished loading (TASK-1431).
 */
export function recentDateFrom(now: Date = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - RECENT_DAYS).toISOString();
}

/** The list params (`/api/drive/all`, `/api/files`) for a Drive view, newest first. */
export function driveListParams(
  view: string,
  filters: { type?: string; source?: string },
  now: Date = new Date(),
): DriveFilesParams {
  const params: DriveFilesParams = {
    sortBy: 'createdAt',
    sortOrder: 'desc',
  };
  if (filters.type) params.type = filters.type;
  if (filters.source && filters.source !== 'all') params.source = filters.source;
  if (view === 'recent') params.dateFrom = recentDateFrom(now);
  return params;
}

/** "report.final.pdf" → ["report.final", ".pdf"]; no extension (or a dotfile) → [name, ""]. */
export function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return [name, ''];
  return [name.slice(0, dot), name.slice(dot)];
}

const TEXT_EXTENSIONS = new Set([
  'txt', 'text', 'md', 'markdown', 'csv', 'tsv', 'log', 'json', 'xml', 'yaml', 'yml', 'ini', 'conf',
  'cfg', 'toml', 'env', 'sql', 'js', 'jsx', 'ts', 'tsx', 'css', 'scss', 'html', 'htm', 'sh', 'py',
  'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'cs', 'rb', 'php', 'swift',
]);

const TEXT_MIME_TYPES = /^application\/(json|xml|x-yaml|yaml|x-sh|javascript|x-javascript|sql|x-ndjson)\b/;

/** Plain-text files the preview can show as text (Drive files only: read through the content endpoint). */
export function isTextPreviewable(file: Pick<UnifiedFile, 'source' | 'mimeType' | 'name'>): boolean {
  if (file.source !== 'drive') return false;
  const mime = file.mimeType ?? '';
  if (mime.startsWith('text/') || TEXT_MIME_TYPES.test(mime)) return true;
  const ext = splitExtension(file.name)[1].slice(1).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

/** `fileType` to its key in the `welddrive.types` strings. */
const TYPE_LABEL_KEYS = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  pdf: 'pdf',
  document: 'document',
  'rich-document': 'richDocument',
  spreadsheet: 'spreadsheet',
  presentation: 'presentation',
  recording: 'recording',
  whiteboard: 'whiteboard',
  archive: 'archive',
  code: 'code',
} as const;

/**
 * "PDF", "Image", "Rich document": the kind of file in the person's language,
 * the same in every view. A generic `file` is named after its extension
 * ("TXT file") rather than reading "File".
 */
export function fileKindLabel(file: Pick<UnifiedFile, 'name' | 'fileType'>, t: DriveTranslations): string {
  const key = TYPE_LABEL_KEYS[file.fileType as keyof typeof TYPE_LABEL_KEYS];
  if (key) return t.welddrive.types[key];
  const ext = splitExtension(file.name)[1].slice(1);
  return ext
    ? t.welddrive.filePreview.unsupported.fileLabel.replace('{fileType}', ext.toUpperCase())
    : t.welddrive.common.file;
}

/** Spelled out in full: Tailwind only makes the classes it can read in the source. */
const FOLDER_COLOR_CLASSES: Record<string, string> = {
  gray: 'text-gray-500',
  red: 'text-red-500',
  orange: 'text-orange-500',
  amber: 'text-amber-500',
  yellow: 'text-yellow-500',
  green: 'text-green-500',
  teal: 'text-teal-500',
  blue: 'text-blue-500',
  indigo: 'text-indigo-500',
  violet: 'text-violet-500',
  purple: 'text-purple-500',
  pink: 'text-pink-500',
};

export function folderColorClass(color: string | null | undefined): string {
  return FOLDER_COLOR_CLASSES[color ?? 'blue'] ?? FOLDER_COLOR_CLASSES.blue;
}

/** Is a dialog or a menu open? Keys pressed then are meant for it, not for the page or preview under it. */
export function hasOpenOverlay(): boolean {
  return !!document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]',
  );
}
