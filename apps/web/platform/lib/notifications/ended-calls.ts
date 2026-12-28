import type { UnifiedNotification } from '@/contexts/unified-notification-context';

/** How long a WeldChat call rings before it ends as missed (`RING_TIMEOUT_MS` in `rust/crates/chat-domain`), with some slack. */
const RING_MS = 60_000;

const INCOMING = 'chat_incoming_call';
const MISSED = 'chat_missed_call';

/** Whether this is the line of a call that can no longer be answered. */
export function isEndedCallRing(
  notification: Pick<UnifiedNotification, 'notificationType' | 'createdAt'>,
  now: number,
): boolean {
  return notification.notificationType === INCOMING && now - new Date(notification.createdAt).getTime() > RING_MS;
}

/** The list without the ring of each call that also has its "Missed call" line. */
export function withoutMissedRings<T extends Pick<UnifiedNotification, 'notificationType' | 'entityId'>>(
  notifications: readonly T[],
): T[] {
  const missed = new Set(notifications.filter((n) => n.notificationType === MISSED && n.entityId).map((n) => n.entityId));
  if (missed.size === 0) return [...notifications];
  return notifications.filter((n) => n.notificationType !== INCOMING || !missed.has(n.entityId));
}
