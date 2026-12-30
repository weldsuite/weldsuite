import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { mailApi } from './api-client';
import { appendQuotedOriginal, quoteSender } from './reply-quote';
import { changedReplyRecipients } from './reply-recipients';
import { applySignature, quoteWithSignature, signaturePositionIn, type MailSignature } from './signature';
import { useFollowUpAfterSend } from './use-follow-up-after-send';
import { useNotifySendError } from './use-notify-send-error';

type EmailMessage = Parameters<typeof changedReplyRecipients>[0];
type SentAttachments = Parameters<typeof mailApi.messages.reply>[2]['attachments'];

export interface OutgoingReply {
  editorHtml: string;
  target: EmailMessage;
  recipients: string[];
  all: boolean;
  /** Resolves to null when the files could not be sent along; the reply then stays unsent. */
  uploadFiles: (text: string, html: string) => Promise<NonNullable<SentAttachments> | null>;
  followUp: number | null;
  /** Part of the sending: no second send can start before it is done. */
  onSent?: () => Promise<void>;
}

/** Sends a reply from a conversation: what is in the reply box, or a draft answer as it is. */
export function useSendReply({
  accountId,
  accountEmail,
  fromAddress,
  signatures,
  setIsSending,
  onSent,
}: {
  accountId: string;
  accountEmail: string | undefined;
  fromAddress: string | undefined;
  signatures: MailSignature[];
  setIsSending: (sending: boolean) => void;
  /** Shows what was sent in the thread right away. */
  onSent: (text: string, recipients: string[], html: string) => void;
}) {
  const { t } = useI18n();
  const notifySendError = useNotifySendError();
  const followUpAfterSend = useFollowUpAfterSend();

  /** Resolves to whether it is out. */
  const sendReply = async (reply: OutgoingReply): Promise<boolean> => {
    const { editorHtml, target, recipients, all } = reply;
    // The text part keeps line breaks (between the reply and its signature too).
    // Both parts carry the quoted original, like any other mail client's reply;
    // the signature goes under the quote when it is set up to.
    const { body: textContent, htmlBody: htmlContent } = quoteWithSignature(
      editorHtml,
      signaturePositionIn(editorHtml, signatures),
      (bodies) =>
        appendQuotedOriginal(
          bodies,
          {
            sender: quoteSender(target.from, target.fromEmail),
            sentAt: target.date,
            html: target.bodyHtml ?? target.htmlBody,
            text: target.bodyText ?? target.textBody,
          },
          t.mail.messageDetail.quotedReplyHeader,
          navigator.language,
        ),
    );
    setIsSending(true);
    try {
      const attachments = await reply.uploadFiles(textContent, htmlContent);
      if (attachments === null) return false;
      // Reply to the message the user picked: the server derives the threading
      // headers from it, and the recipients too unless the user changed them.
      const result = await mailApi.messages.reply(accountId, target.id, {
        body: textContent,
        htmlBody: htmlContent,
        replyAll: all,
        ...changedReplyRecipients(target, recipients, { all, selfEmail: accountEmail }),
        fromAddress,
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      if (!result.success) {
        notifySendError(result, t.mail.messageDetail.failedToSendReply);
        return false;
      }
      toast.success(t.mail.messageDetail.replySent);
      void followUpAfterSend(result.data?.messageId, reply.followUp);
      onSent(textContent, recipients, htmlContent);
      await reply.onSent?.();
      return true;
    } catch {
      toast.error(t.mail.messageDetail.failedToSendReply);
      return false;
    } finally {
      setIsSending(false);
    }
  };

  /** Sends a draft answer as it is, with the signature the reply box would have put in. */
  const sendDraft = (
    html: string,
    signature: MailSignature | null,
    target: EmailMessage,
    recipients: string[],
  ): Promise<boolean> => {
    const editor = document.createElement('div');
    editor.innerHTML = html;
    applySignature(editor, signature);
    return sendReply({
      editorHtml: editor.innerHTML,
      target,
      recipients,
      all: false,
      uploadFiles: () => Promise.resolve([]),
      followUp: null,
    });
  };

  return { sendReply, sendDraft };
}
