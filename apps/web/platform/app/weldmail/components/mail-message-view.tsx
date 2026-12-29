/**
 * `MailMessageView` — one conversation, loaded and rendered with WeldMail's
 * own `MessageDetail`.
 *
 * It is the body of the `/weldmail/:accountId/:label/:messageId` page, lifted
 * out so other surfaces can show a mail the same way (the Emails tab of a CRM
 * company / person panel does). Pass `onClose` when the view is embedded:
 * closing, archiving or deleting then calls it instead of navigating to the
 * mailbox list.
 */

import { useEffect, useRef, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useMailMessage,
  useMailThread,
  useMailLabels,
  useMailDrafts,
  useMarkThreadAsRead,
  mailKeys,
} from '@/hooks/queries/use-mail-queries';
import { MessageDetail } from './message-detail';
import { getLabelDisplayName } from '../lib/label-config';
import type { Mail } from '@/lib/api/types/apps/mail.types';
import { MailMessageSkeleton } from '../skeletons';
import { useI18n } from '@/lib/i18n/provider';

type EmailMessage = Mail.Email;

function mapMessage(msg: Record<string, unknown>, labelSlug: string, noSubject: string, unknown: string): EmailMessage {
  const from = msg.from as { email?: string; name?: string } | string | null | undefined;
  const fromEmail = typeof from === 'object' && from !== null ? from.email : (from as string | undefined);
  const fromName =
    typeof from === 'object' && from !== null
      ? from.name
      : (msg.fromName as string | undefined);

  const mapAddresses = (arr: unknown): string[] =>
    Array.isArray(arr)
      ? arr.map((t: unknown) =>
          typeof t === 'object' && t !== null ? (t as { email?: string }).email ?? '' : String(t),
        )
      : [];

  return {
    id: msg.id as string,
    messageId: msg.messageId as string,
    subject: (msg.subject as string) || noSubject,
    from: fromName || fromEmail || unknown,
    fromEmail: fromEmail,
    to: mapAddresses(msg.to),
    cc: mapAddresses(msg.cc),
    bcc: mapAddresses(msg.bcc),
    replyTo: (msg.replyTo as Mail.EmailAddress | null) ?? undefined,
    spfStatus: (msg.spfStatus as Mail.SecurityStatus | null) ?? undefined,
    dkimStatus: (msg.dkimStatus as Mail.SecurityStatus | null) ?? undefined,
    dmarcStatus: (msg.dmarcStatus as Mail.SecurityStatus | null) ?? undefined,
    bodyText: (msg.textBody as string) || (msg.body as string) || '',
    bodyHtml: (msg.htmlBody as string) || '',
    preview: (msg.preview as string) || '',
    date: new Date(
      (msg.receivedDate as string) || (msg.sentDate as string) || (msg.createdAt as string),
    ),
    isRead: (msg.isRead as boolean) ?? false,
    isStarred: (msg.isStarred as boolean) ?? false,
    isImportant: (msg.isImportant as boolean) ?? false,
    isDraft: (msg.isDraft as boolean) ?? false,
    isSpam: (msg.isSpam as boolean) ?? false,
    isDeleted: (msg.isTrash as boolean) ?? false,
    hasAttachments: (msg.hasAttachments as boolean) ?? false,
    threats: (msg.threats as Mail.Email['threats']) ?? null,
    size: 1024,
    labels: (msg.labels as string[]) || [],
    folder: getLabelDisplayName(labelSlug),
    inReplyTo: msg.inReplyTo as string | undefined,
    references: msg.references as string[] | undefined,
    scheduledFor: msg.scheduledFor as string | undefined,
    sendStatus: msg.sendStatus as 'scheduled' | 'sent' | 'cancelled' | null | undefined,
  };
}

interface MailMessageViewProps {
  accountId: string;
  labelSlug: string;
  messageId: string;
  /** Embedded use: called instead of navigating back to the mailbox list. */
  onClose?: () => void;
}

