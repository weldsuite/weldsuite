
import { useMailAccounts, useMailMessages } from '@/hooks/queries/use-mail-queries';
import { InboxClient } from './inbox-client';
import { MailInboxSkeleton } from '../skeletons';
import { MailLoadError } from '../components/mail-load-error';
import { useI18n } from '@/lib/i18n/provider';
import type { Mail as MailTypes } from '@/lib/api/types/apps/mail.types';
import { hasLabel } from '../lib/message-labels';

export default function InboxPage() {
  const { t } = useI18n();
  const accountsQuery = useMailAccounts();
  const { data: accountsData, isLoading: accountsLoading } = accountsQuery;
  const accounts = accountsData?.data || [];
  const activeAccount = accounts.find((a) => a.isDefault) || accounts[0];

  const messagesQuery = useMailMessages(
    activeAccount?.id,
    { page: 1, pageSize: 50, label: 'INBOX' },
    !!activeAccount,
  );
  const { data: messagesData, isLoading: messagesLoading } = messagesQuery;

  if (accountsLoading || messagesLoading) return <MailInboxSkeleton />;

  if (accountsQuery.isError && !accountsData) {
    return <MailLoadError onRetry={() => void accountsQuery.refetch()} />;
  }

  if (messagesQuery.isError && !messagesData) {
    return <MailLoadError onRetry={() => void messagesQuery.refetch()} />;
  }

  if (!activeAccount) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center">
          <h2 className="text-xl font-semibold mb-2">{t.mail.accounts.noEmailAccount}</h2>
          <p className="text-muted-foreground">
            {t.mail.accounts.noEmailAccountDescription}
          </p>
        </div>
      </div>
    );
  }

  const messages = messagesData?.data || [];

  // Transform the real messages to the format expected by InboxClient. When
  // the account genuinely has no INBOX mail we pass an empty list — never
  // fabricated sample data — so the UI reflects the true server state.
  const transformedMessages = messages.map((msg) => {
    const fromData = msg.from;
    const fromName = fromData?.name || fromData?.email?.split('@')[0] || '';
    const fromEmail = fromData?.email || '';

    const toEmails = (msg.to || []).map((t) => t.email);
    const ccEmails = (msg.cc || []).map((c) => c.email);
    const bccEmails = (msg.bcc || []).map((b) => b.email);

    return {
      id: msg.id,
      messageId: msg.messageId,
      subject: msg.subject || t.mail.sweep.noSubject,
      from: fromName || fromEmail,
      fromEmail: fromEmail,
      to: toEmails,
      cc: ccEmails,
      bcc: bccEmails,
      bodyText: msg.textBody || '',
      bodyHtml: msg.htmlBody || '',
      preview: msg.preview || msg.textBody?.substring(0, 200) || '',
      date: msg.sentDate || msg.receivedDate || new Date(),
      isRead: msg.isRead ?? false,
      isStarred: msg.isStarred ?? false,
      isImportant: msg.isImportant ?? false,
      isDraft: msg.isDraft ?? false,
      isSpam: hasLabel(msg.labels, 'SPAM'),
      isDeleted: hasLabel(msg.labels, 'TRASH'),
      hasAttachments: msg.hasAttachments ?? false,
      size: msg.sizeBytes || 0,
      labels: msg.labels || [],
      folder: 'Inbox',
    };
  });

  return (
    <InboxClient
      initialMessages={transformedMessages as unknown as MailTypes.Email[]}
      folders={[]}
      currentFolder="Inbox"
      activeAccount={{
        id: activeAccount.id,
        email: activeAccount.email,
        displayName: activeAccount.displayName || activeAccount.name || activeAccount.email,
      }}
    />
  );
}
