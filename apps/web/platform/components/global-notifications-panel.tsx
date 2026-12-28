
import { useMemo } from 'react';
import { MemberAvatar } from '@/components/member-avatar';
import { Check, CheckCheck, Trash2, X, Loader2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Skeleton } from '@weldsuite/ui/components/skeleton';
import { CountBadge } from '@weldsuite/ui/components/count-badge';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { FloatingDrawer } from '@/components/layout/floating-drawer';
import { getAvatarColor } from '@/components/shared/conversation-list/utils';
import {
  useUnifiedNotifications,
  type UnifiedNotification,
} from '@/contexts/unified-notification-context';
import { isEndedCallRing, withoutMissedRings } from '@/lib/notifications/ended-calls';
import { useNotificationStore } from '@/lib/notifications/notification-store';
import { notificationActorUserId } from '@/lib/notifications/actor-user-id';
import { Link } from '@/lib/router';
import { useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import { useResolveAccessRequest } from '@/hooks/queries/use-access-requests-queries';
import { renderContentWithMentions } from '@/lib/render-mentions';
import { activateOnKey } from '@/lib/activate-on-key';
import { webHrefForAction } from '@/lib/weldagent/action-links';
import { isHrefOffered } from '@/lib/edition-routes';
import { useI18n } from '@/lib/i18n/provider';

type NotificationType = 'message' | 'task' | 'mention' | 'system' | 'invoice' | 'calendar' | 'mail' | 'helpdesk' | 'crm' | 'projects';

interface DisplayNotification {
  id: string;
  type: NotificationType;
  notificationType: string;
  entityId?: string;
  title: string;
  description?: string;
  timestamp: Date;
  read: boolean;
  href?: string;
  actorName?: string;
  /** The actor's user id, when a workspace member triggered it (not a contact). */
  actorUserId?: string;
  actorImageUrl?: string;
  /** Set on access_request notifications once any admin has resolved them. */
  resolvedStatus?: 'approved' | 'denied';
}

interface GlobalNotificationsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  width?: number;
  skipAnimation?: boolean;
}

// Map UnifiedNotification category to display type
function mapCategoryToType(category: string): NotificationType {
  const categoryMap: Record<string, NotificationType> = {
    mail: 'mail',
    helpdesk: 'helpdesk',
    crm: 'crm',
    projects: 'projects',
    task: 'task',
    system: 'system',
    calendar: 'calendar',
    invoice: 'invoice',
    message: 'message',
    mention: 'mention',
  };
  return categoryMap[category] || 'system';
}

// Transform UnifiedNotification to DisplayNotification
function transformNotification(notification: UnifiedNotification, endedCallTitle: (caller: string, video: boolean) => string): DisplayNotification {
  // Server hydrates the actor (workspace member or contact) per notification
  // type. For legacy rows or system events `actor` may be null — we fall back
  // to initials, no avatar.
  const actor = notification.actor ?? null;

  const data = (notification.data ?? {}) as Record<string, unknown>;
  const rawResolved = data.resolvedStatus;
  const resolvedStatus =
    rawResolved === 'approved' || rawResolved === 'denied'
      ? (rawResolved as 'approved' | 'denied')
      : undefined;
  const href = notification.actionUrl ? webHrefForAction(notification.actionUrl) : undefined;

  // A call that stopped ringing is no longer one to answer.
  const caller = typeof data.callerName === 'string' ? data.callerName : actor?.name;
  const endedCall = isEndedCallRing(notification, Date.now());

  return {
    id: notification.id,
    type: mapCategoryToType(notification.category),
    notificationType: notification.notificationType,
    entityId: notification.entityId,
    title: endedCall && caller ? endedCallTitle(caller, data.callType === 'video') : notification.title,
    description: endedCall ? undefined : notification.body || undefined,
    timestamp: new Date(notification.createdAt),
    read: notification.isRead ?? false,
    // Edition flags (4.F3): no link into a module this deployment doesn't serve.
    href: href && isHrefOffered(href) ? href : undefined,
    actorName: actor?.name,
    actorUserId: notificationActorUserId(actor),
    actorImageUrl: actor?.imageUrl ?? undefined,
    resolvedStatus,
  };
}

