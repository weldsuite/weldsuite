interface CrumbMember {
  userId?: string | null;
  name?: string | null;
  email?: string | null;
}

/** What naming a channel in the breadcrumb needs. */
export interface CrumbChannel {
  type?: string;
  name?: string | null;
  members?: ReadonlyArray<CrumbMember> | null;
  otherMembers?: ReadonlyArray<CrumbMember> | null;
}

/**
 * The label a channel goes by in the breadcrumb: "#general" for a channel, the
 * name alone for a private one, and the people in it for a direct message,
 * which has no name of its own ("#" + its name read "#null"). `GET
 * /channels/:id` lists every member, you included; `/chat-dm` rows list the
 * others as `otherMembers`.
 */
export function channelCrumbLabel(channel: CrumbChannel, selfUserId: string | null | undefined, fallback: string): string {
  if (channel.type !== 'dm' && channel.type !== 'group') {
    return `${channel.type === 'private' ? '' : '#'}${channel.name ?? ''}`;
  }
  if (channel.type === 'group' && channel.name) return channel.name;
  const everyone = [...(channel.otherMembers ?? []), ...(channel.members ?? [])];
  const seen = new Set<string>();
  const people = everyone.filter((m) => {
    const key = m.userId ?? m.email ?? m.name ?? '';
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const nameOf = (m: CrumbMember) => m.name?.trim() || m.email?.trim() || '';
  const others = people.filter((m) => !selfUserId || m.userId !== selfUserId).map(nameOf).filter(Boolean);
  if (others.length > 0) return others.join(', ');
  // A note to self has only you in it.
  return people.map(nameOf).find(Boolean) || channel.name || fallback;
}
