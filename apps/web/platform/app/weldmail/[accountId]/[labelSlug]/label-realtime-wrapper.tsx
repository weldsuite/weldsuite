import { useCallback, useEffect, useState } from 'react';
import { useParams } from '@/lib/router';
import { MessageList } from '../../components/message-list';
import { useMailRealtime } from '../../hooks/useMailRealtime';
import { getSystemLabelConfig } from '../../lib/label-config';
import type { NewEmailEvent } from '../../hooks/mail-types';
import type { ThreadSummary } from '../../lib/thread-utils';
import type { MailThreadSearch } from '@/hooks/queries/use-mail-queries';
import { useI18n } from '@/lib/i18n/provider';

interface LabelRealtimeWrapperProps {
  initialThreads: ThreadSummary[];
  accountId: string;
  labelSlug: string;
  displayName: string;
  error: string | null;
  totalCount: number;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  onFetchNextPage?: () => void;
  isLoading?: boolean;
  onRefetch?: () => void;
  /** Loads the list again after `error`. */
  onRetry?: () => void;
  onThreadLabelUpdate?: (threadId: string, labelName: string, action: 'add' | 'remove') => void;
  /** Passed to the list so its search box and filters query the server. */
  onServerFilterChange?: (filter: MailThreadSearch) => void;
}

/**
 * Client component wrapper for label views that handles real-time updates.
 *
 * Subscribes to @weldsuite/realtime for mail notifications and triggers
 * a refresh of the thread list when relevant emails arrive.
 */
export function LabelRealtimeWrapper({
  initialThreads,
  accountId,
  labelSlug,
  error,
  totalCount,
  hasNextPage,
  isFetchingNextPage,
  onFetchNextPage,
  isLoading,
  onRefetch,
  onRetry,
  onThreadLabelUpdate,
  onServerFilterChange,
}: Readonly<LabelRealtimeWrapperProps>) {
  const { t } = useI18n();
  const params = useParams();
  const [threads, setThreads] = useState<ThreadSummary[]>(initialThreads);

  // Get the currently selected message ID from URL params
  const selectedMessageId = params?.messageId as string | undefined;

  // Update threads when initialThreads prop changes (after server refresh)
  useEffect(() => {
    setThreads(initialThreads);
  }, [initialThreads]);

  // Mark thread as read when a message is selected (optimistic UI update)
  useEffect(() => {
    if (!selectedMessageId) return;

    setThreads((prevThreads) =>
      prevThreads.map((thread) => {
        // Check if this thread contains the selected message
        const containsMessage =
          thread.latestMessageId === selectedMessageId ||
          thread.messages?.some((msg) => msg.id === selectedMessageId);

        if (containsMessage && thread.unreadCount > 0) {
          return {
            ...thread,
            unreadCount: 0,
          };
        }
        return thread;
      })
    );
  }, [selectedMessageId]);

  /**
   * Check if a new email should appear in this label view
   */
  const shouldShowInView = useCallback((): boolean => {
    const config = getSystemLabelConfig(labelSlug);

    if (!config) {
      // User label - would need to check if email has this label
      return false;
    }

    if (config.filterType === 'virtual') {
      // "All Mail" view shows everything
      return labelSlug === 'all';
    }

    // For label-based views, only show new emails in inbox
    return config.slug === 'inbox';
  }, [labelSlug]);

  /**
   * Handle new email event from real-time subscription
   * For threads, we just trigger a refresh to get updated thread grouping
   */
  const handleNewEmail = useCallback(
    (email: NewEmailEvent) => {
      if (email.accountId !== accountId) return;
      if (!shouldShowInView()) return;

      onRefetch?.();
    },
    [accountId, shouldShowInView, onRefetch]
  );

  /**
   * Handle email read status change - trigger refresh for thread updates
   */
  const handleReadStatusChange = useCallback(
    (event: { emailId: string; accountId: string; isRead: boolean }) => {
      if (event.accountId !== accountId) return;
      onRefetch?.();
    },
    [accountId, onRefetch]
  );

  /**
   * Handle email deleted - trigger refresh
   */
  const handleEmailDeleted = useCallback(
    (emailId: string, deletedAccountId: string) => {
      if (deletedAccountId !== accountId) return;
      onRefetch?.();
    },
    [accountId, onRefetch]
  );

  /**
   * Handle email archived - trigger refresh
   */
  const handleEmailArchived = useCallback(
    (emailId: string, archivedAccountId: string) => {
      if (archivedAccountId !== accountId) return;
      onRefetch?.();
    },
    [accountId, onRefetch]
  );

  /**
   * Handle email starred status change - trigger refresh
   */
  const handleEmailStarred = useCallback(
    (emailId: string, starredAccountId: string) => {
      if (starredAccountId !== accountId) return;
      onRefetch?.();
    },
    [accountId, onRefetch]
  );

  // Subscribe to real-time mail events
  const { connectionStatus } = useMailRealtime({
    accountId,
    onNewEmail: handleNewEmail,
    onReadStatusChange: handleReadStatusChange,
    onEmailDeleted: handleEmailDeleted,
    onEmailArchived: handleEmailArchived,
    onEmailStarred: handleEmailStarred,
    showToasts: labelSlug === 'inbox', // Only show toasts for inbox
  });

  return (
    <div className="relative h-full">
      {/* Connection status indicator (optional - can be hidden) */}
      {connectionStatus === 'connecting' && (
        <div className="absolute top-2 right-2 z-10">
          <div className="flex items-center gap-1.5 px-2 py-1 text-xs text-gray-500 bg-gray-100 rounded-full">
            <div className="w-1.5 h-1.5 rounded-full bg-yellow-400 animate-pulse" />
            {t.mail.splitLayout.connecting}
          </div>
        </div>
      )}

      <MessageList
        threads={threads}
        accountId={accountId}
        folder={labelSlug}
        error={error}
        onRetry={onRetry}
        totalCount={totalCount}
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        onFetchNextPage={onFetchNextPage}
        isLoading={isLoading}
        onThreadLabelUpdate={onThreadLabelUpdate}
        onServerFilterChange={onServerFilterChange}
      />
    </div>
  );
}
