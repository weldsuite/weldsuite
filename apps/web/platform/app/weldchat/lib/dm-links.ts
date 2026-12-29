/**
 * Whom a 1:1 DM is with. A DM with yourself ("notes to self") has no other
 * member, so it goes by your own user id.
 */

interface DmMember {
  userId?: string | null;
}

interface DmRow<M extends DmMember> {
  id: string;
  otherMembers?: M[];
}

export interface OneToOneDmTarget {
  /** The person's user id: two DMs with the same one show once. */
  key: string;
  /** The conversation is with the signed-in user themselves. */
  isSelf: boolean;
}

export function resolveOneToOneDmTarget<M extends DmMember>(
  dm: DmRow<M>,
  otherMembers: M[],
  currentUserId: string | null | undefined,
): OneToOneDmTarget {
  const other = otherMembers[0];
  if (other?.userId) return { key: other.userId, isSelf: false };
  // Until the auth state has loaded there is no user id; the channel id keeps
  // the row unique until the next render.
  return { key: currentUserId || dm.id, isSelf: true };
}

/**
 * Channel id of the 1:1 DM with someone, or null when the DM list has no such
 * conversation (yet). A group DM they are in is not it.
 */
export function findDmChannelIdForUser<M extends DmMember>(
  dms: Array<DmRow<M>>,
  targetUserId: string,
  currentUserId: string | null | undefined,
): string | null {
  if (currentUserId && targetUserId === currentUserId) {
    const self = dms.find((dm) => !(dm.otherMembers ?? []).some((m) => m?.userId));
    return self?.id ?? null;
  }
  const match = dms.find((dm) => {
    const others = (dm.otherMembers ?? []).filter((m) => m?.userId);
    return others.length === 1 && others[0].userId === targetUserId;
  });
  return match?.id ?? null;
}