export function MailMessageView({ accountId, labelSlug, messageId, onClose }: Readonly<MailMessageViewProps>) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const markThreadRead = useMarkThreadAsRead();

  // Refetch message detail when mail:refresh fires (e.g. contact renamed)
  useEffect(() => {
    const handler = () => {
      queryClient.invalidateQueries({ queryKey: mailKeys.message(messageId) });
      queryClient.invalidateQueries({ queryKey: mailKeys.thread(messageId) });
    };
    window.addEventListener('mail:refresh', handler);
    return () => window.removeEventListener('mail:refresh', handler);
  }, [messageId, queryClient]);

  // --- Declarative data fetching via app-api hooks ---

  const { data: messageData, isLoading: messageLoading } = useMailMessage(messageId);

  const msg = messageData?.data;

  // Server thread operations (mark-read, archive, label, …) key off the
  // stored thread id via `COALESCE(thread_id, id)` — the provider thread id
  // (Gmail threadId / Outlook conversationId), NOT an RFC-header-derived value.
  // We must send the same key, else the UPDATE matches zero rows and the
  // message silently reverts to unread on the next refetch.
  const threadId = useMemo(
    () => (msg ? msg.threadId ?? msg.id : null),
    [msg],
  );

  const { data: threadData } = useMailThread(accountId, messageId, !!msg);
  const { data: labelsData } = useMailLabels(accountId);
  const { data: draftsData } = useMailDrafts(accountId);

  // --- Derive component-ready values ---

  const selectedMessage = useMemo<EmailMessage | null>(
    () => (msg ? mapMessage(msg as unknown as Record<string, unknown>, labelSlug, t.mail.shared.noSubject, t.mail.shared.unknown) : null),
    [msg, labelSlug, t.mail.shared.noSubject, t.mail.shared.unknown],
  );

  const threadMessages = useMemo<EmailMessage[]>(() => {
    const messages = threadData?.data?.messages ?? [];
    return messages
      .filter((m) => m.id !== messageId)
      .map((m) => mapMessage(m as unknown as Record<string, unknown>, labelSlug, t.mail.shared.noSubject, t.mail.shared.unknown))
      .sort((a, b) => a.date!.getTime() - b.date!.getTime());
  }, [threadData, messageId, labelSlug, t.mail.shared.noSubject, t.mail.shared.unknown]);

  const availableLabels = useMemo<Mail.Label[]>(() => {
    return (labelsData?.data as Mail.Label[] | undefined) ?? [];
  }, [labelsData]);

  const threadDrafts = useMemo<
    {
      id: string;
      to: string[];
      subject: string;
      body: string;
      htmlBody: string;
      inReplyTo: string;
      updatedAt: string;
    }[]
  >(() => {
    const allDrafts = draftsData?.data ?? [];
    const allRfcIds = new Set<string>();
    if (selectedMessage?.messageId) allRfcIds.add(selectedMessage.messageId);
    for (const tm of threadMessages) {
      if (tm.messageId) allRfcIds.add(tm.messageId);
    }
    if (allRfcIds.size === 0) return [];
    return allDrafts
      .filter((d) => d.inReplyTo !== null && allRfcIds.has(d.inReplyTo!))
      .map((d) => ({
        id: d.id,
        to: d.to ?? [],
        subject: d.subject ?? '',
        body: d.body ?? '',
        htmlBody: d.htmlBody ?? '',
        inReplyTo: d.inReplyTo!,
        updatedAt: d.updatedAt || d.createdAt,
      }));
  }, [draftsData, selectedMessage, threadMessages]);

  // Bulk-mark thread siblings as read after the focused message loads
  const lastRefreshedId = useRef<string | null>(null);
  useEffect(() => {
    if (selectedMessage && messageId !== lastRefreshedId.current) {
      lastRefreshedId.current = messageId;
      // Consider the focused message itself — `threadMessages` excludes it, so a
      // single unread email (no siblings) would otherwise never be marked read.
      const hasUnread =
        !selectedMessage.isRead || threadMessages.some((m) => !m.isRead);
      if (hasUnread && threadId) {
        markThreadRead.mutate(
          { accountId, threadId, isRead: true },
          { onSuccess: () => window.dispatchEvent(new Event('mail:refresh')) },
        );
      } else {
        window.dispatchEvent(new Event('mail:refresh'));
      }
    }
  }, [selectedMessage, messageId, threadMessages, threadId, accountId, markThreadRead]);

  if (messageLoading) return <MailMessageSkeleton />;

  if (!selectedMessage) {
    return (
      <div className="flex items-center justify-center p-8">{t.mail.shared.messageNotFound}</div>
    );
  }

  return (
    <MessageDetail
      // A reply being written belongs to its conversation: another one starts without it.
      key={threadId ?? selectedMessage.id}
      message={selectedMessage}
      thread={threadMessages}
      accountId={accountId}
      folder={labelSlug}
      availableLabels={availableLabels}
      threadId={threadId ?? undefined}
      drafts={threadDrafts}
      onClose={onClose}
    />
  );
}
