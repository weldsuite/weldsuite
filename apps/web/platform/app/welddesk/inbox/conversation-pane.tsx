import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useUser } from '@/lib/auth';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';
import {
  deskKeys,
  useDeskConversation,
  useReplyToDeskConversation,
  type DeskMessage,
  type DeskMessageAttachment,
} from '@/hooks/queries/use-desk-queries';
import { useDeskWorkspaceMembers } from '@/hooks/queries/use-desk-workspace-members';
import { useDeskConversationRoom } from '@/hooks/welddesk/use-desk-live';
import { useWeldAgentDrawerOpen } from '@/hooks/use-weldagent-drawer-open';
import { useReportPageSidePanel } from '@/hooks/use-page-side-panel';
import { useUnifiedNotifications } from '@/contexts/unified-notification-context';
import { ConversationHeader } from './conversation-header';
import { MessagesTimeline } from './messages-timeline';
import { Composer } from './composer';
import { buildSavedReplyVariables } from '../lib/saved-reply-variables';
import { CustomerPanel } from './customer-panel';
import { usePeopleByEmails, usePerson } from '@/components/objects/person/use-person-data';
import { useTakeDraftTranslation } from './translation/translation-state';

/** The thread keeps at least this much width; the details panel (400px) only shows by itself when both fit. */
const MIN_THREAD_WIDTH = 480;
const DETAILS_PANEL_WIDTH = 400;

interface ConversationPaneProps {
  conversationId: string;
}

function newClientId(): string {
  return `tmp_${Date.now().toString(36)}${crypto.randomUUID().slice(0, 8)}`;
}

export function ConversationPane({ conversationId }: Readonly<ConversationPaneProps>) {
  const t = getTranslations('deskInbox2');
  const qc = useQueryClient();
  const { user } = useUser();
  const { data, isLoading, isError } = useDeskConversation(conversationId);
  const { data: membersData } = useDeskWorkspaceMembers();
  const room = useDeskConversationRoom(conversationId);
  const reply = useReplyToDeskConversation();
  const takeTranslation = useTakeDraftTranslation(conversationId);
  // The pane's own width, not the window's, decides whether the details panel shows by itself: between the
  // sidebar and the list the pane can be narrow, and the thread must keep its width. The toggle in the header
  // (or the panel's close button) overrides that for this conversation; the next one starts automatic again.
  const paneRef = useRef<HTMLDivElement>(null);
  const [paneWidth, setPaneWidth] = useState<number | null>(null);
  const [panelChoice, setPanelChoice] = useState<{ id: string; open: boolean } | null>(null);
  // WeldAgent takes the panel's place while it is open (one side panel at a time), and the panel comes back after.
  const [weldAgentOpen] = useWeldAgentDrawerOpen();
  const panelFits = paneWidth === null || paneWidth >= MIN_THREAD_WIDTH + DETAILS_PANEL_WIDTH;
  const panelWanted = panelChoice?.id === conversationId ? panelChoice.open : panelFits;
  const showCustomerPanel = panelWanted && !weldAgentOpen;

  const conversation = data?.data;
  // The linked CRM person's name for {{customer.name}}: the same queries the details panel runs (TanStack dedupes them).
  const contactId = conversation?.contactId ?? null;
  const visitorEmail = contactId ? null : conversation?.email?.trim() || null;
  const linkedPerson = usePerson(contactId ?? '', Boolean(contactId)).data?.data;
  const emailPerson = usePeopleByEmails(visitorEmail ? [visitorEmail] : [], Boolean(visitorEmail)).data?.data?.[0];
  const person = linkedPerson ?? emailPerson;
  const personFirstName = person?.firstName;
  const personLastName = person?.lastName;
  const paneMounted = Boolean(conversation);
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => setPaneWidth(entries[0]?.contentRect.width ?? null));
    observer.observe(el);
    return () => observer.disconnect();
  }, [paneMounted]);
  useReportPageSidePanel(showCustomerPanel && Boolean(conversation));
  const messages = conversation?.messages ?? [];
  const events = new Set(messages.map((m) => m.metadata?.event).filter(Boolean));
  const liveCall =
    conversation?.channel === 'phone' &&
    (events.has('ai_answered') ||
      events.has('ai_transcript') ||
      events.has('call_started')) &&
    !events.has('call_ended');

  // Phone transcripts are written by the voice agent without a realtime
  // publish, so a live call still polls.
  useEffect(() => {
    if (!liveCall) return;
    const timer = setInterval(() => {
      qc.invalidateQueries({ queryKey: deskKeys.conversationDetail(conversationId) });
    }, 2000);
    return () => clearInterval(timer);
  }, [liveCall, conversationId, qc]);

  // The agent is looking at this thread — its bell notifications are read.
  const { notifications, markAsRead } = useUnifiedNotifications();
  useEffect(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    for (const n of notifications) {
      if (!n.isRead && n.entityType === 'desk_conversation' && n.entityId === conversationId) {
        void markAsRead(n.id);
      }
    }
  }, [notifications, conversationId, markAsRead]);

  const send = useCallback(
    (
      kind: 'message' | 'note',
      body: string,
      attachments?: DeskMessageAttachment[],
      clientId: string = newClientId(),
    ) => {
      room.stopTyping();
      reply.mutate(
        { id: conversationId, data: { kind, body, attachments, ...takeTranslation(kind, body) }, authorId: user?.id, clientId },
        { onError: () => toast.error(t.composer.replyError) },
      );
    },
    [conversationId, reply, room, t.composer.replyError, user?.id, takeTranslation],
  );

  const retry = useCallback(
    (message: DeskMessage) => {
      if (message.kind === 'event' || (!message.body && !message.attachments?.length)) return;
      send(message.kind, message.body ?? '', message.attachments ?? undefined, message.clientId);
    },
    [send],
  );

  const savedReplyVariables = useMemo(
    () =>
      buildSavedReplyVariables({
        customerFirstName: personFirstName,
        customerLastName: personLastName,
        customerName: conversation?.name,
        customerEmail: conversation?.email,
        agentName: user?.fullName,
        agentFirstName: user?.firstName,
        conversationId: conversation?.id,
        conversationNumber: conversation?.conversationNumber,
      }),
    [personFirstName, personLastName, conversation?.name, conversation?.email, conversation?.id, conversation?.conversationNumber, user?.fullName, user?.firstName],
  );

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center bg-white dark:bg-background">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !conversation) {
    return (
      <div className="h-full flex items-center justify-center bg-white dark:bg-background text-sm text-destructive">
        {t.pane.loadError}
      </div>
    );
  }

  return (
    <div ref={paneRef} className="relative h-full flex bg-white dark:bg-background overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col">
        <ConversationHeader
          conversation={conversation}
          messages={messages}
          liveCall={Boolean(liveCall)}
          visitorOnline={room.visitorOnline}
          detailsOpen={showCustomerPanel}
          onToggleDetails={() => setPanelChoice({ id: conversationId, open: !showCustomerPanel })}
        />
        <MessagesTimeline
          conversation={conversation}
          messages={messages}
          members={membersData ?? []}
          typing={room.typing}
          onRetry={retry}
        />
        <Composer
          conversationId={conversationId}
          savedReplyVariables={savedReplyVariables}
          onSend={send}
          onTyping={room.notifyTyping}
          onStopTyping={room.stopTyping}
        />
      </div>
      {showCustomerPanel && (
        <CustomerPanel
          conversation={conversation}
          members={membersData ?? []}
          onClose={() => setPanelChoice({ id: conversationId, open: false })}
          overlay={!panelFits}
        />
      )}
    </div>
  );
}