/** The actor's photo, or their initial on a colour derived from their name. */
function NotificationActorAvatar({ notification }: Readonly<{ notification: DisplayNotification }>) {
  const displayName = notification.actorName || notification.title;
  const avatarSeed = displayName || '?';
  return (
    <MemberAvatar
      userId={notification.actorUserId}
      name={displayName}
      picture={notification.actorImageUrl}
      className="w-7 h-7"
      fallbackClassName="text-white font-semibold text-xs"
      fallbackStyle={{ backgroundColor: getAvatarColor(avatarSeed) }}
      alt={displayName}
    />
  );
}

/** How an access request was settled, shown in place of Approve/Deny. */
function AccessRequestStatusPill({
  approved,
  approvedLabel,
  deniedLabel,
}: Readonly<{ approved: boolean; approvedLabel: string; deniedLabel: string }>) {
  return (
    <div className="mt-2">
      <span
        className={cn(
          'inline-flex items-center gap-1 h-6 px-2 rounded-full text-[11px] font-medium',
          approved
            ? 'bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-400'
            : 'bg-gray-100 text-gray-600 dark:bg-secondary dark:text-muted-foreground',
        )}
      >
        {approved ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
        {approved ? approvedLabel : deniedLabel}
      </span>
    </div>
  );
}

export function GlobalNotificationsPanel({ isOpen, onClose, width = 400, skipAnimation }: Readonly<GlobalNotificationsPanelProps>) {
  const { t, format, language } = useI18n();
  const tn = t.common.notificationsPanel;
  const {
    notifications: rawNotifications,
    unreadCount,
    isLoading,
    loadFailed,
    refresh,
    hasMore,
    loadMore,
    markAsRead: markAsReadAction,
    markAllAsRead: markAllAsReadAction,
    deleteNotification: deleteNotificationAction,
  } = useUnifiedNotifications();

  // Transform notifications from the hook
  const notifications = useMemo(
    () =>
      withoutMissedRings(rawNotifications).map((notification) =>
        transformNotification(notification, (caller, video) =>
          format(video ? tn.pastVideoCall : tn.pastVoiceCall, { name: caller }),
        ),
      ),
    // `isOpen`: a call that rang when the panel was last open has ended by now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawNotifications, format, tn, isOpen]
  );

  // Build a userId → display-name map so `<@user_xxx>` tokens in notification
  // bodies render as @-mention badges (matching WeldChat's rendering).
  const { data: membersData } = useWorkspaceMembers();
  const membersMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of membersData?.data ?? []) {
      if (m.userId && m.name) map.set(m.userId, m.name);
    }
    return map;
  }, [membersData]);

  const formatTimestamp = (date: Date) => {
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const minutes = Math.floor(diff / (1000 * 60));
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));

    if (minutes < 1) return t.common.time.justNow;
    if (minutes < 60) return format(t.weldsuiteHome.time.minutesShort, { count: minutes });
    if (hours < 24) return format(t.weldsuiteHome.time.hoursShort, { count: hours });
    if (days < 7) return format(t.weldsuiteHome.time.daysShort, { count: days });
    return date.toLocaleDateString(language, { month: 'short', day: 'numeric' });
  };

  const handleMarkAsRead = (id: string) => {
    markAsReadAction(id);
  };

  const handleMarkAllAsRead = () => {
    markAllAsReadAction();
  };

  const handleDeleteNotification = (id: string) => {
    deleteNotificationAction(id);
  };

  const { mutate: resolveAccessRequest, isPending: resolving, variables: resolveVars } =
    useResolveAccessRequest();
  const patchNotificationsByEntity = useNotificationStore(
    (state) => state.patchNotificationsByEntity,
  );

  const handleResolveAccessRequest = (
    e: React.MouseEvent,
    notificationId: string,
    requestId: string,
    status: 'approved' | 'denied',
  ) => {
    e.stopPropagation();
    e.preventDefault();
    if (resolving) return;
    resolveAccessRequest(
      { id: requestId, status },
      {
        onSuccess: () => {
          toast.success(status === 'approved' ? tn.accessGranted : tn.accessDenied);
          // Stamp the local notification so the row swaps to the status pill
          // immediately for the resolving admin (the workspace-wide topic
          // event covers the OTHER admins).
          patchNotificationsByEntity('access_request', requestId, {
            resolvedStatus: status,
          });
          markAsReadAction(notificationId);
        },
        onError: (err: Error & { status?: number }) => {
          if (err?.status === 409) {
            toast.message(tn.alreadyResolved);
            markAsReadAction(notificationId);
          } else {
            toast.error(tn.resolveFailed);
          }
        },
      },
    );
  };

  return (
    <FloatingDrawer
      isOpen={isOpen}
      width={width}
      skipAnimation={skipAnimation}
      data-testid="notifications-panel"
    >
      {/* Panel Header — 53px, the same height as the WeldAgent panel's header. */}
      <div className="flex h-[53px] flex-shrink-0 items-center px-4 border-b border-gray-200 dark:border-border bg-white dark:bg-background">
        <div className="flex w-full items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="font-medium text-gray-900 dark:text-foreground">{tn.title}</span>
            {/* How many notifications are unread; renders nothing at 0. */}
            <CountBadge count={unreadCount} />

            {isLoading && <Loader2 className="h-3 w-3 animate-spin text-gray-400" />}
          </div>
          {/* 28px icon buttons, the size of the WeldAgent panel's header buttons. */}
          <div className="flex items-center gap-0.5">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleMarkAllAsRead}
              disabled={unreadCount === 0}
              className="h-7 w-7 p-0 text-gray-400 hover:text-gray-600 dark:hover:text-muted-foreground hover:bg-gray-100 dark:hover:bg-secondary rounded-md transition-all disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-gray-400"
              title={tn.markAllAsRead}
              aria-label={tn.markAllAsRead}
            >
              <CheckCheck className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="h-7 w-7 p-0 text-gray-400 hover:text-gray-600 dark:hover:text-muted-foreground hover:bg-gray-100 dark:hover:bg-secondary rounded-md transition-all"
              aria-label={tn.closePanel}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </div>

      {/* Notifications List */}
      <div className="flex-1 overflow-y-auto">
        {loadFailed && !isLoading && (
          <ErrorState className="m-3" message={tn.loadFailed} onRetry={() => void refresh()} />
        )}
        {/* Not loaded yet (the first page is still to come): no word on whether there are any. */}
        {notifications.length === 0 && (isLoading || hasMore) && !loadFailed && (
          <ScreenSkeleton inline className="space-y-4 p-4">
            {['a', 'b', 'c', 'd'].map((row) => (
              <div key={row} className="flex items-start gap-2.5">
                <Skeleton className="size-7 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-3/5" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              </div>
            ))}
          </ScreenSkeleton>
        )}
        {notifications.length === 0 && !isLoading && !hasMore && !loadFailed && (
          <div className="flex flex-col items-center justify-center py-12 text-center px-4">
            <p className="text-[13px] font-medium text-gray-900 dark:text-foreground">
              {tn.empty}
            </p>
            <p className="text-[12px] text-gray-500 dark:text-muted-foreground mt-1">
              {tn.emptyHint}
            </p>
          </div>
        )}
        {notifications.length > 0 && (
          <div>
            {notifications.map((notification) => {
              const hasUnread = !notification.read;
              // Approve/Deny stays visible as long as the underlying access
              // request is still pending — the read flag alone is meaningless
              // because clicking the row auto-marks-read without resolving
              // anything. Once any admin (locally or via the workspace topic
              // event) resolves the request, `resolvedStatus` is set and the
              // row swaps to a status pill instead.
              const isAccessRequest =
                notification.notificationType === 'access_request' &&
                !!notification.entityId &&
                !notification.resolvedStatus;
              const accessRequestResolved =
                notification.notificationType === 'access_request' &&
                !!notification.resolvedStatus;

              // Email-list-style row body
              const content = (
                <div className="px-3 md:px-4 py-3">
                  <div className="flex items-start gap-2.5">
                    {/* Avatar */}
                    <div className="relative flex-shrink-0 mt-[3px]">
                      <NotificationActorAvatar notification={notification} />
                      {hasUnread && (
                        <div className="absolute top-1/2 -translate-y-1/2 -left-2.5 w-1.5 h-1.5 rounded-full bg-blue-600" />
                      )}
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <span
                        className={cn(
                          'block text-sm truncate',
                          hasUnread
                            ? 'font-semibold text-gray-900 dark:text-foreground'
                            : 'font-medium text-gray-500 dark:text-muted-foreground'
                        )}
                      >
                        {notification.title}
                      </span>
                      {notification.description && (
                        <div
                          className={cn(
                            'text-[13px] truncate mt-0.5',
                            hasUnread
                              ? 'text-gray-500 dark:text-muted-foreground'
                              : 'text-gray-400 dark:text-muted-foreground'
                          )}
                        >
                          {renderContentWithMentions(notification.description, membersMap)}
                        </div>
                      )}
                      <div className="text-[11.5px] text-gray-400 dark:text-muted-foreground mt-1">
                        {formatTimestamp(notification.timestamp)}
                      </div>
                      {isAccessRequest && notification.entityId && (
                        <div className="flex items-center gap-2 mt-2">
                          <Button
                            type="button"
                            variant="default"
                            disabled={resolving}
                            onClick={(e) =>
                              handleResolveAccessRequest(e, notification.id, notification.entityId!, 'approved')
                            }
                            className="h-7 px-3 text-xs font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {resolving && resolveVars?.id === notification.entityId && resolveVars?.status === 'approved'
                              ? tn.approving
                              : tn.approve}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={resolving}
                            onClick={(e) =>
                              handleResolveAccessRequest(e, notification.id, notification.entityId!, 'denied')
                            }
                            className="h-7 px-3 text-xs font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {resolving && resolveVars?.id === notification.entityId && resolveVars?.status === 'denied'
                              ? tn.denying
                              : tn.deny}
                          </Button>
                        </div>
                      )}
                      {accessRequestResolved && (
                        <AccessRequestStatusPill
                          approved={notification.resolvedStatus === 'approved'}
                          approvedLabel={tn.approved}
                          deniedLabel={tn.denied}
                        />
                      )}
                    </div>

                    {/* Hover actions */}
                    <div className="absolute right-3 md:right-4 top-3 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      {hasUnread && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleMarkAsRead(notification.id); }}
                          className="h-7 w-7 inline-flex items-center justify-center text-gray-400 hover:text-gray-600 dark:hover:text-muted-foreground hover:bg-gray-100 dark:hover:bg-accent rounded-md transition-all"
                          title={tn.markAsRead}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={(e) => { e.stopPropagation(); e.preventDefault(); handleDeleteNotification(notification.id); }}
                        className="h-7 w-7 inline-flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-md transition-all"
                        title={t.common.actions.delete}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              );

              const baseClassName = cn(
                'relative group block border-b border-gray-100 dark:border-border transition-colors cursor-pointer',
                'hover:bg-gray-50 dark:hover:bg-secondary'
              );

              if (notification.href && !isAccessRequest) {
                return (
                  <Link
                    key={notification.id}
                    href={notification.href}
                    className={baseClassName}
                    onClick={() => handleMarkAsRead(notification.id)}
                  >
                    {content}
                  </Link>
                );
              }

              return (
                <div
                  key={notification.id}
                  className={baseClassName}
                  role={isAccessRequest ? undefined : 'button'}
                  tabIndex={isAccessRequest ? undefined : 0}
                  onClick={isAccessRequest ? undefined : () => handleMarkAsRead(notification.id)}
                  onKeyDown={
                    isAccessRequest
                      ? undefined
                      : activateOnKey(() => handleMarkAsRead(notification.id))
                  }
                >
                  {content}
                </div>
              );
            })}
            {hasMore && (
              <div className="flex justify-center py-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void loadMore()}
                  disabled={isLoading}
                  className="h-7 text-[12px] text-gray-600 dark:text-muted-foreground"
                >
                  {isLoading && <Loader2 className="h-3 w-3 mr-1.5 animate-spin" />}
                  {tn.loadMore}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </FloatingDrawer>
  );
}
