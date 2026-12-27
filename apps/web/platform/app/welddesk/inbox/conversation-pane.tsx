import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@weldsuite/api-client';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useUser } from '@/lib/auth';
import { toast } from 'sonner';
import { DeskConversationPaneSkeleton } from '@/app/welddesk/skeletons';
import { getTranslations } from '@/lib/i18n';
import {
  deskKeys,
  useDeskConversation,
  useDiscardDeskMessage,
  useForwardDeskConversation,
  useReplyToDeskConversation,
  type DeskConversation,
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
import { Composer, type ComposerForward } from './composer';
import { useEmailComposerBox, type ComposerMode } from './composer-drafts';
import { EmailReplyBar, type EmailReplyChoice } from './email-reply-bar';
import { latestEmails, replyAllCc } from './email-thread';
import { buildSavedReplyVariables } from '../lib/saved-reply-variables';
import { CustomerPanel } from './customer-panel';
import { usePeopleByEmails, usePerson } from '@/components/objects/person/use-person-data';
import { useTakeDraftTranslation } from './translation/translation-state';

/** The thread keeps at least this much width; the details panel (400px) only shows by itself when both fit. */
const MIN_THREAD_WIDTH = 480;
const DETAILS_PANEL_WIDTH = 400;

interface ConversationPaneProps {
  conversationId: string;
  /** Back to the list, where the conversation has taken its place. */
  onBack: () => void;
}

function newClientId(): string {
  return `tmp_${Date.now().toString(36)}${crypto.randomUUID().slice(0, 8)}`;
}

/** A phone call that has started (the voice agent answered or someone picked up) and not ended. */
function isLiveCall(conversation: DeskConversation | undefined, messages: DeskMessage[]): boolean {
  if (conversation?.channel !== 'phone') return false;
  const events = new Set(messages.map((m) => m.metadata?.event).filter(Boolean));
  const started = events.has('ai_answered') || events.has('ai_transcript') || events.has('call_started');
  return started && !events.has('call_ended');
}

/** The conversation's CRM person, for {{customer.name}}: its contact, else the person with the customer's email. */
function useConversationPerson(conversation: DeskConversation | undefined) {
  // The same queries the details panel runs (TanStack dedupes them).
  const contactId = conversation?.contactId ?? null;
  const visitorEmail = contactId ? null : conversation?.email?.trim() || null;
  const linkedPerson = usePerson(contactId ?? '', Boolean(contactId)).data?.data;
  const emailPerson = usePeopleByEmails(visitorEmail ? [visitorEmail] : [], Boolean(visitorEmail)).data?.data?.[0];
  return linkedPerson ?? emailPerson;
}

/** The reply box an email button opens: Internal note on the note tab, the others on the reply tab in their mode. */
function emailComposerFor(choice: EmailReplyChoice): ComposerMode {
  if (choice === 'note') return { tab: 'note', mode: 'reply' };
  return { tab: 'reply', mode: choice };
}

/** The server answered that this ticket is gone, or no longer this agent's to read. */
function isNoLongerReadable(error: unknown): boolean {
  return isApiError(error) && (error.status === 403 || error.status === 404);
}

export function ConversationPane({ conversationId, onBack }: Readonly<ConversationPaneProps>) {
  const t = getTranslations('deskInbox2');
  const qc = useQueryClient();
  const { user } = useUser();
  const { data, isPending, isError, error, refetch } = useDeskConversation(conversationId);
  const { data: membersData } = useDeskWorkspaceMembers();
  const room = useDeskConversationRoom(conversationId);
  const reply = useReplyToDeskConversation();
  const discard = useDiscardDeskMessage();
  const forward = useForwardDeskConversation();
  const takeTranslation = useTakeDraftTranslation(conversationId);
  // The pane's own width, not the window's, decides whether the details panel shows: between the sidebar and the
  // list the pane can be narrow, and the thread must keep its width. While both fit, the panel is always there,
  // without a toggle or a close button. Only when they don't fit does the header show the toggle, which opens the
  // panel over the thread for this conversation; the next one starts closed again.
  const paneRef = useRef<HTMLDivElement>(null);
  const [paneWidth, setPaneWidth] = useState<number | null>(null);
  const [panelChoice, setPanelChoice] = useState<{ id: string; open: boolean } | null>(null);
  // WeldAgent takes the panel's place while it is open (one side panel at a time), and the panel comes back after.
  const [weldAgentOpen] = useWeldAgentDrawerOpen();
  const panelFits = paneWidth === null || paneWidth >= MIN_THREAD_WIDTH + DETAILS_PANEL_WIDTH;
  const panelWanted = panelFits || (panelChoice?.id === conversationId && panelChoice.open);
  const showCustomerPanel = panelWanted && !weldAgentOpen;
  // An email conversation shows WeldMail's reply bar under the newest email; Reply, Reply all, Forward or Internal note
  // opens the reply box in that mode, for this conversation only. Closing it, or sending, brings the bar back.
  const { box: emailBox, open: openEmailBox, close: closeEmailBox } = useEmailComposerBox(conversationId);

  const conversation = data?.data;
  const person = useConversationPerson(conversation);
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
  const liveCall = isLiveCall(conversation, messages);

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
      options: { cc?: string[]; mentions?: string[]; clientId?: string } = {},
    ) => {
      room.stopTyping();
      const cc = kind === 'message' && options.cc?.length ? options.cc : undefined;
      const mentions = kind === 'note' && options.mentions?.length ? options.mentions : undefined;
      reply.mutate(
        {
          id: conversationId,
          data: { kind, body, attachments, cc, mentions, ...takeTranslation(kind, body) },
          authorId: user?.id,
          clientId: options.clientId ?? newClientId(),
        },
        {
          onError: () => toast.error(t.composer.replyError),
          // A mention the server could not deliver is said out loud: the agent must not think they were told.
          onSuccess: (result) => {
            const skipped = result.data.unnotifiedMentions;
            if (!skipped?.length) return;
            const names = skipped.map((id) => membersData?.find((m) => m.userId === id)?.name ?? id).join(', ');
            toast.warning(t.composer.mentionsNotNotified.replace('{names}', names));
          },
        },
      );
    },
    [conversationId, reply, room, t.composer.replyError, t.composer.mentionsNotNotified, membersData, user?.id, takeTranslation],
  );

  const retry = useCallback(
    (message: DeskMessage) => {
      if (message.kind === 'event' || (!message.body && !message.attachments?.length)) return;
      const cc = Array.isArray(message.metadata?.emailCc) ? (message.metadata.emailCc as string[]) : undefined;
      const mentions = Array.isArray(message.metadata?.mentions) ? (message.metadata.mentions as string[]) : undefined;
      send(message.kind, message.body ?? '', message.attachments ?? undefined, { cc, mentions, clientId: message.clientId });
    },
    [send],
  );

  // Forward sends the newest email on, whoever wrote it.
  const newestEmailId = latestEmails(messages).newest?.id;
  const sendForward = useCallback(
    async ({ to, cc, body, attachments }: ComposerForward) => {
      if (!newestEmailId) return;
      try {
        await forward.mutateAsync({
          id: conversationId,
          data: { messageId: newestEmailId, to, cc: cc.length ? cc : undefined, body: body || undefined, attachments },
        });
        toast.success(t.composer.forwardSent.replace('{to}', to.join(', ')));
      } catch (error) {
        toast.error(t.composer.forwardError);
        throw error;
      }
    },
    [conversationId, forward, newestEmailId, t.composer.forwardError, t.composer.forwardSent],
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

  if (isPending) {
    return <DeskConversationPaneSkeleton />;
  }

  // A ticket that is loaded stays when a later read fails (a refresh after a failed change, a lost connection),
  // and so does the reply being written.
  if (!conversation || (isError && isNoLongerReadable(error))) {
    return (
      <div className="h-full flex items-center justify-center bg-white dark:bg-background">
        <ErrorState message={t.pane.loadError} onRetry={() => void refetch()} />
      </div>
    );
  }

  const isEmail = conversation.channel === 'email';
  const showComposer = !isEmail || emailBox !== null;
  const ccForReplyAll = isEmail ? replyAllCc(messages, conversation) : [];
  const openEmail = (choice: EmailReplyChoice) => openEmailBox(emailComposerFor(choice));

  return (
    <div ref={paneRef} className="relative h-full flex bg-white dark:bg-background overflow-hidden">
      <div className="flex-1 min-w-0 flex flex-col">
        <ConversationHeader
          conversation={conversation}
          messages={messages}
          liveCall={liveCall}
          onBack={onBack}
          detailsOpen={showCustomerPanel}
          onToggleDetails={panelFits ? undefined : () => setPanelChoice({ id: conversationId, open: !showCustomerPanel })}
        />
        <MessagesTimeline
          conversation={conversation}
          messages={messages}
          members={membersData ?? []}
          typing={room.typing}
          visitorOnline={room.visitorOnline}
          onRetry={retry}
          onDiscard={discard}
          footer={
            showComposer ? undefined : (
              <EmailReplyBar canReplyAll={ccForReplyAll.length > 0} canForward={Boolean(newestEmailId)} onChoose={openEmail} />
            )
          }
        />
        {showComposer && (
          <Composer
            key={conversationId}
            conversationId={conversationId}
            savedReplyVariables={savedReplyVariables}
            onSend={send}
            onTyping={room.notifyTyping}
            onStopTyping={room.stopTyping}
            initialTab={emailBox?.tab ?? 'reply'}
            onClose={isEmail ? closeEmailBox : undefined}
            email={
              isEmail
                ? {
                    customer: conversation.email ? { name: conversation.name, email: conversation.email } : null,
                    replyAllCc: ccForReplyAll,
                    initialMode: emailBox?.mode ?? 'reply',
                    onForward: sendForward,
                  }
                : undefined
            }
          />
        )}
      </div>
      {showCustomerPanel && (
        <CustomerPanel
          conversation={conversation}
          members={membersData ?? []}
          onClose={() => setPanelChoice({ id: conversationId, open: false })}
          overlay={!panelFits}
          pinned={panelFits}
        />
      )}
    </div>
  );
}
