import { MemberAvatar } from '@/components/member-avatar';

/** A DM participant, as the sidebar row icon needs them. */
export interface DmIconMember {
  id: string;
  userId?: string;
  name?: string | null;
  email?: string | null;
  picture?: string | null;
}

/** The sidebar icon of a one-to-one DM: the other person's avatar (or yours, in a DM with yourself). */
export function createDmAvatarIcon(userId: string | null, name: string, picture?: string) {
  return function DmAvatar() {
    return (
      <MemberAvatar userId={userId} name={name} picture={picture} className="h-5 w-5" fallbackClassName="text-[9px]" />
    );
  };
}

/**
 * The icon of a one-to-one DM row: your own avatar in a DM with yourself, the
 * other person's otherwise, and `fallback` while the other member is unknown.
 */
export function oneToOneDmIcon<F>(
  isSelf: boolean,
  self: { id: string | null; name: string },
  other: DmIconMember | undefined,
  label: string,
  fallback: F,
): F | ReturnType<typeof createDmAvatarIcon> {
  if (isSelf) return createDmAvatarIcon(self.id, self.name || label);
  if (other) return createDmAvatarIcon(other.userId ?? null, label, other.picture ?? undefined);
  return fallback;
}

/** The sidebar icon of a group DM: the first two members' avatars, overlapping. */
export function createGroupDmAvatarIcon(members: readonly DmIconMember[]) {
  const visible = members.slice(0, 2);
  return function GroupDmAvatar() {
    return (
      <div className="relative h-5 w-5 flex-shrink-0">
        {visible.map((m, i) => (
          <MemberAvatar
            key={m.id}
            userId={m.userId}
            name={m.name}
            email={m.email}
            picture={m.picture}
            className={
              'h-[13px] w-[13px] absolute border border-background ' +
              (i === 0 ? 'top-0 left-0 z-10' : 'bottom-0 right-0')
            }
            fallbackClassName="text-[7px]"
          />
        ))}
      </div>
    );
  };
}
