import { AlertTriangle, Download, ShieldAlert } from 'lucide-react';
import type { MailAttachmentScanStatus } from '@weldsuite/app-api-client/schemas/mail-attachments';
import { Button } from '@weldsuite/ui/components/button';
import {
  attachmentApp,
  attachmentIcon,
  attachmentIconColor,
  fileExtension,
} from '@/app/weldmail/lib/attachment-icon';
import { getAppIcon } from '@/lib/apps/app-registry';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { attachmentScanState } from '../lib/attachment-scan';

export interface AttachmentChipData {
  id: string;
  fileName: string;
  size: number;
  contentType?: string | null;
  scanStatus?: MailAttachmentScanStatus | null;
  scanSignature?: string | null;
}

export function formatAttachmentSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1048576) return `${Math.round(size / 1024)} KB`;
  return `${(size / 1048576).toFixed(1)} MB`;
}

/** The card every state shares: a file tile, then the name over a second line. */
const CARD = 'inline-flex w-[240px] max-w-full items-center gap-2.5 rounded-[10px] border p-1.5 pr-2.5 text-left';

/**
 * The square at the start of the card: the mark of the WeldSuite app for the
 * file's kind (WeldSheets, WeldDocs), else an icon for its type.
 */
function FileTile({ att }: Readonly<{ att: AttachmentChipData }>) {
  const app = attachmentApp(att.fileName);
  const appIcon = app ? getAppIcon(app) : undefined;
  const TypeIcon = attachmentIcon(att.fileName, att.contentType);
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
      {appIcon ? (
        <img src={appIcon} alt="" className="size-[14px]" draggable={false} />
      ) : (
        <TypeIcon className={cn('size-4', attachmentIconColor(TypeIcon))} aria-hidden />
      )}
    </span>
  );
}

/** "PDF · 94 KB", or only the size when the name has no extension. */
function fileMeta(att: AttachmentChipData): string {
  const extension = fileExtension(att.fileName).toUpperCase();
  const size = formatAttachmentSize(att.size);
  return extension ? `${extension} · ${size}` : size;
}

/**
 * One attachment card. A file the virus scan blocked (infected) or still holds
 * (pending) is not a button: it can't be clicked, and the server refuses it
 * anyway. A file the scanner could not read still downloads, with a warning.
 */
export function AttachmentChip({ att, onDownload }: Readonly<{
  att: AttachmentChipData;
  onDownload: (att: AttachmentChipData) => void;
}>) {
  const { t } = useI18n();
  const copy = t.mail.messageDetail;
  const state = attachmentScanState(att);

  if (state === 'infected') {
    const hint = copy.attachmentInfectedHint.replace('{signature}', att.scanSignature ?? '');
    return (
      <div
        title={`${att.fileName}: ${hint}`}
        className={cn(CARD, 'cursor-not-allowed border-destructive/40 bg-destructive/5 text-destructive')}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-destructive/10">
          <ShieldAlert className="size-4" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
          <span className="truncate text-[13px] font-medium line-through">{att.fileName}</span>
          <span className="truncate text-xs font-medium">
            {copy.attachmentInfected}
            {att.scanSignature ? ` · ${att.scanSignature}` : ''}
          </span>
        </span>
      </div>
    );
  }

  if (state === 'pending') {
    return (
      <div title={copy.attachmentScanningHint} className={cn(CARD, 'cursor-not-allowed border-border text-muted-foreground')}>
        <FileTile att={att} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
          <span className="truncate text-[13px] font-medium">{att.fileName}</span>
          <span className="truncate text-xs">{copy.attachmentScanning}</span>
        </span>
      </div>
    );
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => onDownload(att)}
      title={state === 'scan-failed' ? `${att.fileName}: ${copy.attachmentScanFailedHint}` : att.fileName}
      className={cn(CARD, 'h-auto justify-start pr-[14.25px] font-normal')}
    >
      <FileTile att={att} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 leading-tight">
        <span className="truncate text-[13px] font-medium">{att.fileName}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          <span className="truncate">{fileMeta(att)}</span>
          {state === 'scan-failed' && (
            <span className="inline-flex shrink-0 items-center gap-1 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="size-3" aria-hidden />
              {copy.attachmentScanFailed}
            </span>
          )}
        </span>
      </span>
      {/* As far from the right edge (15.25px with the border) as it is from the top and bottom. */}
      <span className="flex shrink-0 items-center text-muted-foreground">
        <Download className="size-4" aria-hidden />
      </span>
    </Button>
  );
}
