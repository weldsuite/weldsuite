/**
 * The icon of an email attachment, by what kind of file it is: the extension
 * first, the MIME type when the name has none we know. PDFs and anything
 * unknown get the plain file icon.
 */
import {
  AudioLines,
  Braces,
  Database,
  File,
  FileArchive,
  FileCode,
  FileSpreadsheet,
  FileText,
  Presentation,
  createLucideIcon,
  type LucideIcon,
} from 'lucide-react';

/**
 * Lucide's image icon, filled: a solid frame with the sun and the hill cut out
 * in the colour of the tile it sits on (`bg-muted`). The hill runs past the
 * frame on both sides, so it cuts clean through the edge.
 */
export const FilledImageIcon = createLucideIcon('image-filled', [
  ['rect', { width: '18', height: '18', x: '3', y: '3', rx: '2', ry: '2', fill: 'currentColor', key: 'frame' }],
  ['circle', { cx: '9', cy: '9', r: '2', fill: 'var(--color-muted)', stroke: 'var(--color-muted)', key: 'sun' }],
  ['path', { d: 'm23 17-5.086-5.086a2 2 0 0 0-2.828 0L4 23', stroke: 'var(--color-muted)', key: 'hill' }],
]);

/** Lucide's square-play icon, filled: a solid square with the play mark cut out. */
export const FilledVideoIcon = createLucideIcon('square-play-filled', [
  ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '2', fill: 'currentColor', key: 'frame' }],
  [
    'path',
    {
      d: 'M9 9.003a1 1 0 0 1 1.517-.859l4.997 2.997a1 1 0 0 1 0 1.718l-4.997 2.997A1 1 0 0 1 9 14.996z',
      fill: 'var(--color-muted)',
      stroke: 'var(--color-muted)',
      key: 'play',
    },
  ],
]);

const ICON_BY_EXTENSION: Record<string, LucideIcon> = {
  pdf: File,
  doc: FileText, docx: FileText, odt: FileText, rtf: FileText, txt: FileText, md: FileText, pages: FileText,
  xls: FileSpreadsheet, xlsx: FileSpreadsheet, ods: FileSpreadsheet, csv: FileSpreadsheet, numbers: FileSpreadsheet,
  ppt: Presentation, pptx: Presentation, odp: Presentation, key: Presentation,
  png: FilledImageIcon, jpg: FilledImageIcon, jpeg: FilledImageIcon, gif: FilledImageIcon, webp: FilledImageIcon, svg: FilledImageIcon, heic: FilledImageIcon, bmp: FilledImageIcon, tif: FilledImageIcon, tiff: FilledImageIcon,
  mp4: FilledVideoIcon, mov: FilledVideoIcon, avi: FilledVideoIcon, webm: FilledVideoIcon, mkv: FilledVideoIcon, m4v: FilledVideoIcon,
  mp3: AudioLines, wav: AudioLines, m4a: AudioLines, ogg: AudioLines, flac: AudioLines, aac: AudioLines,
  zip: FileArchive, rar: FileArchive, '7z': FileArchive, gz: FileArchive, tar: FileArchive, tgz: FileArchive,
  json: Braces,
  xml: FileCode, html: FileCode, htm: FileCode, css: FileCode, js: FileCode, ts: FileCode, yaml: FileCode, yml: FileCode,
  sql: Database, db: Database, sqlite: Database, sqlite3: Database, mdb: Database, accdb: Database, parquet: Database, dat: Database, bin: Database,
};

/** The colour of the type icons that have one; the rest are grey. */
const ICON_COLOR_CLASS = new Map<LucideIcon, string>([
  [FilledImageIcon, 'text-[#ea4335]'],
  [FilledVideoIcon, 'text-[#ea4335]'],
  [AudioLines, 'text-[#3b82f6]'],
  [Braces, 'text-[#0d9488]'],
  [Database, 'text-[#f97316]'],
]);

/** The text colour class for a type icon from `attachmentIcon`. */
export function attachmentIconColor(icon: LucideIcon): string {
  return ICON_COLOR_CLASS.get(icon) ?? 'text-muted-foreground';
}

const ICON_BY_MIME_PREFIX: Array<[prefix: string, icon: LucideIcon]> = [
  ['image/', FilledImageIcon],
  ['video/', FilledVideoIcon],
  ['audio/', AudioLines],
  ['text/', FileText],
];

/** The file's extension in lower case, or '' when the name has none. */
export function fileExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/** The WeldSuite app whose own mark stands for a kind of file. */
export type AttachmentApp = 'weldsheets' | 'welddocs';

const APP_BY_EXTENSION: Record<string, AttachmentApp> = {
  xls: 'weldsheets', xlsx: 'weldsheets', ods: 'weldsheets', csv: 'weldsheets', numbers: 'weldsheets',
  doc: 'welddocs', docx: 'welddocs', odt: 'welddocs', rtf: 'welddocs', txt: 'welddocs', md: 'welddocs', pages: 'welddocs',
  pdf: 'welddocs',
};

/**
 * The app whose mark an attachment shows: WeldSheets for spreadsheets,
 * WeldDocs for documents and PDFs. Other files get a type icon.
 */
export function attachmentApp(fileName: string): AttachmentApp | undefined {
  return APP_BY_EXTENSION[fileExtension(fileName)];
}

export function attachmentIcon(fileName: string, contentType?: string | null): LucideIcon {
  const extension = fileExtension(fileName);
  const byExtension = ICON_BY_EXTENSION[extension];
  if (byExtension) return byExtension;
  const mime = contentType?.toLowerCase() ?? '';
  return ICON_BY_MIME_PREFIX.find(([prefix]) => mime.startsWith(prefix))?.[1] ?? File;
}
