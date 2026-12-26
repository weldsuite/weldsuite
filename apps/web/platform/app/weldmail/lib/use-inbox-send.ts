import { useCallback } from 'react';
import { toast } from 'sonner';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { mailApi } from './api-client';
import {
  MAX_EMAIL_SIZE_BYTES,
  emailSizeExceedsLimit,
  mailUploadFailureText,
  uploadMailAttachments,
  type MailAttachmentRef,
} from './upload-attachments';
import { useNotifySendError } from './use-notify-send-error';

export interface InboxMail {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  /** Plain text; the HTML is made from it. */
  body: string;
  files: File[];
  /** When it goes out; null sends it now. */
  scheduledFor: Date | null;
}

/**
 * Sends or schedules a mail written in the plain-text composers of
 * `/weldmail/inbox`. Resolves to true once the server has it; otherwise the
 * reason was shown and the caller keeps the form, so nothing written is lost.
 */
export function useInboxSend(accountId: string) {
  const { t } = useI18n();
  const { getClient } = useAppApiClient();
  const notifySendError = useNotifySendError();

  return useCallback(
    async (mail: InboxMail, texts: { sent: string; failed: string }): Promise<boolean> => {
      const { files, scheduledFor, ...fields } = mail;
      const htmlBody = mail.body.replaceAll('\n', '<br>');
      const failed = scheduledFor ? t.mail.floatingCompose.failedToScheduleEmail : texts.failed;

      if (emailSizeExceedsLimit(mail.body, htmlBody, files)) {
        const limit = String(MAX_EMAIL_SIZE_BYTES / (1024 * 1024));
        toast.error(t.mail.floatingCompose.emailSizeExceeded.replace('{mb}', limit));
        return false;
      }

      let attachments: MailAttachmentRef[] | undefined;
      if (files.length > 0) {
        try {
          attachments = await uploadMailAttachments(await getClient(), accountId, files);
        } catch (error) {
          toast.error(mailUploadFailureText(error, t.mail.floatingCompose.failedToUpload));
          return false;
        }
      }

      try {
        const data = { ...fields, htmlBody, attachments };
        const result = scheduledFor
          ? await mailApi.scheduled.schedule({ ...data, accountId, scheduledFor })
          : await mailApi.messages.send(accountId, data);
        if (!result.success) {
          notifySendError(result, failed);
          return false;
        }
      } catch {
        toast.error(failed);
        return false;
      }

      toast.success(
        scheduledFor
          ? t.mail.inboxPage.emailScheduled.replace('{date}', formatLocalized(scheduledFor, 'PPp'))
          : texts.sent,
      );
      return true;
    },
    [accountId, getClient, notifySendError, t],
  );
}
