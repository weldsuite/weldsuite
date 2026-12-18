/**
 * Emails from a `show_emails` spec, drawn with WeldMail's own inbox rows and
 * day headers, so an email in chat looks exactly as it does in the inbox. An
 * email with an id opens in WeldMail; one without asks about it.
 */

import type { EmailItem, EmailsVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { useChatVisualActions } from './visual-actions-context';
import { ConversationRows, rowDate, type ConversationRow } from './visual-conversations';
import { parseMoment } from './visual-rows';

function toRow(email: EmailItem, index: number, sample: boolean, onAsk?: (label: string) => void): ConversationRow {
  // A sample in the gallery opens nothing: there is no such email.
  const id = sample ? undefined : email.id;
  const subject = email.subject || email.snippet || '';
  const label = subject ? `${email.from}: ${subject}` : email.from;
  return {
    item: {
      id: `${email.id ?? 'email'}:${index}`,
      name: email.from,
      subject: email.subject,
      preview: email.snippet ?? '',
      date: rowDate(parseMoment(email.receivedAt)),
      isRead: !email.unread,
      isStarred: false,
      hasAttachments: false,
      labels: [],
      messageCount: 1,
      unreadCount: email.unread ? 1 : 0,
    },
    // The unified inbox finds a message by its id in any of the workspace's accounts.
    href: id ? `/weldmail/unified/inbox/${encodeURIComponent(id)}` : undefined,
    onClick: !id && onAsk ? () => onAsk(label) : undefined,
  };
}

interface VisualEmailsProps {
  visual: EmailsVisual;
  onAsk?: (label: string, value?: string) => void;
}

export function VisualEmails({ visual, onAsk }: Readonly<VisualEmailsProps>) {
  const { sampleRecords = false } = useChatVisualActions();
  return <ConversationRows rows={visual.items.map((email, i) => toRow(email, i, sampleRecords, onAsk))} />;
}
