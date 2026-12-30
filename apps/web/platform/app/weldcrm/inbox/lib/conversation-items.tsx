/** Signals as rows of the shared conversation list, the one WeldMail's inbox uses. */

import type { CrmSignal } from '@weldsuite/app-api-client/schemas/crm-signals';
import type { Language } from '@weldsuite/i18n/locales';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import type { ConversationItem } from '@/components/shared/conversation-list';
import { formatLocalized } from '@/lib/i18n/date-locale';
import { signalContact, signalLabel, signalName, signalSentence, type SignalCopy } from './signal-text';
import { isSnoozed, isWaiting, KIND_ICON } from './signal-steps';

/** Who handled a signal and how ("Sam sent an email"); null while it is open. */
export function handledNote(signal: CrmSignal, copy: SignalCopy, handledByName: string | undefined): string | null {
  if (!signal.handledAt) return null;
  const how = signal.status === 'dismissed' || signal.status === 'muted' ? signal.status : (signal.action ?? 'open');
  return fillTemplate(copy.handled[how], { name: handledByName ?? copy.handled.someone });
}

/** "Back on 30 Dec 2026"; null unless it is snoozed. */
export function snoozedNote(signal: CrmSignal, copy: SignalCopy): string | null {
  if (!isSnoozed(signal) || !signal.snoozedUntil) return null;
  return fillTemplate(copy.snoozedUntil, { date: formatLocalized(new Date(signal.snoozedUntil), 'PP') });
}

export function signalToConversationItem(
  signal: CrmSignal,
  copy: SignalCopy,
  language: Language,
  handledByName: string | undefined,
): ConversationItem {
  const KindIcon = KIND_ICON[signal.kind];
  const waiting = isWaiting(signal);
  return {
    id: signal.id,
    name: signalName(signal, copy),
    email: signalContact(signal, 'email') ?? undefined,
    avatarUrl: (signal.person ? signal.person.avatarUrl : signal.company?.avatarUrl) ?? undefined,
    subject: signalLabel(signal, copy),
    preview: handledNote(signal, copy, handledByName) ?? signalSentence(signal, copy, language),
    date: new Date(signal.handledAt ?? signal.raisedAt),
    isRead: !waiting,
    isStarred: false,
    statusLabel: snoozedNote(signal, copy) ?? undefined,
    hasAttachments: false,
    labels: [],
    messageCount: 1,
    // What is still to do reads bold, like unread mail.
    unreadCount: waiting ? 1 : 0,
    indicators: <KindIcon aria-hidden="true" className="size-3 text-muted-foreground" />,
  };
}
