import { Forward, Paperclip, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { useMailAttachments } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';
import { isAttachmentForwardable } from '../lib/attachment-scan';
import type { ForwardedOriginal } from '../lib/forwarded-original';

/** What a forward takes along of the original: the message itself, and its files, which can be removed. */
export function ForwardedOriginalNote({
  forward,
  onExcludeAttachment,
  showOriginalNote = false,
}: Readonly<{
  forward: ForwardedOriginal;
  onExcludeAttachment: (attachmentId: string) => void;
  /** Say that the original goes along, where it is not in view (a compose window). */
  showOriginalNote?: boolean;
}>) {
  const { t } = useI18n();
  const { data } = useMailAttachments(forward.messageId, !forward.asAttachment);

  if (forward.asAttachment) {
    return (
      <div className="flex items-center gap-1.5 px-4 pt-2 pb-2 text-xs text-muted-foreground">
        <Paperclip className="h-3 w-3 flex-shrink-0" />
        <span className="truncate">{t.mail.messageDetail.forwardedAsAttachmentNote}</span>
      </div>
    );
  }

  const files = (data?.data ?? []).filter(
    (att) => !att.isInline && isAttachmentForwardable(att) && !forward.excludedAttachmentIds.includes(att.id),
  );
  return (
    <>
      {showOriginalNote && (
        <div className="flex items-center gap-1.5 px-4 pt-2 pb-2 text-xs text-muted-foreground">
          <Forward className="h-3 w-3 flex-shrink-0" />
          <span>{t.mail.messageDetail.forwardedOriginalNote}</span>
        </div>
      )}
      {files.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pb-2">
          {files.map((att) => (
            <div
              key={att.id}
              className="flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-xs max-w-[180px]"
            >
              <Paperclip className="h-3 w-3 flex-shrink-0 text-muted-foreground" />
              <span className="truncate">{att.fileName}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-4 w-4 p-0 hover:bg-muted-foreground/20"
                onClick={() => onExcludeAttachment(att.id)}
                title={t.mail.messageDetail.removeAttachment}
                aria-label={t.mail.messageDetail.removeAttachment}
              >
                <X className="h-3 w-3" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
