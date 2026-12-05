/**
 * Helpdesk WebSocket Hook — @weldsuite/realtime
 *
 * Provides workspace-level helpdesk event subscriptions (new conversations,
 * agent assignments, escalations) via WorkspaceHub topic subscriptions.
 *
 * Per-conversation real-time (messages, typing, presence) is handled by
 * useWeldDesk → useWeldDeskRealtime which connects to the ConversationRoom DO.
 * This hook is for inbox list components that need workspace-wide notifications.
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { useAuth } from '@/lib/auth';
import type { Helpdesk } from '@/lib/api/types/apps/helpdesk.types';
import { useTopic } from '@weldsuite/realtime/react';
import { getTranslations } from '@weldsuite/i18n';

interface UseHelpdeskWebSocketOptions {
  conversationId?: string;
  widgetId?: string;
  isAgent?: boolean;
  accessToken?: string;
  workspaceId?: string;
  onMessageReceived?: (message: Helpdesk.ConversationMessage) => void;
  onTypingIndicator?: (data: { userId: string; userName: string; isTyping: boolean }) => void;
  onConversationClosed?: (data: { closedBy: string; closedAt: string; reason: string }) => void;
  onAgentAssigned?: (data: { conversationId: string; agentId: string; agentName: string; agentAvatar?: string }) => void;
  onConversationHistory?: (messages: Helpdesk.ConversationMessage[]) => void;
  onNewConversation?: (conversation: Partial<Helpdesk.Conversation>) => void;
  onConversationUpdated?: (data: { conversationId: string; fields: Record<string, unknown> }) => void;
}

type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

/** WorkspaceHub / ConversationRoom event payload — wire shape, fields vary by `event.event`. */
interface HelpdeskEventData {
  id?: string;
  conversationId?: string;
  subject?: string;
  priority?: string;
  channel?: string;
  createdAt?: string;
  preview?: string;
  lastMessagePreview?: string;
  customerName?: string;
  customerEmail?: string;
  status?: string;
  assigneeId?: string;
  assigneeName?: string;
  [key: string]: unknown;
}

export function useHelpdeskWebSocket({
  onMessageReceived,
  onConversationClosed,
  onAgentAssigned,
  onNewConversation,
  onConversationUpdated,
}: UseHelpdeskWebSocketOptions) {
  const { userId } = useAuth();
  const [connectionState] = useState<ConnectionState>('connected');

  // Store callbacks in refs to prevent stale closures
  const onNewConversationRef = useRef(onNewConversation);
  const onAgentAssignedRef = useRef(onAgentAssigned);
  const onConversationClosedRef = useRef(onConversationClosed);
  const onConversationUpdatedRef = useRef(onConversationUpdated);
  const onMessageReceivedRef = useRef(onMessageReceived);

  useEffect(() => {
    onNewConversationRef.current = onNewConversation;
    onAgentAssignedRef.current = onAgentAssigned;
    onConversationClosedRef.current = onConversationClosed;
    onConversationUpdatedRef.current = onConversationUpdated;
    onMessageReceivedRef.current = onMessageReceived;
  });

  // Subscribe to workspace-level helpdesk events
  const handleHelpdeskEvent = useCallback((event: { event: string; data: unknown }) => {
    switch (event.event) {
      case 'conversation_new': {
        const d = event.data as HelpdeskEventData;
        onNewConversationRef.current?.({
          id: d.conversationId || d.id,
          subject: d.subject || getTranslations('helpdesk').sweep.newConversationSubject,
          status: 'active',
          priority: (d.priority as Helpdesk.TicketPriority | undefined) || 'medium',
          channel: (d.channel as Helpdesk.TicketChannel | undefined) || 'chat',
          createdAt: d.createdAt ? new Date(d.createdAt) : undefined,
          isRead: false,
          preview: d.preview || d.lastMessagePreview,
          lastMessageAt: d.createdAt ? new Date(d.createdAt) : undefined,
          customerName: d.customerName,
          customerEmail: d.customerEmail,
        });
        break;
      }
      case 'message_new': {
        // Workspace-level message notification (for sidebar badge)
        // Per-conversation messages are handled by useWeldDeskRealtime
        break;
      }
      case 'conversation_escalated': {
        // Escalation notification
        break;
      }
      case 'conversation_read': {
        // Customer read messages
        break;
      }
    }
  }, []);

  useTopic('helpdesk', handleHelpdeskEvent);

  // Subscribe to agent-specific inbox events
  const handleInboxEvent = useCallback((event: { event: string; data: unknown }) => {
    switch (event.event) {
      case 'conversation_new': {
        const d = event.data as HelpdeskEventData;
        onNewConversationRef.current?.({
          id: d.id,
          subject: d.subject,
          status: (d.status as Helpdesk.ConversationStatus | undefined) || 'active',
          channel: (d.channel as Helpdesk.TicketChannel | undefined) || 'chat',
          createdAt: d.createdAt ? new Date(d.createdAt) : undefined,
          customerName: d.customerName,
          customerEmail: d.customerEmail,
          preview: d.preview,
        });
        break;
      }
      case 'message_new': {
        // Agent inbox message notification
        break;
      }
      case 'conversation_updated': {
        const d = event.data as HelpdeskEventData;
        if (d.assigneeId) {
          onAgentAssignedRef.current?.({
            conversationId: d.id || '',
            agentId: d.assigneeId,
            agentName: d.assigneeName || '',
          });
        }
        onConversationUpdatedRef.current?.({ conversationId: d.id || '', fields: d });
        break;
      }
      case 'conversation_closed': {
        onConversationClosedRef.current?.({
          closedBy: 'system',
          closedAt: new Date().toISOString(),
          reason: '',
        });
        break;
      }
    }
  }, []);

  useTopic(userId ? `inbox.${userId}` : '', handleInboxEvent);

  // Deprecated methods — messages go through server action, not WebSocket
  const sendMessage = useCallback(async () => {}, []);
  const sendTypingIndicator = useCallback(async () => {}, []);
  const closeConversation = useCallback(async () => {}, []);
  const publishClosedEvent = useCallback(async () => {}, []);
  const disconnect = useCallback(() => {}, []);

  return {
    isConnected: true, // WorkspaceHub is always connected via RealtimeProvider
    isConnecting: false,
    connectionState,
    error: null,
    sendMessage,
    sendTypingIndicator,
    closeConversation,
    publishClosedEvent,
    disconnect,
  };
}
