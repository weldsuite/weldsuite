/**
 * Helpdesk tickets from a `show_tickets` spec, drawn as WeldDesk's inbox list
 * draws its conversations (`app/welddesk/inbox/conversation-list.tsx`), with
 * the same rows and day headers: who asked, when it last changed, the subject,
 * and a priority label only for the priorities WeldDesk badges (urgent and
 * high), in its colours and words. A ticket is a WeldDesk inbox conversation,
 * so a row opens it there.
 */

import type { TaskPriority, TicketItem, TicketsVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { useChatVisualActions } from './visual-actions-context';
import { ConversationRows, rowDate, type ConversationRow } from './visual-conversations';
import { parseMoment } from './visual-rows';

export interface TicketListLabels {
  /** WeldDesk's own priority names (`deskInbox2.ticket.priorities`). */
  priority: Record<'urgent' | 'high', string>;
}

/** The priorities WeldDesk's inbox badges, and their colours; critical is badged as urgent. */
const BADGED: Partial<Record<TaskPriority, { key: 'urgent' | 'high'; colour: string }>> = {
  critical: { key: 'urgent', colour: '#dc2626' },
  urgent: { key: 'urgent', colour: '#dc2626' },
  high: { key: 'high', colour: '#ea580c' },
};

function toRow(
  ticket: TicketItem,
  index: number,
  labels: TicketListLabels,
  sample: boolean,
  onAsk?: (label: string) => void,
): ConversationRow {
  const badge = ticket.priority ? BADGED[ticket.priority] : undefined;
  const priority = badge ? labels.priority[badge.key] : undefined;
  return {
    item: {
      id: `${ticket.id}:${index}`,
      name: ticket.customer ?? '',
      subject: ticket.subject || (ticket.number ? `#${ticket.number}` : ''),
      preview: '',
      date: rowDate(parseMoment(ticket.updatedAt)),
      isRead: true,
      isStarred: false,
      hasAttachments: false,
      labels: priority ? [priority] : [],
      labelColors: priority && badge ? { [priority]: badge.colour } : undefined,
      messageCount: 1,
      unreadCount: 0,
    },
    // A sample in the gallery opens nothing (there is no such ticket); it asks instead.
    // A real one opens in the inbox by its conversation id, as the wallboard links one.
    href: sample ? undefined : `/welddesk/inbox/${encodeURIComponent(ticket.id)}`,
    onClick: sample && onAsk ? () => onAsk(ticket.subject) : undefined,
  };
}

interface VisualTicketsProps {
  visual: TicketsVisual;
  labels: TicketListLabels;
  onAsk?: (label: string, value?: string) => void;
}

export function VisualTickets({ visual, labels, onAsk }: Readonly<VisualTicketsProps>) {
  const { sampleRecords = false } = useChatVisualActions();
  return <ConversationRows rows={visual.items.map((ticket, i) => toRow(ticket, i, labels, sampleRecords, onAsk))} />;
}
