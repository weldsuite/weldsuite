/** What an assignee avatar needs from the member directory. */
export interface NamedMemberAvatar {
  userId?: string;
  picture?: string;
}

interface DirectoryMember {
  id?: string;
  userId?: string;
  name?: string | null;
  picture?: string | null;
}

/**
 * Workspace members by name. The CRM task assignee picker only stores a name,
 * so the avatar finds the member's user id (and picture) through it.
 */
export function membersByName(members: readonly (DirectoryMember | null | undefined)[] | undefined): Map<string, NamedMemberAvatar> {
  const map = new Map<string, NamedMemberAvatar>();
  for (const member of members ?? []) {
    if (member?.name) map.set(member.name, { userId: member.userId || member.id, picture: member.picture || undefined });
  }
  return map;
}
