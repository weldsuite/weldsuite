import type { NotificationActor } from '@weldsuite/core-api-client/schemas/notifications';

/**
 * The user id of a notification's actor when they are a workspace member, so
 * their avatar shows their own picture. A contact or the system has none.
 */
export function notificationActorUserId(actor: Pick<NotificationActor, 'type' | 'id'> | null | undefined): string | undefined {
  if (actor?.type !== 'user') return undefined;
  return actor.id ?? undefined;
}
