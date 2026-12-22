/** A channel's roster entry, as far as its notification settings go. */
export interface ChannelNoticeMember {
  userId?: string | null;
  isMuted?: boolean | null;
  notificationPreference?: string | null;
}

/**
 * Whether an open conversation in a background tab may alert the user to every
 * message: not when they muted it or set it to mentions or nothing. A mention
 * still reaches them through the bell, which the server decides on. No entry
 * means no settings.
 */
export function alertsOnEveryMessage(
  members: ChannelNoticeMember[] | undefined,
  userId: string | null | undefined,
): boolean {
  const me = members?.find((member) => member.userId === userId);
  if (!me) return true;
  const level = me.notificationPreference;
  return !me.isMuted && level !== 'mentions' && level !== 'none';
}
